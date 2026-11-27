// Source: fixed main ScriptSandboxTests.swift and the 46 built-in script APIs.
// These call the real pinned QuickJS engine and the real compiled ICU collator.
use super::*;
use crate::scripts::protocol::{ScriptContext, ScriptMode, ScriptSeverity, ScriptStatus};

fn request(source: &str, input: &str) -> ScriptRequest {
    ScriptRequest {
        source: source.into(),
        context: ScriptContext {
            text: input.into(),
            file_name: "demo.txt".into(),
            ..Default::default()
        },
        default_locale: "en".into(),
    }
}

fn run(source: &str, input: &str) -> ScriptResult {
    evaluate(&request(source, input)).unwrap()
}

fn rejects(source: &str, expected_code: &str) {
    assert_eq!(
        evaluate(&request(source, "original")).unwrap_err().code,
        expected_code,
        "{source}"
    );
}

#[test]
fn engine_executes_plain_regexp_set_and_ordinary_constructors() {
    let result = run(
        r#"function run(ctx) {
          const ok = [].constructor === Array && ({}).constructor === Object &&
            'x'.constructor === String && (0).constructor === Number;
          const text = [...new Set(ctx.text.split('\n'))].join('\n');
          return {text: ok + '|' + text.replace(new RegExp('foo','g'), 'bar')};
        }"#,
        "foo\nfoo\nother",
    );
    assert_eq!(result.text, "true|bar\nother");
}

#[test]
fn engine_removes_dynamic_function_routes_without_removing_normal_objects() {
    let result = run(
        r#"function run() {
          const values = [eval, Function, (function(){}).constructor,
            (async function(){}).constructor, (function*(){}).constructor,
            (async function*(){}).constructor, Object.constructor, Array.constructor,
            console.log.constructor, ''.localeCompare.constructor];
          return values.every(x => x === undefined) + '|'+ (new Set([1,1]).size);
        }"#,
        "",
    );
    assert_eq!(result.text, "true|1");
}

#[test]
fn engine_has_no_file_network_process_or_browser_capabilities() {
    let result = run(
        r#"function run() {
          const names = ['fetch','XMLHttpRequest','WebSocket','EventSource','require',
            'importScripts','process','Deno','Bun','load','std','os','__TAURI__',
            '__TAURI_INTERNALS__','setTimeout','window','document'];
          return names.every(name => globalThis[name] === undefined) + '';
        }"#,
        "",
    );
    assert_eq!(result.text, "true");
}

#[test]
fn engine_instances_do_not_share_globals_or_console_logs() {
    assert_eq!(
        run(
            "globalThis.secret=7; function run(){console.log('one');return 'first'}",
            ""
        )
        .logs
        .len(),
        1
    );
    let result = run("function run(){return typeof secret}", "");
    assert_eq!(result.text, "undefined");
    assert!(result.logs.is_empty());
}

#[test]
fn prepared_engine_runs_once_and_rejects_a_different_locale() {
    let engine = prepare("en").unwrap();
    let script = request("function run(){return 'ok'}", "");
    assert_eq!(engine.evaluate(&script).unwrap().text, "ok");
    assert_eq!(engine.evaluate(&script).unwrap_err().code, "scriptRuntime");
    let mut changed = script;
    changed.default_locale = "sv".into();
    assert_eq!(
        prepare("en").unwrap().evaluate(&changed).unwrap_err().code,
        "scriptInvalidLocale"
    );
    assert!(prepare("not_a_locale").is_err());
}

#[test]
fn engine_context_contains_original_text_metadata_and_hint_strings_only() {
    let mut script = request(
        r#"function run(ctx){return [ctx.text,ctx.selection,ctx.cursor.line,
          ctx.cursor.column,ctx.fileName,ctx.eol.length,ctx.params.separator,
          typeof ctx.api.replaceAllHint,typeof ctx.api.replaceAll,
          typeof ctx.language,typeof ctx.filePath].join('|')}"#,
        "张三/李四",
    );
    script.context.selection = "李四".into();
    script.context.cursor.line = 2;
    script.context.cursor.column = 3;
    script.context.eol = "\r\n".into();
    script.context.params.insert("separator".into(), "/".into());
    assert_eq!(
        evaluate(&script).unwrap().text,
        "张三/李四|李四|2|3|demo.txt|2|/|string|undefined|undefined|undefined"
    );
}

#[test]
fn engine_preserves_empty_and_legacy_text_priority() {
    assert_eq!(run("function run(){return ''}", "original").text, "");
    let result = run(
        r#"function run(){return {text:'',get mode(){throw Error('mode')},
          get status(){throw Error('status')},get transform(){throw Error('transform')},
          selection:'',summary:'legacy'}}"#,
        "original",
    );
    assert_eq!(result.status, ScriptStatus::Success);
    assert_eq!(result.mode, ScriptMode::Transform);
    assert!(result.should_apply_text);
    assert_eq!(result.selection.as_deref(), Some(""));
}

#[test]
fn engine_preserves_modes_defaults_and_failed_transform() {
    let analysis = run(
        "function run(){return {mode:Infinity,status:NaN,summary:' default '}}",
        "original",
    );
    assert_eq!(analysis.mode, ScriptMode::Analyze);
    assert_eq!(analysis.status, ScriptStatus::Success);
    assert_eq!(analysis.text, "original");
    assert!(!analysis.should_apply_text);
    let failed = run("function run(){return {mode:'HYBRID',status:'FAILURE',transform:{text:'new',selection:''}}}", "original");
    assert_eq!(failed.status, ScriptStatus::Failure);
    assert_eq!(failed.text, "new");
    assert!(failed.should_apply_text);
    assert_eq!(failed.selection.as_deref(), Some(""));
    rejects(
        "function run(){return {mode:'transform',summary:'no text'}}",
        "scriptMissingTransformText",
    );
    rejects(
        "function run(){console.log('only log');return {mode:'analyze'}}",
        "scriptInvalidCommand",
    );
}

#[test]
fn engine_refuses_promises_even_with_synchronous_looking_text() {
    rejects("async function run(){return 'not awaited'}", "scriptAsync");
    rejects(
        "function run(){return Object.assign(Promise.resolve('x'),{text:'fake'})}",
        "scriptAsync",
    );
    // A plain result's unrelated then getter is not accessed or executed.
    assert_eq!(
        run(
            "function run(){return {text:'ok',get then(){throw Error('unknown')}}}",
            ""
        )
        .text,
        "ok"
    );
}

#[test]
fn engine_does_not_read_unknown_fields_or_return_to_json() {
    let result = run(
        r#"function run(){return {mode:'hybrid',transform:{text:'ok'},
          get unknown(){throw Error('unknown')},toJSON(){throw Error('toJSON')},
          summary:{title:' title ',get ignored(){throw Error('ignored')}},
          diagnostics:[{line:1,message:' m ',get path(){throw Error('path')}}]}}"#,
        "original",
    );
    assert_eq!(result.text, "ok");
    assert_eq!(result.summary.unwrap().title, "title");
    assert_eq!(result.diagnostics[0].message, "m");
}

#[test]
fn engine_preserves_jsc_enumerable_inherited_and_function_fields() {
    assert_eq!(
        run(
            "function run(){return Object.create({text:'inherited'})}",
            ""
        )
        .text,
        "inherited"
    );
    assert_eq!(
        run(
            "function run(){return Object.assign(function(){},{text:'function'})}",
            ""
        )
        .text,
        "function"
    );
    assert_eq!(
        run(
            "function run(){return Object.assign([],{text:'array'})}",
            ""
        )
        .text,
        "array"
    );
    rejects(
        "function run(){return Object.defineProperty({},'text',{value:'hidden'})}",
        "scriptInvalidCommand",
    );
}

#[test]
fn engine_known_getters_and_proxy_failures_propagate() {
    rejects(
        "function run(){return {get text(){throw Error('getter failed')}}}",
        "scriptExecution",
    );
    rejects("function run(){return new Proxy({}, {getOwnPropertyDescriptor(){throw Error('proxy failed')}})}", "scriptExecution");
    let error = evaluate(&request(
        "throw {toString(){throw Error('format failed')}}",
        "",
    ))
    .unwrap_err();
    assert_eq!(error.code, "scriptExecution");
    assert_eq!(error.message, "Script threw an exception");
}

#[test]
fn engine_trusted_serialization_survives_guest_prototype_changes() {
    let result = run(
        r#"function run(){
          Object.prototype.toJSON=()=>{throw Error('prototype toJSON')};
          Array.prototype.toJSON=()=>{throw Error('array toJSON')};
          JSON.stringify=()=>{throw Error('replaced stringify')};
          return {text:'safe',summary:{title:'safe'},diagnostics:[{line:1,message:'safe'}]};
        }"#,
        "",
    );
    assert_eq!(result.text, "safe");
    assert_eq!(result.diagnostics.len(), 1);
}

#[test]
fn engine_diagnostics_keep_fraction_rules_duplicate_ids_and_default_warning() {
    let result = run(
        r#"function run(){return {mode:'analyze',diagnostics:[
          {line:2.9,startColumn:0,endColumn:1.9,message:' m ',severity:' odd ',id:''},
          {line:'2',message:'n',id:''}]}}"#,
        "original",
    );
    assert_eq!(result.diagnostics.len(), 2);
    assert_eq!(result.diagnostics[0].line, 2);
    assert_eq!(result.diagnostics[0].start_column, 1);
    assert_eq!(result.diagnostics[0].end_column, 1);
    assert_eq!(result.diagnostics[0].severity, ScriptSeverity::Warning);
    assert_eq!(result.diagnostics[0].id, result.diagnostics[1].id);
}

#[test]
fn engine_rejects_nonfinite_or_unsafe_positions_before_json_conversion() {
    for coordinate in [
        "NaN",
        "Infinity",
        "-Infinity",
        "9007199254740992",
        "-9007199254740992",
    ] {
        for field in ["line", "startColumn", "endColumn"] {
            rejects(&format!("function run(){{return {{text:'ok',diagnostics:[{{line:1,message:'m',{field}:{coordinate}}}]}}}}"), "scriptUnsafeNumber");
        }
    }
}

#[test]
fn engine_diagnostics_validate_all_types_then_only_read_first_two_thousand() {
    let ignored = run(
        r#"function run(){const list=Array.from({length:2000},()=>({line:1,message:'m'}));
          list.push(7);return {text:'ok',diagnostics:list}}"#,
        "",
    );
    assert!(ignored.diagnostics.is_empty());
    let result = run(
        r#"function run(){const list=Array.from({length:2000},()=>({line:0,message:'invalid'}));
          list.push({get line(){throw Error('past prefix')},message:'m'});
          return {text:'ok',diagnostics:list}}"#,
        "",
    );
    assert!(result.diagnostics.is_empty());
}

#[test]
fn engine_captures_four_console_levels_with_original_conversion() {
    let result = run(
        r#"function run(){console.log('a',1,null,undefined,{x:2});
          console.warn({toJSON(){return undefined}},'tail'); console.error(false);
          console.info('中文😀'); return 'ok'}"#,
        "",
    );
    assert_eq!(
        result.logs,
        [
            "[log] a 1 null undefined {\"x\":2}",
            "[warn]  tail",
            "[error] false",
            "[info] 中文😀"
        ]
    );
}

#[test]
fn engine_converts_console_parameters_even_after_two_hundred_logs() {
    let result = run(
        r#"function run(){Array.from({length:200},(_,i)=>console.log(i));
          let called=0;console.info({toJSON(){called++;return 'extra'}});
          return ''+called}"#,
        "",
    );
    assert_eq!(result.text, "1");
    assert_eq!(result.logs.len(), 200);
    rejects(
        r#"function run(){Array.from({length:200},()=>console.log('x'));
          const cyclic={};cyclic.self=cyclic;console.log(cyclic);return 'never'}"#,
        "scriptExecution",
    );
}

#[test]
fn engine_enforces_utf8_console_limits_even_if_guest_catches_the_error() {
    rejects(
        "function run(){try{console.log('a'.repeat(65536))}catch(_){}return 'caught'}",
        "scriptLogBytesExceeded",
    );
    rejects(
        "function run(){console.log('中'.repeat(22000));return 'never'}",
        "scriptLogBytesExceeded",
    );
    rejects(
        "function run(){Array.from({length:18},()=>console.log('x'.repeat(60000)));return 'never'}",
        "scriptLogBytesExceeded",
    );
    assert_eq!(
        run(
            "function run(){console.log('x'.repeat(65530));return 'ok'}",
            ""
        )
        .logs[0]
            .len(),
        65536
    );
}

#[test]
fn engine_utf8_log_limits_count_chinese_and_complete_emoji_at_boundaries() {
    assert_eq!(
        run(
            "function run(){console.log('中'.repeat(21843));return 'ok'}",
            ""
        )
        .logs[0]
            .len(),
        65535,
    );
    rejects(
        "function run(){console.log('中'.repeat(21844));return 'never'}",
        "scriptLogBytesExceeded",
    );
    assert_eq!(
        run(
            "function run(){console.log('😀'.repeat(16382));return 'ok'}",
            ""
        )
        .logs[0]
            .len(),
        65534,
    );
    rejects(
        "function run(){console.log('😀'.repeat(16383));return 'never'}",
        "scriptLogBytesExceeded",
    );
    let below_total = run(
        "function run(){Array.from({length:16},()=>console.log('😀'.repeat(16382)));return 'ok'}",
        "",
    );
    assert_eq!(
        below_total.logs.iter().map(String::len).sum::<usize>(),
        1048544
    );
    rejects(
        "function run(){Array.from({length:17},()=>console.log('😀'.repeat(16382)));return 'never'}",
        "scriptLogBytesExceeded",
    );
}

#[test]
fn engine_utf8_limits_cannot_be_skipped_by_changing_guest_prototypes() {
    rejects(
        r#"function run(){
          String.prototype.charCodeAt=()=>0;
          String.prototype.codePointAt=()=>0;
          String.prototype[Symbol.iterator]=function*(){yield 'x'};
          Reflect.apply=()=>0;
          globalThis.TextEncoder=function(){this.encode=()=>[]};
          console.log('😀'.repeat(16383));return 'never';
        }"#,
        "scriptLogBytesExceeded",
    );
    rejects(
        r#"function run(){
          String.prototype.charCodeAt=()=>0;
          Reflect.apply=()=>0;
          return ''+'中'.repeat(350000).localeCompare('x');
        }"#,
        "scriptExecution",
    );
    assert_eq!(
        run(
            "function run(){return Object.getOwnPropertyNames(globalThis).some(x=>/hostUtf8Bytes|utf8Bytes/i.test(x))+''}",
            "",
        ).text,
        "false",
    );
}

#[test]
fn engine_base64_roundtrips_original_chinese_and_emoji_sample() {
    let source = "function run(ctx){return btoa(unescape(encodeURIComponent(ctx.text)))}";
    let encoded = run(source, "中文😀\n").text;
    assert_eq!(encoded, "5Lit5paH8J+YgAo=");
    let decoded = run(
        "function run(ctx){return decodeURIComponent(escape(atob(ctx.text.trim())))}",
        &encoded,
    );
    assert_eq!(decoded.text, "中文😀\n");
    assert_eq!(
        run("function run(){return unescape(escape('中文😀'))}", "").text,
        "中文😀"
    );
    rejects("function run(){return btoa('中文😀')}", "scriptExecution");
    rejects(
        "function run(){return decodeURIComponent(escape(atob('/w==')))}",
        "scriptExecution",
    );
}

#[test]
fn engine_base64_matches_probed_foundation_padding_and_invalid_rules() {
    for (input, bytes) in [
        ("", ""),
        ("Zg==", "66"),
        ("Zg===", "66"),
        ("Zh==", "66"),
        ("====", "00"),
        ("AA=A", "0000"),
        ("AA=B", "0001"),
        ("AAAA====", "000000"),
        ("AABBCC==", "00004108"),
    ] {
        let result = run("function run(ctx){return Array.from(atob(ctx.text),c=>c.charCodeAt(0).toString(16).padStart(2,'0')).join('')}", input);
        assert_eq!(result.text, bytes, "{input}");
    }
    for input in ["Zg", "Zg=", "Zg--", " Zg==", "Zg==\n", "A===", "AA==AA=="] {
        assert!(
            evaluate(&request("function run(ctx){return atob(ctx.text)}", input)).is_err(),
            "{input}"
        );
    }
}

#[test]
fn engine_locale_compare_numeric_base_keeps_stable_leading_zero_and_accents() {
    let result = run(
        r#"function run(ctx){return ctx.text.split('\n').sort((a,b)=>
          a.localeCompare(b,undefined,{numeric:true,sensitivity:'base'})).join('\n')}"#,
        "v10\nv02\nv2\nV1\nv01\nv1",
    );
    assert_eq!(result.text, "V1\nv01\nv1\nv02\nv2\nv10");
    assert_eq!(
        run(
            "function run(){return ''+'é'.localeCompare('E',undefined,{sensitivity:'base'})}",
            ""
        )
        .text,
        "0"
    );
    assert_eq!(
        run(
            "function run(){return ''+'é'.localeCompare('E',undefined,{sensitivity:'accent'})}",
            ""
        )
        .text,
        "1"
    );
}

#[test]
fn engine_locale_compare_uses_frozen_default_and_requested_locales() {
    let source = "function run(){return ['z','ä','a'].sort((a,b)=>a.localeCompare(b,undefined,{sensitivity:'base'})).join(',')}";
    let mut script = request(source, "");
    assert_eq!(evaluate(&script).unwrap().text, "ä,a,z");
    script.default_locale = "sv".into();
    assert_eq!(evaluate(&script).unwrap().text, "a,z,ä");
    let explicit = run("function run(){return ['z','ä','a'].sort((a,b)=>a.localeCompare(b,'sv',{sensitivity:'base'})).join(',')}", "");
    assert_eq!(explicit.text, "a,z,ä");
    let chinese_source = "function run(){return ['赵','阿','张'].sort((a,b)=>a.localeCompare(b,undefined,{sensitivity:'base'})).join(',')}";
    script = request(chinese_source, "");
    script.default_locale = "zh".into();
    assert_eq!(evaluate(&script).unwrap().text, "阿,张,赵");
    script.default_locale = "en".into();
    assert_ne!(evaluate(&script).unwrap().text, "阿,张,赵");
}

#[test]
fn engine_comparison_callback_is_hidden_and_arguments_are_bounded() {
    assert_eq!(run("function run(){return Object.getOwnPropertyNames(globalThis).some(x=>/hostCompare|collation|__host/i.test(x))+''}", "").text, "false");
    rejects(
        "function run(){return ''+'x'.repeat(1048577).localeCompare('x')}",
        "scriptExecution",
    );
    rejects(
        "function run(){return ''+'x'.localeCompare('y','en',{sensitivity:'bas'})}",
        "scriptExecution",
    );
    rejects(
        "function run(){return ''+'x'.localeCompare('y','not_a_locale')}",
        "scriptExecution",
    );
}

#[test]
fn engine_errors_do_not_return_partial_text_or_logs() {
    rejects(
        "function run(){console.log('before');throw Error('run failed')}",
        "scriptExecution",
    );
    rejects(
        "function run(){return {text:'partial',get summary(){throw Error('extract failed')}}}",
        "scriptExecution",
    );
    rejects("function run(){console.log({toJSON(){throw Error('log conversion failed')}});return 'partial'}", "scriptExecution");
    rejects("const run=4", "scriptMissingRun");
    rejects("function run( {", "scriptExecution");
    rejects("function run(){return 123}", "scriptInvalidReturnValue");
}

#[test]
fn engine_long_unicode_exception_keeps_execution_code_and_utf8_frame_limit() {
    let error = evaluate(&request(
        "function run(){throw Error('中文😀'.repeat(10000))}",
        "",
    ))
    .unwrap_err();
    assert_eq!(error.code, "scriptExecution");
    assert!(error.message.starts_with("Error: 中文😀"));
    assert!(error.message.len() <= 16000);
    assert!(!error.message.ends_with('\u{fffd}'));
}

#[test]
fn engine_time_limit_covers_source_run_getters_proxy_logging_and_error_formatting() {
    for source in [
        "while(true){}; function run(){return 'never'}",
        "function run(){while(true){};return 'never'}",
        "function run(){return {get text(){while(true){}}}}",
        "function run(){return new Proxy({}, {getOwnPropertyDescriptor(){while(true){}}})}",
        "function run(){console.log({toJSON(){while(true){}}});return 'never'}",
        "throw {toString(){while(true){}}}",
    ] {
        let started = Instant::now();
        rejects(source, "scriptTimeout");
        assert!(started.elapsed() < Duration::from_secs(5));
    }
    assert_eq!(
        run("function run(){return 'next engine works'}", "").text,
        "next engine works"
    );
}

#[test]
fn engine_stack_and_memory_limits_refuse_unbounded_work() {
    assert!(evaluate(&request(
        "function recur(){return recur()} function run(){return recur()}",
        ""
    ))
    .is_err());
    assert!(evaluate(&request("function run(){return 'x'.repeat(100000000)}", "")).is_err());
    assert_eq!(run("function run(){return 'healthy'}", "").text, "healthy");
}
