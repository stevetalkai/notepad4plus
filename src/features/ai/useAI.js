import { useRef, useSyncExternalStore } from 'react';
import { AIController } from './AIController.js';
import { WritingAssistantController } from './WritingAssistantController.js';
import { createHumanizerDecorations } from './humanizerDecorations.js';

// One set of AI controllers per document session; dialogs and toasts come from
// the workspace, and "AI Settings…" opens the settings dialog on its AI tab.
export function useAI({ session, split, show, notify, platform }) {
  const latest = useRef(null);
  latest.current = { show, notify, platform };
  const holder = useRef(null);
  if (holder.current?.session !== session) {
    const notifyLatest = (...args) => latest.current.notify(...args);
    const controller = new AIController({ session, split,
      show: dialog => latest.current.show(dialog), notify: notifyLatest,
      openSettings: tab => latest.current.show({ type: 'settings', initialTab: tab, platform: latest.current.platform }) });
    const writing = new WritingAssistantController({ session, split, ai: controller, notify: notifyLatest,
      decorations: createHumanizerDecorations(session, split) });
    holder.current = { session, controller, writing };
  }
  return holder.current;
}

// The writing assistant is a modal sheet.
export function useWritingAssistantOpen(ai) {
  return useSyncExternalStore(ai?.writing?.subscribe ?? noSubscribe, () => !!ai?.writing?.getSnapshot().open, () => false);
}
const noSubscribe = () => () => {};
