export function markdownActionLabel(action, t) {
  const id = typeof action === 'string' ? action : action.id;
  if (/^heading\.set\.[1-6]$/.test(id)) return `H${id.slice(-1)}`;
  if (id.startsWith('code.language.') && !['markdown', 'javascript', 'swift', 'mermaid'].includes(id.slice(14))) {
    return t('app.markdown_code_language', { language: id.slice(14) });
  }
  return t(`app.markdown_action_${id.replaceAll('.', '_').replace(/[A-Z]/g, letter => `_${letter.toLowerCase()}`)}`);
}

export function markdownEditingError(error, t) {
  return error ? t(error.localizationKey ?? 'app.markdown_editing_error') : '';
}
