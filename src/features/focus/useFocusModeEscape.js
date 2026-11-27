import { useEffect, useRef } from 'react';
import { installFocusModeEscape } from './focusModeEscape.js';

export function useFocusModeEscape(root, mode, paused, exit) {
  const current = useRef(null);
  current.current = { mode, paused, exit };
  useEffect(() => installFocusModeEscape(window, {
    root: () => root.current,
    enabled: () => current.current.mode !== 'normal' && !current.current.paused && !!root.current,
    exit: () => current.current.exit(),
  }), [root]);
}
