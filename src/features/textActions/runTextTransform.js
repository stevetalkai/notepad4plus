import { applyTextTransform } from './applyTextTransform.js';
import { t } from '../../i18n/zh-Hans.js';

const styles = { camelCase: 'camelCase', snakeCase: 'snake_case', kebabCase: 'kebab-case', constantCase: 'CONSTANT_CASE' };
export async function runTextTransform({ id, editor, platform, notify = () => {} }) {
  if (!id.startsWith('text-transform:')) return false;
  const transform = id.slice(15), writes = [];
  const name = styles[transform] ?? t(`app.text_transform.${transform}`);
  applyTextTransform(editor, transform, { postToNative: (message, data) => {
    if (message === 'writeClipboard') {
      writes.push(platform.writeClipboardText({ text: data.text }).then(() => notify('app.copied_to_clipboard')));
    } else if (message === 'textTransformUnchanged') notify('app.text_transform.unchanged', { name }, 'info');
    else if (message === 'textTransformFailed') {
      const key = { readOnly: 'read_only', tooLarge: 'too_large', invalidInput: 'failed' }[data.reason] ?? 'failed';
      notify(`app.text_transform.${key}`, { name }, 'warning');
    }
  } });
  await Promise.all(writes);
  return true;
}
