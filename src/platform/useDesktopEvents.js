import { useEffect, useRef } from 'react';
import { desktop, desktopAvailable } from './desktop.js';
import { searchShortcutAction, folderSearchShortcutAction } from './searchShortcuts.js';
import { scriptShortcutAction } from './scriptShortcuts.js';
import { keyboardShortcutsAction } from './keyboardShortcuts.js';
import { shortcutComposing, shortcutKey } from './shortcutEvent.js';

export function useDesktopEvents(onAction, onError) {
  const callbacks = useRef({ onAction, onError });
  callbacks.current = { onAction, onError };
  useEffect(() => {
    let disposed = false;
    const unsubscribers = [];
    const register = async (promise) => {
      try {
        const unsubscribe = await promise;
        if (disposed) unsubscribe(); else unsubscribers.push(unsubscribe);
      } catch (error) { callbacks.current.onError(error); }
    };
    register(desktop.onMenu((id) => callbacks.current.onAction(id)));
    register(desktop.onClose(() => callbacks.current.onAction('quit')));
    const keyboard = (event) => {
      // The native menu owns these accelerators in the desktop build.
      if (desktopAvailable || shortcutComposing(event) || !(event.metaKey || event.ctrlKey) || event.altKey) return;
      const key = shortcutKey(event);
      const id = { n: 'new', o: 'open', s: event.shiftKey ? 'save-as' : 'save', w: 'close',
        t: event.shiftKey ? 'reopen' : undefined, '=': 'font-increase', '+': 'font-increase', '-': 'font-decrease', '0': 'font-reset' }[key];
      if (id) { event.preventDefault(); callbacks.current.onAction(id); }
    };
    const focusModeKeyboard = (event) => {
      if (desktopAvailable || shortcutComposing(event) || !(event.metaKey || event.ctrlKey) || !event.shiftKey || event.altKey
        || shortcutKey(event) !== 'k') return;
      // Capture before Monaco's default delete-line shortcut can edit the text.
      event.preventDefault(); event.stopPropagation();
      callbacks.current.onAction('zen-mode');
    };
    const fileInfoKeyboard = (event) => {
      if (desktopAvailable || shortcutComposing(event) || !(event.metaKey || event.ctrlKey) || !event.altKey || event.shiftKey
        || shortcutKey(event) !== 'i') return;
      event.preventDefault(); event.stopPropagation();
      callbacks.current.onAction('file-info');
    };
    const bookmarkKeyboard = (event) => {
      if (desktopAvailable || shortcutComposing(event) || !(event.metaKey || event.ctrlKey)) return;
      const key = shortcutKey(event);
      const mac = /Mac/.test(navigator.platform);
      const id = key === 'b' && event.shiftKey && !event.altKey ? 'bookmarks'
        : event.altKey && key === 'k' ? event.shiftKey
          ? mac && event.metaKey && event.ctrlKey ? 'previous-bookmark' : 'next-bookmark' : 'toggle-bookmark'
          : !mac && event.altKey && event.shiftKey && key === 'j' ? 'previous-bookmark' : null;
      if (id) { event.preventDefault(); event.stopPropagation(); callbacks.current.onAction(id); }
    };
    const workspaceLocatorKeyboard = (event) => {
      if (desktopAvailable || shortcutComposing(event) || !(event.metaKey || event.ctrlKey) || !event.altKey || !event.shiftKey
        || shortcutKey(event) !== 'f') return;
      event.preventDefault(); event.stopPropagation(); callbacks.current.onAction('workspace-locator');
    };
    const quickOpenKeyboard = (event) => {
      if (desktopAvailable || shortcutComposing(event) || !(event.metaKey || event.ctrlKey) || event.altKey
        || shortcutKey(event) !== 'p') return;
      // Capture before Monaco opens its own command menu or the browser prints.
      event.preventDefault(); event.stopPropagation();
      callbacks.current.onAction(event.shiftKey ? 'commands' : 'quick-open');
    };
    const searchKeyboard = event => {
      if (desktopAvailable) return;
      if (event.target?.closest?.('[data-script-code-editor]')) return;
      const id = folderSearchShortcutAction(event, navigator.platform) ?? searchShortcutAction(event, navigator.platform);
      if (id) { event.preventDefault(); event.stopPropagation(); callbacks.current.onAction(id); }
    };
    const scriptKeyboard = event => {
      // macOS uses the native menu accelerator. Windows/Linux deliberately use
      // the webview event so AltGraph can be distinguished from Ctrl+Alt.
      if (desktopAvailable && /Mac/.test(navigator.platform)) return;
      const id = scriptShortcutAction(event, navigator.platform);
      if (id) { event.preventDefault(); event.stopPropagation(); callbacks.current.onAction(id); }
    };
    const helpKeyboard = event => {
      // On macOS Shift+/ produces ?, which the native menu may not match to
      // Slash. Handle a key that reaches the webview before the editor sees it;
      // keys consumed by the native menu do not reach this listener.
      if (desktopAvailable && !/Mac/.test(navigator.platform)) return;
      const id = keyboardShortcutsAction(event, navigator.platform);
      if (id) { event.preventDefault(); event.stopPropagation(); callbacks.current.onAction(id); }
    };
    window.addEventListener('keydown', focusModeKeyboard, true);
    window.addEventListener('keydown', fileInfoKeyboard, true);
    window.addEventListener('keydown', bookmarkKeyboard, true);
    window.addEventListener('keydown', workspaceLocatorKeyboard, true);
    window.addEventListener('keydown', quickOpenKeyboard, true);
    window.addEventListener('keydown', searchKeyboard, true);
    window.addEventListener('keydown', scriptKeyboard, true);
    window.addEventListener('keydown', helpKeyboard, true);
    window.addEventListener('keydown', keyboard);
    return () => {
      disposed = true;
      unsubscribers.forEach((unsubscribe) => unsubscribe());
      window.removeEventListener('keydown', keyboard);
      window.removeEventListener('keydown', focusModeKeyboard, true);
      window.removeEventListener('keydown', fileInfoKeyboard, true);
      window.removeEventListener('keydown', bookmarkKeyboard, true);
      window.removeEventListener('keydown', workspaceLocatorKeyboard, true);
      window.removeEventListener('keydown', quickOpenKeyboard, true);
      window.removeEventListener('keydown', searchKeyboard, true);
      window.removeEventListener('keydown', scriptKeyboard, true);
      window.removeEventListener('keydown', helpKeyboard, true);
    };
  }, []);
}
