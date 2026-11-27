// Manual insertion removes the marker; completion uses Monaco's final tab stop.
function expandDates(content, now) {
  const pad = value => String(value).padStart(2, '0');
  const year = String(now.getFullYear());
  const month = pad(now.getMonth() + 1);
  const day = pad(now.getDate());
  const date = `${year}-${month}-${day}`;
  const time = `${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`;
  const values = { date, time, datetime: `${date} ${time}`, year, month, day };
  return content.replace(/\$\{(date|time|datetime|year|month|day)\}/g, (_, key) => values[key]);
}

export function expandedSnippetContent(content, now = new Date()) {
  return expandDates(content, now).replace(/\$\{cursor\}/g, '');
}

export function completionSnippetContent(content, now = new Date()) {
  return expandDates(content, now).replace(/\$\{cursor\}/g, '$0');
}

export function filterSnippets(snippets, query, locale) {
  if (!query) return snippets;
  const needle = query.toLocaleLowerCase(locale);
  return snippets.filter(snippet => snippet.name.toLocaleLowerCase(locale).includes(needle)
    || snippet.prefix.toLocaleLowerCase(locale).includes(needle));
}
