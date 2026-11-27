import { useEffect, useRef } from 'react';
import { t } from '../../i18n/zh-Hans.js';

export function ScriptDemoTextPane({ title, subtitle, text, placeholder, onCopy, onError }) {
  const ref = useRef(null), mounted = useRef(false);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const failure = error => { if (mounted.current) onError?.(error); };
  const copy = () => {
    try { Promise.resolve(onCopy()).catch(failure); } catch (error) { failure(error); }
  };
  return <section className="script-demo-text-pane" aria-label={title}>
    <header><div><h3>{title}</h3><p>{subtitle}</p></div>
      <button type="button" onClick={() => { ref.current?.focus(); ref.current?.select(); }}>{t('app.select_all')}</button>
      <button type="button" className="script-demo-copy" onClick={copy}>{t('app.copy')}</button>
    </header>
    <div className="script-demo-text-surface"><textarea ref={ref} value={text} readOnly spellCheck={false}
      aria-label={title} />
      {!text && placeholder && <span className="script-demo-placeholder">{placeholder}</span>}
    </div>
  </section>;
}
