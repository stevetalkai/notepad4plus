// 来源：main de52d6964f6fe4254d6d852ae4e07829a6ee6ac0，WebApp/src/json5Support.js 的原 JSON5 语法和编辑配置。
export const language = {
  defaultToken: "invalid",
  tokenPostfix: ".json5",
  keywords: ["true", "false", "null"],
  tokenizer: {
    root: [
      { include: "@whitespace" },
      [/[{}[\]]/, "@brackets"],
      [/[,:]/, "delimiter"],
      [/[+-]?(?:Infinity|NaN)\b/, "number"],
      [/[+-]?0[xX][0-9a-fA-F]+\b/, "number.hex"],
      [/[+-]?(?:(?:\d+\.\d*|\.\d+|\d+)(?:[eE][+-]?\d+)?)/, "number"],
      [/"/, { token: "string.quote", bracket: "@open", next: "@doubleQuotedString" }],
      [/'/, { token: "string.quote", bracket: "@open", next: "@singleQuotedString" }],
      [
        /(?:[A-Za-z_$\u0080-\uFFFF]|\\u[0-9a-fA-F]{4})(?:[\w$\u0080-\uFFFF]|\\u[0-9a-fA-F]{4})*/,
        {
          cases: {
            "@keywords": "keyword",
            "@default": "string.key",
          },
        },
      ],
    ],
    whitespace: [
      [/[ \t\r\n]+/, "white"],
      [/\/\*/, "comment", "@comment"],
      [/\/\/.*$/, "comment"],
    ],
    comment: [
      [/[^/*]+/, "comment"],
      [/\*\//, "comment", "@pop"],
      [/[/*]/, "comment"],
    ],
    doubleQuotedString: [
      [/[^\\"]+/, "string"],
      [/\\(?:['"\\/bfnrtv0]|x[0-9a-fA-F]{2}|u[0-9a-fA-F]{4})/, "string.escape"],
      [/\\$/, "string.escape"],
      [/"/, { token: "string.quote", bracket: "@close", next: "@pop" }],
      [/\\./, "string.escape"],
    ],
    singleQuotedString: [
      [/[^\\']+/, "string"],
      [/\\(?:['"\\/bfnrtv0]|x[0-9a-fA-F]{2}|u[0-9a-fA-F]{4})/, "string.escape"],
      [/\\$/, "string.escape"],
      [/'/, { token: "string.quote", bracket: "@close", next: "@pop" }],
      [/\\./, "string.escape"],
    ],
  },
};

export const conf = {
  comments: {
    lineComment: "//",
    blockComment: ["/*", "*/"],
  },
  brackets: [
    ["{", "}"],
    ["[", "]"],
  ],
  autoClosingPairs: [
    { open: "{", close: "}" },
    { open: "[", close: "]" },
    { open: '"', close: '"' },
    { open: "'", close: "'" },
  ],
  surroundingPairs: [
    { open: "{", close: "}" },
    { open: "[", close: "]" },
    { open: '"', close: '"' },
    { open: "'", close: "'" },
  ],
};
