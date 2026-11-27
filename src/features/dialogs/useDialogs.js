import { useCallback, useRef, useState } from 'react';

export function useDialogs() {
  const [dialog, setDialog] = useState(null);
  const pending = useRef(null);
  const show = useCallback((next) => new Promise((resolve) => {
    pending.current?.('cancel');
    pending.current = resolve;
    setDialog(next);
  }), []);
  const finish = useCallback((answer = 'cancel') => {
    const resolve = pending.current;
    pending.current = null;
    setDialog(null);
    resolve?.(answer);
  }, []);
  const decideClose = useCallback((document) => show({ type: 'close', document }), [show]);
  return { dialog, show, finish, decideClose };
}
