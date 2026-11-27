import { useEffect, useRef } from 'react';

export function Popover({ label, disabled, children, className = '' }) {
  const ref = useRef(null);
  const close = () => { if (ref.current) ref.current.open = false; };
  useEffect(() => {
    const outside = (event) => { if (!ref.current?.contains(event.target)) close(); };
    const escape = (event) => { if (event.key === 'Escape') close(); };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape);
    window.addEventListener('blur', close);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', escape);
      window.removeEventListener('blur', close);
    };
  }, []);
  useEffect(() => { if (disabled) close(); }, [disabled]);
  return <details className={`app-popover ${className}`} ref={ref} onToggle={() => {
    if (disabled) close();
  }}>
    <summary role="button" aria-disabled={disabled} onClick={(event) => { if (disabled) event.preventDefault(); }}>{label}</summary>
    <div className="popover-content">{children(close)}</div>
  </details>;
}
