import { useEffect, useId, useState } from 'react';
import { FilePlus2, MousePointer2, Plus, Trash2 } from 'lucide-react';
import { t } from '../../i18n/zh-Hans.js';
import './snippets.css';

const emptyDraft = () => ({ name: '', prefix: '', content: '' });

export function SnippetSettingsPanel({ store }) {
  const [selectedId, setSelectedId] = useState(null);
  const selected = store.snippets.find(snippet => snippet.id === selectedId);
  const [draft, setDraft] = useState(emptyDraft);
  const id = useId();
  useEffect(() => {
    if (selectedId !== null && !selected) setSelectedId(store.snippets[0]?.id ?? null);
  }, [selectedId, selected, store.snippets]);
  useEffect(() => { setDraft(selected ? { name: selected.name, prefix: selected.prefix, content: selected.content } : emptyDraft()); }, [selected]);
  const dirty = !!selected && ['name', 'prefix', 'content'].some(key => draft[key] !== selected[key]);
  const canSave = dirty && draft.name.length > 0;
  const remove = snippetId => {
    store.remove(snippetId);
    if (snippetId === selectedId) setSelectedId(store.snippets.find(snippet => snippet.id !== snippetId)?.id ?? null);
  };
  return <div className="snippet-settings-panel">
    <aside className="snippet-settings-list">
      <div className="snippet-settings-header"><span>{t('app.snippets')}</span>
        <button type="button" className="snippet-add" title={t('app.snippets_new_name')} aria-label={t('app.snippets_new_name')}
          onClick={() => {
            const added = store.add({ name: t('app.snippets_new_name'), prefix: '', content: '' });
            if (added) setSelectedId(added.id);
          }}><Plus size={12} aria-hidden="true" /></button>
      </div>
      {store.snippets.length ? <div className="snippet-settings-rows" role="listbox" aria-label={t('app.snippets')}>
        {store.snippets.map(snippet => <button type="button" key={snippet.id}
          className={`snippet-settings-row${selectedId === snippet.id ? ' is-selected' : ''}`}
          role="option" aria-selected={selectedId === snippet.id} onClick={() => setSelectedId(snippet.id)}
          onKeyDown={event => { if (event.key === 'Delete') { event.preventDefault(); remove(snippet.id); } }}>
          <span className="snippet-row-name">{snippet.name || t('app.snippets_untitled')}</span>
          {snippet.prefix && <span className="snippet-row-prefix">{snippet.prefix}</span>}
        </button>)}
      </div> : <div className="snippet-settings-empty"><FilePlus2 size={28} aria-hidden="true" /><span>{t('app.snippets_empty')}</span></div>}
    </aside>
    <section className="snippet-settings-detail">
      {store.storageWarning && <p className="snippet-storage-warning" role="alert">{t('app.snippets_storage_failed')}</p>}
      {selected ? <form className="snippet-edit-form" onSubmit={event => {
        event.preventDefault(); if (canSave) store.update({ id: selected.id, ...draft });
      }}>
        <div className="snippet-edit-fields">
          <label htmlFor={`${id}-name`}>{t('app.snippets_field_name')}</label>
          <input id={`${id}-name`} value={draft.name} placeholder={t('app.snippets_name_placeholder')}
            onChange={event => setDraft(previous => ({ ...previous, name: event.target.value }))} />
          <label htmlFor={`${id}-prefix`}>{t('app.snippets_field_prefix')}</label>
          <input id={`${id}-prefix`} className="snippet-prefix-input" value={draft.prefix}
            placeholder={t('app.snippets_prefix_placeholder')} autoComplete="off" spellCheck={false}
            onChange={event => setDraft(previous => ({ ...previous, prefix: event.target.value }))} />
        </div>
        <label className="snippet-content-label" htmlFor={`${id}-content`}>{t('app.snippets_field_content')}</label>
        <textarea id={`${id}-content`} className="snippet-content-input" value={draft.content} spellCheck={false}
          onChange={event => setDraft(previous => ({ ...previous, content: event.target.value }))} />
        <div className="snippet-edit-actions">
          <button type="button" className="snippet-delete" onClick={() => remove(selected.id)}>
            <Trash2 size={12} aria-hidden="true" />{t('app.snippets_delete')}
          </button>
          <button type="submit" className="snippet-save" disabled={!canSave}>{t('app.save')}</button>
        </div>
      </form> : <div className="snippet-settings-empty"><MousePointer2 size={32} aria-hidden="true" /><span>{t('app.snippets_select_prompt')}</span></div>}
    </section>
  </div>;
}
