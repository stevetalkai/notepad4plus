export const encodings = [
  ['utf-8', 'UTF-8'], ['utf-16le', 'UTF-16 LE'], ['utf-16be', 'UTF-16 BE'],
  ['latin-1', 'Latin-1'], ['windows-1252', 'Win-1252'], ['gbk', 'GBK'],
  ['gb18030', 'GB18030'], ['big5', 'Big5'], ['shift-jis', 'Shift-JIS'], ['windows-949', 'Win-949'],
];

export const encodingName = (id) => encodings.find(([value]) => value === id)?.[1] ?? id;
