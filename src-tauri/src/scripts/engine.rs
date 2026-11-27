// Source: fixed main ScriptSandbox.swift; design-r07-script-runtime.md.
// Each worker prepares exactly one fresh engine before Ready, then evaluates
// once. The parent process still owns the enforceable kill-and-wait deadline.
use super::{
    collation::TextCollation,
    protocol::{self, ScriptError, ScriptRequest, ScriptResult},
};
use rquickjs::{Context, Ctx, Function, Object, Persistent, Runtime, Value};
use serde_json::{json, Value as JsonValue};
use std::{
    cell::Cell,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc,
    },
    time::{Duration, Instant},
};
use unicode_segmentation::UnicodeSegmentation;

const MEMORY_BYTES: usize = 64 * 1024 * 1024;
const STACK_BYTES: usize = 512 * 1024;
const EXECUTION_TIMEOUT: Duration = Duration::from_millis(800);

pub struct ScriptEngine {
    // Persistent values must be released before their context/runtime.
    tools: Persistent<Object<'static>>,
    context: Context,
    runtime: Runtime,
    default_locale: String,
    used: Cell<bool>,
}

pub fn prepare(default_locale: &str) -> Result<ScriptEngine, ScriptError> {
    let comparison = TextCollation::new(default_locale)?;
    let runtime = Runtime::new().map_err(runtime_error)?;
    runtime.set_memory_limit(MEMORY_BYTES);
    runtime.set_max_stack_size(STACK_BYTES);
    // Context::full registers language intrinsics only. No loader, file,
    // network, process, timer, browser or Tauri binding is installed.
    let context = Context::full(&runtime).map_err(runtime_error)?;
    let tools = context.with(|ctx| -> Result<_, ScriptError> {
        let compare = Function::new(
            ctx.clone(),
            move |left: String,
                  right: String,
                  locale: String,
                  numeric: bool,
                  sensitivity: String,
                  case_first: String,
                  ignore_punctuation: bool| {
                comparison
                    .compare(
                        &left,
                        &right,
                        &locale,
                        numeric,
                        &sensitivity,
                        &case_first,
                        ignore_punctuation,
                    )
                    .map_err(|_| {
                        rquickjs::Error::new_from_js_message(
                            "string",
                            "collation",
                            "Invalid or oversized text comparison arguments",
                        )
                    })
            },
        )
        .map_err(runtime_error)?;
        let utf8_bytes = Function::new(ctx.clone(), |text: String| {
            // QuickJS converts the bounded primitive string directly to UTF-8.
            // No per-character guest callbacks, IO, objects or locale lookup.
            // The private caller first limits UTF-16 length; the parent process
            // still bounds conversion time and total process memory.
            text.len().min(protocol::MAX_RESULT_BYTES + 1)
        })
        .map_err(runtime_error)?;
        let helpers = [
            include_str!("guest_base64.js"),
            include_str!("guest_collation.js"),
            include_str!("guest_extract.js"),
        ]
        .join("\n");
        let bootstrap =
            include_str!("guest_bootstrap.js").replace("/*__GUEST_HELPERS__*/", &helpers);
        let factory: Function = ctx.eval(bootstrap).map_err(runtime_error)?;
        let limits = json!({
            "logs": protocol::MAX_LOGS,
            "logBytes": protocol::MAX_LOG_BYTES,
            "totalLogBytes": protocol::MAX_TOTAL_LOG_BYTES,
            "resultBytes": protocol::MAX_RESULT_BYTES,
            "diagnostics": protocol::MAX_DIAGNOSTICS,
            "safeInteger": protocol::MAX_SAFE_INTEGER,
        })
        .to_string();
        // Two pure text helpers (comparison and UTF-8 byte count) enter a
        // private closure, never globalThis or a value returned to the guest.
        // Both accept primitive bounded text, without exposing Rust objects.
        let tools: Object = factory
            .call((compare, utf8_bytes, default_locale, limits))
            .map_err(runtime_error)?;
        Ok(Persistent::save(&ctx, tools))
    })?;
    Ok(ScriptEngine {
        tools,
        context,
        runtime,
        default_locale: default_locale.to_owned(),
        used: Cell::new(false),
    })
}

impl ScriptEngine {
    pub fn prepare(default_locale: &str) -> Result<Self, ScriptError> {
        prepare(default_locale)
    }

    pub fn evaluate(&self, request: &ScriptRequest) -> Result<ScriptResult, ScriptError> {
        if self.used.replace(true) {
            return Err(ScriptError::new(
                "scriptRuntime",
                "A script engine can execute only once",
            ));
        }
        if request.default_locale != self.default_locale {
            return Err(ScriptError::new(
                "scriptInvalidLocale",
                "Execution locale differs from the prepared locale",
            ));
        }
        let source = input_source(request)?;
        let context_json = serde_json::to_string(&request.context)
            .map_err(|_| ScriptError::new("scriptInvalidContext", "Invalid script context"))?;
        if context_json.len() > protocol::MAX_REQUEST_BYTES {
            return Err(ScriptError::new(
                "scriptRequestBytesExceeded",
                "Script context exceeds its transport byte limit",
            ));
        }
        let started = Instant::now();
        let interrupted = Arc::new(AtomicBool::new(false));
        let interrupt_flag = interrupted.clone();
        self.runtime.set_interrupt_handler(Some(Box::new(move || {
            let expired = started.elapsed() >= EXECUTION_TIMEOUT;
            if expired {
                interrupt_flag.store(true, Ordering::Relaxed);
            }
            expired
        })));
        let result = self.context.with(|ctx| {
            let tools = self.tools.clone().restore(&ctx).map_err(runtime_error)?;
            let invoke: Function = tools.get("invoke").map_err(runtime_error)?;
            let serialize: Function = tools.get("serialize").map_err(runtime_error)?;
            let format: Function = tools.get("formatError").map_err(runtime_error)?;
            let executed = (|| -> rquickjs::Result<String> {
                // Rust's C eval entry remains available after the guest's eval
                // and four function constructors have been made inaccessible.
                ctx.eval::<(), _>(source)?;
                let run: Value = ctx.eval("typeof run === 'function' ? run : undefined")?;
                let raw: Value = invoke.call((run, context_json))?;
                if raw.is_promise() {
                    return Ok(json!({"error": {
                        "code": "scriptAsync",
                        "message": "Only synchronous run(ctx) results are supported"
                    }})
                    .to_string());
                }
                serialize.call((raw,))
            })();
            let json = match executed {
                Ok(json) => json,
                Err(error) => {
                    if interrupted.load(Ordering::Relaxed) {
                        // Do not invoke a hostile thrown object's formatter
                        // after the engine has already reached its deadline.
                        return Err(timeout_error());
                    }
                    format_exception(&ctx, &format, error)?
                }
            };
            if interrupted.load(Ordering::Relaxed) || started.elapsed() >= EXECUTION_TIMEOUT {
                return Err(timeout_error());
            }
            parse_envelope(&json, &request.context.text)
        });
        self.runtime.set_interrupt_handler(None);
        if interrupted.load(Ordering::Relaxed) {
            Err(timeout_error())
        } else {
            result
        }
    }
}

#[cfg(test)]
pub fn evaluate(request: &ScriptRequest) -> Result<ScriptResult, ScriptError> {
    prepare(&request.default_locale)?.evaluate(request)
}

fn input_source(request: &ScriptRequest) -> Result<&str, ScriptError> {
    let source = request
        .source
        .trim_matches(|value: char| value.is_whitespace() || value == '\u{200b}');
    if source.is_empty() {
        return Err(ScriptError::new("scriptEmpty", "Script is empty"));
    }
    if source.len() > protocol::MAX_SOURCE_BYTES {
        return Err(ScriptError::new(
            "scriptSourceBytesExceeded",
            "Script source is too large",
        ));
    }
    if source.graphemes(true).count() > protocol::MAX_SOURCE_GRAPHEMES {
        return Err(ScriptError::new(
            "scriptSourceTooLarge",
            "Script source is too long",
        ));
    }
    if request.context.text.graphemes(true).count() > protocol::MAX_INPUT_GRAPHEMES {
        return Err(ScriptError::new(
            "scriptInputTooLarge",
            "Script input is too long",
        ));
    }
    // Source capability/syntax scanning belongs to protocol::prepare_request.
    // Internal engine tests may deliberately exercise loops and recursion.
    Ok(source)
}

fn format_exception<'js>(
    ctx: &Ctx<'js>,
    format: &Function<'js>,
    error: rquickjs::Error,
) -> Result<String, ScriptError> {
    if matches!(error, rquickjs::Error::Exception) {
        let thrown = ctx.catch();
        format.call((thrown,)).map_err(runtime_error)
    } else {
        Err(runtime_error(error))
    }
}

fn parse_envelope(json: &str, input: &str) -> Result<ScriptResult, ScriptError> {
    if json.len() > protocol::MAX_RESULT_BYTES {
        return Err(ScriptError::new(
            "scriptResultBytesExceeded",
            "Script result is too large",
        ));
    }
    let envelope: JsonValue = serde_json::from_str(json)
        .map_err(|_| ScriptError::new("scriptInvalidResult", "Invalid script result transport"))?;
    if let Some(error) = envelope.get("error") {
        return Err(ScriptError::new(
            error
                .get("code")
                .and_then(JsonValue::as_str)
                .unwrap_or("scriptExecution"),
            error
                .get("message")
                .and_then(JsonValue::as_str)
                .unwrap_or("Script threw an exception"),
        ));
    }
    let logs = serde_json::from_value(envelope.get("logs").cloned().unwrap_or(json!([])))
        .map_err(|_| ScriptError::new("scriptInvalidResult", "Invalid captured console output"))?;
    protocol::parse_output(
        envelope.get("raw").cloned().unwrap_or(JsonValue::Null),
        input,
        logs,
    )
}

fn runtime_error(error: rquickjs::Error) -> ScriptError {
    ScriptError::new("scriptRuntime", error.to_string())
}

fn timeout_error() -> ScriptError {
    ScriptError::new(
        "scriptTimeout",
        "Script execution exceeded 800 milliseconds",
    )
}

#[cfg(test)]
#[path = "engine_tests.rs"]
mod tests;
