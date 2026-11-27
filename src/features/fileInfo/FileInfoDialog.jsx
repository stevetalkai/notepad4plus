import { useEffect, useRef } from 'react';
import { Info, X } from 'lucide-react';
import { t, getLocale } from '../../i18n/zh-Hans.js';
import { encodingName } from '../documents/encodings.js';
import { useFileInfo } from './useFileInfo.js';
import { fileSizeDisplay } from './fileInfo.js';
import './fileInfo.css';

function InfoSection({ title, rows }) {
  return <section className="file-info-section" aria-label={title}>
    <h3>{title}</h3>
    <dl>{rows.map(([label, value]) => <div className="file-info-row" key={label}>
      <dt>{label}</dt><dd className={value.length > 20 ? 'file-info-mono' : ''} title={value}>{value}</dd>
    </div>)}</dl>
  </section>;
}

export function FileInfoDialog({ dialog, finish, platform }) {
  const ref = useRef(null);
  const { info, cancel } = useFileInfo(dialog.document, platform);
  useEffect(() => {
    ref.current.showModal();
    ref.current.querySelector('[data-default-focus]').focus();
  }, []);
  const close = () => { cancel(); finish('cancel'); };
  const count = (value) => value.toLocaleString(getLocale());
  const pending = t('app.file_hash_calculating');
  const fileRows = [
    [t('app.file_label_name'), info.name],
    ...(info.path ? [[t('app.file_label_path'), info.path]] : []),
    [t('app.file_label_size'), info.status === 'loading' ? pending : fileSizeDisplay(info.fileSizeBytes)],
    [t('app.file_label_encoding'), encodingName(info.encoding)],
    [t('app.file_label_line_endings'), info.eol],
    [t('app.file_label_language'), info.language],
  ];
  const contentRows = [
    [t('app.content_lines'), count(info.lines)], [t('app.content_words'), count(info.words)],
    [t('app.content_characters'), count(info.characters)],
    [t('app.content_characters_no_spaces'), count(info.charactersNoSpaces)],
  ];
  return <dialog ref={ref} className="app-dialog file-info-dialog" aria-labelledby="file-info-title"
    onCancel={(event) => { event.preventDefault(); close(); }}>
    <header className="file-info-heading"><h2 id="file-info-title"><Info size={14} />{t('app.file_information')}</h2>
      <button data-default-focus onClick={close} aria-label={t('app.dismiss_dialog')}><X size={14} /></button>
    </header>
    <div className="file-info-body" data-file-info-id={info.id} aria-busy={info.status === 'loading'}>
      <InfoSection title={t('app.file_section_file')} rows={fileRows} />
      <InfoSection title={t('app.file_section_content')} rows={contentRows} />
      {(info.status === 'loading' || info.md5) && <InfoSection title={t('app.file_section_checksums')}
        rows={[["MD5", info.md5 ?? pending], ["SHA-256", info.sha256 ?? pending]]} />}
      {info.status === 'failed' && <p className="file-info-error" role="alert">{t('app.file_info_read_failed')}</p>}
    </div>
  </dialog>;
}
