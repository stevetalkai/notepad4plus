import { t } from '../../i18n/zh-Hans.js';

export async function copySearchResults({ platform, results, match, isCurrent }) {
  if (!results?.matches.length || (match && !results.matches.includes(match)) || !isCurrent()) return false;
  const text = match ? match.lineText : results.matches.map(row => row.lineText).join('\n');
  try {
    await platform.writeClipboardText({ text, columnBlockLineCount: null });
    return isCurrent();
  } catch (error) {
    if (!isCurrent()) return false;
    if (error?.code === 'clipboardWrite') throw { ...error, code: 'searchClipboardWrite' };
    throw error;
  }
}

export async function extractSearchResults({ session, results, isCurrent, onExtracted = () => {} }) {
  if (!results?.matches.length || !isCurrent()) return null;
  const id = await session.createDocument({ id: session.makeId(), name: t('app.search_results_extracted_title'),
    text: results.matches.map(match => match.lineText).join('\n'), savedText: '' });
  if (id) onExtracted(id);
  return id;
}
