function isTextField(target) {
  if (!['INPUT', 'TEXTAREA'].includes(target?.tagName)
    || !Number.isInteger(target.selectionStart) || !Number.isInteger(target.selectionEnd)) return false;
  const isMonacoInput = target.classList?.contains('inputarea')
    || (target.getAttribute?.('class') ?? '').split(/\s+/).includes('inputarea');
  return !(isMonacoInput && target.closest?.('.editor-host, .comparison-editor'));
}

function assertCurrent(target, snapshot) {
  if (!target.isConnected || target.disabled || target.readOnly
    || (snapshot.focused && target.ownerDocument.activeElement !== target)
    || target.value !== snapshot.value || target.selectionStart !== snapshot.start
    || target.selectionEnd !== snapshot.end || target.selectionDirection !== snapshot.direction) {
    throw { code: 'clipboardTargetChanged' };
  }
}

function replaceSelection(target, snapshot, text) {
  target.setRangeText(text, snapshot.start, snapshot.end, 'end');
  const InputEvent = target.ownerDocument?.defaultView?.Event ?? Event;
  target.dispatchEvent(new InputEvent('input', { bubbles: true }));
}

// Native app menus also serve ordinary search and dialog inputs. Monaco's body
// is handled separately so its model, column selections and undo remain intact.
export async function runTextFieldClipboardCommand({ id, platform, target = globalThis.document?.activeElement }) {
  if (!['copy', 'cut', 'paste'].includes(id) || !isTextField(target)) return false;
  if (!target.isConnected || (id !== 'copy' && (target.disabled || target.readOnly))) {
    throw { code: 'editorUnavailable' };
  }
  const snapshot = { value: target.value, start: target.selectionStart,
    end: target.selectionEnd, direction: target.selectionDirection,
    focused: target.ownerDocument?.activeElement === target };
  if (id === 'paste') {
    const { text } = await platform.readClipboardText();
    assertCurrent(target, snapshot);
    if (text) replaceSelection(target, snapshot, text);
  } else {
    const text = snapshot.value.slice(snapshot.start, snapshot.end);
    if (!text) return true;
    await platform.writeClipboardText({ text });
    if (id === 'cut') {
      assertCurrent(target, snapshot);
      replaceSelection(target, snapshot, '');
    }
  }
  return true;
}
