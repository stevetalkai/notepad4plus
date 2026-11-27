// Source: fixed main de52d6964f6fe4254d6d852ae4e07829a6ee6ac0,
// Sources/Core/Scripting/ScriptDemoScenario.swift. Keep sample text byte-for-byte;
// samples are source data, including BOM, zero-width characters and mixed EOL.
// scriptDemoScenarios.test.js checks every entry against that exact Git source.
const builtIn = new Map([
  ["builtin.trim-trailing-whitespace", Object.freeze({"scriptId": "builtin.trim-trailing-whitespace", "fileName": "trim-trailing-whitespace.demo.txt", "inputText": "2026-02-23 INFO user=alice action=login   \nSELECT id, title FROM notes;\t\t\n{\"event\":\"sync\",\"ok\":true} \t\n"})],
  ["builtin.normalize-eol", Object.freeze({"scriptId": "builtin.normalize-eol", "fileName": "normalize-eol.demo.txt", "inputText": "service=sync\r\nretry=3\rtimeout=30\nendpoint=https://api.example.com/v1/sync\r\n"})],
  ["builtin.remove-empty-lines", Object.freeze({"scriptId": "builtin.remove-empty-lines", "fileName": "remove-empty-lines.demo.txt", "inputText": "# release env\nAPP_ENV=prod\n\nDB_HOST=db.internal\n\n\nDB_PORT=5432\n \nFEATURE_SCRIPT=true\n"})],
  ["builtin.split-items-into-lines", Object.freeze({"scriptId": "builtin.split-items-into-lines", "fileName": "split-items.demo.txt", "inputText": "Alpha；Beta, Gamma、Delta | Epsilon\tZeta\n"})],
  ["builtin.collapse-blank-lines", Object.freeze({"scriptId": "builtin.collapse-blank-lines", "fileName": "collapse-blank-lines.demo.md", "inputText": "# Incident Notes\n\n\n## Timeline\n2026-02-21 10:02 alert triggered\n\n\n\n## Action Items\n- add cache warmup\n\n\n- tighten health check\n"})],
  ["builtin.remove-utf8-bom", Object.freeze({"scriptId": "builtin.remove-utf8-bom", "fileName": "remove-utf8-bom.demo.csv", "inputText": "﻿order_id,user_id,total,status\nA1001,U204,19.90,paid\nA1002,U205,88.00,pending\n"})],
  ["builtin.xiaohongshu-copy-cleanup", Object.freeze({"scriptId": "builtin.xiaohongshu-copy-cleanup", "fileName": "xiaohongshu-copy-cleanup.demo.txt", "inputText": "当然可以，以下是优化后的版本：\n```text\n➜ project git status\n新品上线啦！今天 20:00 开抢。​\n$ npm run build\n限量 123 份，先到先得。\n```\n"})],
  ["builtin.ensure-final-newline", Object.freeze({"scriptId": "builtin.ensure-final-newline", "fileName": "ensure-final-newline.demo.toml", "inputText": "[server]\nhost = \"127.0.0.1\"\nport = 8080"})],
  ["builtin.tabs-to-2-spaces", Object.freeze({"scriptId": "builtin.tabs-to-2-spaces", "fileName": "tabs-to-2-spaces.demo.tsv", "inputText": "region\tservice\tp95_ms\nus-east\tauth\t120\n\trollup\t460\n"})],
  ["builtin.tabs-to-4-spaces", Object.freeze({"scriptId": "builtin.tabs-to-4-spaces", "fileName": "tabs-to-4-spaces.demo.js", "inputText": "function buildReport(){\n\tconst rows = [\"cpu\", \"mem\"];\n\trows.forEach((item) => {\n\t\tconsole.log(item);\n\t});\n}\n"})],
  ["builtin.leading-4-spaces-to-tabs", Object.freeze({"scriptId": "builtin.leading-4-spaces-to-tabs", "fileName": "leading-4-spaces-to-tabs.demo.txt", "inputText": "root\n    child-a\n        leaf-a1\n        leaf-a2\n    child-b\n  keep-two-spaces\n"})],
  ["builtin.deduplicate-lines-keep-order", Object.freeze({"scriptId": "builtin.deduplicate-lines-keep-order", "fileName": "deduplicate-lines.demo.txt", "inputText": "user_102\nuser_108\nuser_102\nuser_205\nuser_108\nuser_301\n"})],
  ["builtin.sort-lines-asc", Object.freeze({"scriptId": "builtin.sort-lines-asc", "fileName": "sort-lines-asc.demo.txt", "inputText": "v2.10.0\nv2.2.0\nv10.0.1\nv2.0.9\nv1.12.4\n"})],
  ["builtin.sort-lines-desc", Object.freeze({"scriptId": "builtin.sort-lines-desc", "fileName": "sort-lines-desc.demo.txt", "inputText": "v2.10.0\nv2.2.0\nv10.0.1\nv2.0.9\nv1.12.4\n"})],
  ["builtin.json-format-pretty", Object.freeze({"scriptId": "builtin.json-format-pretty", "fileName": "json-format-pretty.demo.json", "inputText": "{\"requestId\":\"req-9f1a\",\"user\":{\"id\":42,\"name\":\"Alice\"},\"events\":[{\"type\":\"open\",\"noteId\":1001},{\"type\":\"edit\",\"noteId\":1001}]}"})],
  ["builtin.json-minify", Object.freeze({"scriptId": "builtin.json-minify", "fileName": "json-minify.demo.json", "inputText": "{\n  \"requestId\": \"req-9f1a\",\n  \"user\": {\n    \"id\": 42,\n    \"name\": \"Alice\"\n  },\n  \"ok\": true\n}\n"})],
  ["builtin.to-uppercase", Object.freeze({"scriptId": "builtin.to-uppercase", "fileName": "to-uppercase.demo.txt", "inputText": "release note: migrate user token table\nowner: platform-team\n"})],
  ["builtin.to-lowercase", Object.freeze({"scriptId": "builtin.to-lowercase", "fileName": "to-lowercase.demo.txt", "inputText": "ENV=PROD\nAPI_ENDPOINT=HTTPS://API.EXAMPLE.COM/V1/SYNC\n"})],
  ["builtin.url-encode", Object.freeze({"scriptId": "builtin.url-encode", "fileName": "url-encode.demo.txt", "inputText": "name=Alice Zhang&city=New York&note=need review + follow-up #urgent"})],
  ["builtin.url-decode", Object.freeze({"scriptId": "builtin.url-decode", "fileName": "url-decode.demo.txt", "inputText": "name%3DAlice%20Zhang%26city%3DNew%20York%26note%3Dneed%20review%20%2B%20follow-up%20%23urgent"})],
  ["builtin.extract-urls", Object.freeze({"scriptId": "builtin.extract-urls", "fileName": "extract-urls.demo.md", "inputText": "Docs: https://docs.example.com/release-notes\nPreview: https://cdn.example.com/assets/banner.png\n重复链接 https://docs.example.com/release-notes\n"})],
  ["builtin.extract-emails", Object.freeze({"scriptId": "builtin.extract-emails", "fileName": "extract-emails.demo.txt", "inputText": "Owner: Foo@Example.com\nReviewer: bar@example.com\nBackup: ops.team@example.co\n"})],
  ["builtin.extract-numbers", Object.freeze({"scriptId": "builtin.extract-numbers", "fileName": "extract-numbers.demo.txt", "inputText": "CPU 87.5%, memory 63%, errors -12, build 20260424\n"})],
  ["builtin.extract-ips", Object.freeze({"scriptId": "builtin.extract-ips", "fileName": "extract-ips.demo.log", "inputText": "api gateway 10.2.8.5 accepted\nworker 192.168.1.42 retry\ninvalid 999.1.1.1 ignored\n"})],
  ["builtin.extract-chinese", Object.freeze({"scriptId": "builtin.extract-chinese", "fileName": "extract-chinese.demo.txt", "inputText": "notePad+++ supports 中文文本 cleanup and 批量处理 workflows.\n"})],
  ["builtin.extract-dates", Object.freeze({"scriptId": "builtin.extract-dates", "fileName": "extract-dates.demo.txt", "inputText": "Kickoff 2026-04-15, review 2026/04/18, ship 04-24-2026.\n"})],
  ["builtin.base64-encode", Object.freeze({"scriptId": "builtin.base64-encode", "fileName": "base64-encode.demo.txt", "inputText": "Hello notePad+++ 中文"})],
  ["builtin.base64-decode", Object.freeze({"scriptId": "builtin.base64-decode", "fileName": "base64-decode.demo.txt", "inputText": "SGVsbG8gbm90ZVBhZCsrKyDkuK3mloc="})],
  ["builtin.html-encode", Object.freeze({"scriptId": "builtin.html-encode", "fileName": "html-encode.demo.html", "inputText": "<button title=\"Save & Close\">保存</button>"})],
  ["builtin.html-decode", Object.freeze({"scriptId": "builtin.html-decode", "fileName": "html-decode.demo.html", "inputText": "&lt;button title=&quot;Save &amp; Close&quot;&gt;&#20445;&#23384;&lt;/button&gt;"})],
  ["builtin.unicode-escape", Object.freeze({"scriptId": "builtin.unicode-escape", "fileName": "unicode-escape.demo.txt", "inputText": "中文标点：你好，世界！"})],
  ["builtin.unicode-unescape", Object.freeze({"scriptId": "builtin.unicode-unescape", "fileName": "unicode-unescape.demo.txt", "inputText": "\\u4e2d\\u6587\\u6807\\u70b9\\uff1a\\u4f60\\u597d\\uff0c\\u4e16\\u754c\\uff01"})],
  ["builtin.snake-to-camel", Object.freeze({"scriptId": "builtin.snake-to-camel", "fileName": "snake-to-camel.demo.txt", "inputText": "user_profile_id\ncreated_at\napi_response_time\n"})],
  ["builtin.camel-to-snake", Object.freeze({"scriptId": "builtin.camel-to-snake", "fileName": "camel-to-snake.demo.txt", "inputText": "userProfileId\ncreatedAt\napiResponseTime\n"})],
  ["builtin.kebab-to-camel", Object.freeze({"scriptId": "builtin.kebab-to-camel", "fileName": "kebab-to-camel.demo.txt", "inputText": "user-profile-id\nrelease-note-title\napi-response-time\n"})],
  ["builtin.camel-to-kebab", Object.freeze({"scriptId": "builtin.camel-to-kebab", "fileName": "camel-to-kebab.demo.txt", "inputText": "userProfileId\nreleaseNoteTitle\napiResponseTime\n"})],
  ["builtin.fullwidth-to-halfwidth", Object.freeze({"scriptId": "builtin.fullwidth-to-halfwidth", "fileName": "fullwidth-to-halfwidth.demo.txt", "inputText": "ＡＢＣ １２３，发布：２０：００！"})],
  ["builtin.halfwidth-to-fullwidth", Object.freeze({"scriptId": "builtin.halfwidth-to-fullwidth", "fileName": "halfwidth-to-fullwidth.demo.txt", "inputText": "ABC 123, launch at 20:00!"})],
  ["builtin.normalize-cjk-punctuation", Object.freeze({"scriptId": "builtin.normalize-cjk-punctuation", "fileName": "normalize-cjk-punctuation.demo.txt", "inputText": "公告: 新版本发布! 支持中文, 英文, 以及脚本?"})],
  ["builtin.smart-quotes-to-straight", Object.freeze({"scriptId": "builtin.smart-quotes-to-straight", "fileName": "smart-quotes.demo.txt", "inputText": "“Hello” — it’s ready…"})],
  ["builtin.reverse-lines", Object.freeze({"scriptId": "builtin.reverse-lines", "fileName": "reverse-lines.demo.txt", "inputText": "Step 1: collect notes\nStep 2: clean text\nStep 3: publish\n"})],
  ["builtin.number-lines", Object.freeze({"scriptId": "builtin.number-lines", "fileName": "number-lines.demo.txt", "inputText": "collect notes\nclean text\npublish\n"})],
  ["builtin.prefix-lines", Object.freeze({"scriptId": "builtin.prefix-lines", "fileName": "prefix-lines.demo.txt", "inputText": "First point\nSecond point\nThird point\n"})],
  ["builtin.shuffle-lines", Object.freeze({"scriptId": "builtin.shuffle-lines", "fileName": "shuffle-lines.demo.txt", "inputText": "Alice\nBob\nCharlie\nDiana\nEthan\n"})],
  ["builtin.wrap-code-fence", Object.freeze({"scriptId": "builtin.wrap-code-fence", "fileName": "wrap-code-fence.demo.txt", "inputText": "npm run build\nxcodebuild -scheme notePadPlusPlusPlus build"})],
  ["builtin.strip-markdown", Object.freeze({"scriptId": "builtin.strip-markdown", "fileName": "strip-markdown.demo.md", "inputText": "# Release Notes\n\n> Important\n\n- **Fast** search\n- `Script` demos\n\nSee [docs](https://example.com).\n"})],
]);

const fallback = new Map([
  ["extract", "Contact foo@example.com, visit https://example.com, build 20260424 from 10.2.8.5.\n"],
  ["encodeDecode", "Hello notePad+++ 中文 <tag>&value</tag>"],
  ["namingStyle", "user_profile_id\nuserProfileId\nrelease-note-title\n"],
  ["cjkTypography", "ＡＢＣ １２３, 中文: 你好!"],
  ["lineOps", "beta\nalpha\ngamma\nalpha\n"],
  ["markdown", "# Title\n\n- **Item** with `code`\n"],
  ["general", "Alpha；Beta, Gamma\nline with trailing spaces   \n\n\n"],
]);

export function getScriptDemoScenario(plugin) {
  if (!plugin || plugin.kind !== 'builtIn') return null;
  const scenario = builtIn.get(plugin.id);
  if (scenario) return scenario;
  return Object.freeze({ scriptId: plugin.id, fileName: `${plugin.id}.demo.txt`,
    inputText: fallback.get(plugin.category) ?? fallback.get('general') });
}
