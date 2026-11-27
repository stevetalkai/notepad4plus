// 来源：main de52d6964f6fe4254d6d852ae4e07829a6ee6ac0，WebApp/src/json/formatDocument.js。
// 除本来源说明外，保留原模块内容。

import {
  JSONDocumentFormat,
  parseJSONDocument,
} from "./document.js";

function detectLineEnding(source) {
  if (source.includes("\r\n")) return "\r\n";
  if (source.includes("\r")) return "\r";
  return "\n";
}

function preserveTrailingLineBreak(source, formatted, lineEnding) {
  const sourceHasTrailingLineBreak = /(?:\r\n|\r|\n)$/u.test(source);
  const withoutTrailingLineBreak = formatted.replace(/(?:\r\n|\r|\n)+$/u, "");
  return sourceHasTrailingLineBreak
    ? `${withoutTrailingLineBreak}${lineEnding}`
    : withoutTrailingLineBreak;
}

async function formatJSON5(source, lineEnding) {
  const [
    { default: prettier },
    { default: babelPlugin },
    { default: estreePlugin },
  ] = await Promise.all([
    import("prettier/standalone"),
    import("prettier/plugins/babel"),
    import("prettier/plugins/estree"),
  ]);
  const formatted = await prettier.format(source, {
    parser: "json5",
    plugins: [babelPlugin, estreePlugin],
    tabWidth: 2,
    useTabs: false,
    printWidth: 1,
    endOfLine: lineEnding === "\r\n"
      ? "crlf"
      : lineEnding === "\r"
        ? "cr"
        : "lf",
  });
  return preserveTrailingLineBreak(source, formatted, lineEnding);
}

export async function formatJSONDocumentText(
  text,
  format = JSONDocumentFormat.json
) {
  const source = String(text ?? "");
  const parsed = await parseJSONDocument(source, format);
  if (!parsed.ok) {
    return {
      ok: false,
      text: source,
      errorCode: "invalid",
      error: parsed.error,
    };
  }

  try {
    const lineEnding = detectLineEnding(source);
    if (format === JSONDocumentFormat.json5) {
      return {
        ok: true,
        text: await formatJSON5(source, lineEnding),
        errorCode: null,
        error: null,
      };
    }

    const { applyEdits, format: formatJSONC } = await import("jsonc-parser");
    const edits = formatJSONC(source, undefined, {
      insertSpaces: true,
      tabSize: 2,
      eol: lineEnding,
    });
    const formatted = applyEdits(source, edits);
    return {
      ok: true,
      text: preserveTrailingLineBreak(source, formatted, lineEnding),
      errorCode: null,
      error: null,
    };
  } catch (error) {
    return {
      ok: false,
      text: source,
      errorCode: "failed",
      error,
    };
  }
}

export async function formatJSONDocumentModel({ editor, model, format }) {
  if (!editor || !model || model.isDisposed() || editor.getModel() !== model) {
    return { ok: false, errorCode: "changed" };
  }

  const source = model.getValue();
  const version = model.getAlternativeVersionId();
  const result = await formatJSONDocumentText(source, format);
  if (!result.ok) {
    return result;
  }
  if (
    model.isDisposed()
    || editor.getModel() !== model
    || model.getAlternativeVersionId() !== version
  ) {
    return { ok: false, errorCode: "changed" };
  }
  if (result.text === source) {
    return { ok: true, unchanged: true };
  }

  editor.pushUndoStop();
  const didApplyEdits = editor.executeEdits("jsonDocumentFormat", [{
    range: model.getFullModelRange(),
    text: result.text,
    forceMoveMarkers: true,
  }]);
  if (!didApplyEdits) {
    return { ok: false, errorCode: "failed" };
  }
  editor.pushUndoStop();
  editor.focus();
  return { ok: true, unchanged: false };
}
