// Source: fixed main de52d6964f6fe4254d6d852ae4e07829a6ee6ac0, WebApp/src/html/htmlQuickEdits.js.
export const HTML_QUICK_EDIT_GROUPS = [
  {
    id: "wrap",
    actionIDs: [
      "wrap.div",
      "wrap.p",
      "wrap.span",
      "wrap.strong",
      "wrap.link",
      "wrap.comment",
    ],
  },
  {
    id: "insert",
    actionIDs: [
      "insert.image",
      "insert.stylesheet",
      "insert.script",
      "insert.viewport",
    ],
  },
];

const WRAPPERS = {
  "wrap.div": { prefix: "<div>", suffix: "</div>" },
  "wrap.p": { prefix: "<p>", suffix: "</p>" },
  "wrap.span": { prefix: "<span>", suffix: "</span>" },
  "wrap.strong": { prefix: "<strong>", suffix: "</strong>" },
  "wrap.comment": { prefix: "<!-- ", suffix: " -->" },
};

const INSERTIONS = {
  "insert.image": {
    text: '<img src="images/example.png" alt="">',
    selectionText: "images/example.png",
  },
  "insert.stylesheet": {
    text: '<link rel="stylesheet" href="styles.css">',
    selectionText: "styles.css",
  },
  "insert.script": {
    text: '<script src="script.js"></script>',
    selectionText: "script.js",
  },
  "insert.viewport": {
    text: '<meta name="viewport" content="width=device-width, initial-scale=1.0">',
  },
};

export function buildHTMLQuickEdit(actionID, selectedText = "") {
  const selection = String(selectedText ?? "");
  const wrapper = WRAPPERS[actionID];
  if (wrapper) {
    const text = `${wrapper.prefix}${selection}${wrapper.suffix}`;
    const selectionStart = wrapper.prefix.length;
    return {
      text,
      selectionStart,
      selectionEnd: selectionStart + selection.length,
    };
  }

  if (actionID === "wrap.link") {
    const prefix = '<a href="">';
    const text = `${prefix}${selection}</a>`;
    const hrefOffset = '<a href="'.length;
    return {
      text,
      selectionStart: selection ? prefix.length : hrefOffset,
      selectionEnd: selection ? prefix.length + selection.length : hrefOffset,
    };
  }

  const insertion = INSERTIONS[actionID];
  if (!insertion) return null;

  const selectionStart = insertion.selectionText
    ? insertion.text.indexOf(insertion.selectionText)
    : insertion.text.length;
  return {
    text: insertion.text,
    selectionStart,
    selectionEnd: selectionStart + (insertion.selectionText?.length || 0),
  };
}
