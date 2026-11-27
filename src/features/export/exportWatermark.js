// Fixed main ExportWatermarkNotice and EditorViewModel+ExportWatermark: free
// PDF and long image exports carry "notePad++++ Free"; a notice explains this
// before the save panel unless the person chose not to be reminded.
export const WATERMARK_NOTICE_KEY = 'notePadPlusPlusPlus.exportWatermark.hideNotice';
const storage = () => { try { return globalThis.localStorage; } catch { return null; } };

export function watermarkNoticeHidden(store = storage()) {
  try { return store?.getItem(WATERMARK_NOTICE_KEY) === 'true'; } catch { return false; }
}

function hideWatermarkNotice(store) {
  try { store?.setItem(WATERMARK_NOTICE_KEY, 'true'); } catch { /* Ask again next time. */ }
}

// R14 import and undo set the same remembered choice either way.
export function setWatermarkNoticeHidden(hidden, store = storage()) {
  try {
    if (hidden) store.setItem(WATERMARK_NOTICE_KEY, 'true');
    else store.removeItem(WATERMARK_NOTICE_KEY);
    return true;
  } catch { return false; }
}

// Resolves 'continue' or 'cancel'. Only "continue" with the
// checkbox selected stores the choice (PDF and long image share it).
export async function confirmExportWatermark({ show, store = storage() }) {
  if (watermarkNoticeHidden(store)) return 'continue';
  const answer = await show({ type: 'export-watermark' });
  if (answer === 'continue-hide') { hideWatermarkNotice(store); return 'continue'; }
  return answer === 'continue' ? answer : 'cancel';
}
