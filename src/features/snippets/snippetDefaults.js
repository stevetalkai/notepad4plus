// main de52d696, Sources/UI/Snippets/Snippet.swift:83–108.
export function createDefaultSnippets({ now = new Date(), idFactory = () => crypto.randomUUID() } = {}) {
  const year = now.getFullYear();
  const entries = [
    ['TODO comment', 'todo', '// TODO: ${cursor}'],
    ['FIXME comment', 'fixme', '// FIXME: ${cursor}'],
    ['NOTE comment', 'note', '// NOTE: ${cursor}'],
    ['Date stamp', 'date', '${date}'],
    ['Date-time stamp', 'datetime', '${datetime}'],
    ['Dated log entry', 'log', '[${datetime}] ${cursor}'],
    ['MIT License', 'mit', `// MIT License\n// Copyright (c) ${year} <author>\n// Permission is hereby granted, free of charge, to any person obtaining a copy\n// of this software and associated documentation files (the "Software"), to deal\n// in the Software without restriction.`],
    ['Console log', 'cl', 'console.log(${cursor});'],
    ['Arrow function', 'af', 'const ${cursor} = () => {\n  \n};'],
    ['Try-catch', 'trycatch', 'try {\n  ${cursor}\n} catch (e) {\n  console.error(e);\n}'],
    ['JSON template', 'json', '{\n  "key": "value"\n}'],
    ['Markdown h1', 'h1', '# ${cursor}'],
    ['Markdown h2', 'h2', '## ${cursor}'],
    ['Markdown table', 'mdtbl', '| Column 1 | Column 2 |\n|----------|----------|\n| Cell     | Cell     |'],
    ['Markdown code block', 'mdcode', '```\n${cursor}\n```'],
    ['HTML boilerplate', 'html', '<!DOCTYPE html>\n<html lang="en">\n<head>\n  <meta charset="UTF-8">\n  <title>${cursor}</title>\n</head>\n<body>\n  \n</body>\n</html>'],
  ];
  return entries.map(([name, prefix, content]) => ({ id: idFactory(), name, prefix, content }));
}
