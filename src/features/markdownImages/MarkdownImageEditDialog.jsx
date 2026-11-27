import { useLayoutEffect, useRef, useState } from 'react';
import { Crop, RotateCcw, RotateCw } from 'lucide-react';
import { t } from '../../i18n/zh-Hans.js';
import { useMarkdownFormDialog, markdownDialogBackdrop } from '../markdownEditing/markdownFormDialog.js';
import { aspectFitRect, beginDrag, croppedPixelSize, handlePosition, HANDLES, heightForWidth, numericText, rotatedSize,
  sliderRange, toDisplay, updateDrag, widthForHeight } from './imageEditGeometry.js';
import { markdownImageErrorMessage } from './markdownImagePresentation.js';
import './markdownImageDialogs.css';

const INSET = 16;

export function MarkdownImageEditDialog({ edit, onCancel, onSave, tools = () => null }) {
  const ref = useMarkdownFormDialog(), { view } = edit;
  const [quarterTurns, setQuarterTurns] = useState(0), [crop, setCrop] = useState(null);
  const [widthText, setWidthText] = useState(String(view.defaultWidth)), [heightText, setHeightText] = useState(String(view.defaultHeight));
  const working = rotatedSize(view.originalWidth, view.originalHeight, quarterTurns);
  const cropped = croppedPixelSize(working, crop);
  const targetWidth = Math.max(1, Number.parseInt(widthText, 10) || view.defaultWidth);
  const targetHeight = Math.max(1, Number.parseInt(heightText, 10) || heightForWidth(targetWidth, cropped));
  const range = sliderRange(targetWidth, cropped);
  const updateWidth = width => { setWidthText(String(width)); setHeightText(String(heightForWidth(width, cropped))); };
  const changeCrop = next => { setCrop(next); setHeightText(String(heightForWidth(targetWidth, croppedPixelSize(working, next)))); };
  const rotate = step => {
    const turns = (quarterTurns + step + 4) % 4, size = rotatedSize(view.originalWidth, view.originalHeight, turns);
    setQuarterTurns(turns); setCrop(null); setHeightText(String(heightForWidth(targetWidth, size)));
  };
  const busy = edit.saving;
  return <dialog ref={ref} className="app-dialog markdown-image-dialog markdown-image-edit-dialog" aria-labelledby="markdown-image-edit-title"
    onMouseDown={event => markdownDialogBackdrop(event, () => { if (!busy) onCancel(); })}
    onCancel={event => { event.preventDefault(); if (!busy) onCancel(); }}>
    <header className="markdown-image-header">
      <div>
        <h2 id="markdown-image-edit-title">{t('app.markdown_image_editor_title')}</h2>
        <p>{t('app.markdown_image_original_size_placeholder', { width: view.originalWidth, height: view.originalHeight })}</p>
      </div>
    </header>
    <CropPreview view={view} quarterTurns={quarterTurns} working={working} crop={crop} onCrop={changeCrop} disabled={busy} />
    <div className="markdown-image-tools">
      <button type="button" onClick={() => rotate(-1)} disabled={busy}><RotateCcw size={14} />{t('app.markdown_image_rotate_left')}</button>
      <button type="button" onClick={() => rotate(1)} disabled={busy}><RotateCw size={14} />{t('app.markdown_image_rotate_right')}</button>
      <button type="button" onClick={() => changeCrop(null)} disabled={busy || !crop}><Crop size={14} />{t('app.markdown_image_clear_crop')}</button>
      {tools(busy)}
    </div>
    <div className="markdown-image-badges">
      <Badge title={t('app.markdown_image_crop_size')} value={`${cropped.width} x ${cropped.height} px`} />
      <Badge title={t('app.markdown_image_saved_size')} value={`${targetWidth} x ${targetHeight} px`} />
    </div>
    <div className="markdown-image-dimensions">
      <label><span>{t('app.markdown_image_width')}</span><input inputMode="numeric" value={widthText} disabled={busy}
        onChange={event => { const value = numericText(event.target.value); setWidthText(value);
          if (value) setHeightText(String(heightForWidth(Number(value), cropped))); }} /></label>
      <label><span>{t('app.markdown_image_height')}</span><input inputMode="numeric" value={heightText} disabled={busy}
        onChange={event => { const value = numericText(event.target.value); setHeightText(value);
          if (value) setWidthText(String(widthForHeight(Number(value), cropped))); }} /></label>
      <span className="markdown-image-locked">{t('app.markdown_image_lock_aspect_ratio')}</span>
    </div>
    <input className="markdown-image-slider" type="range" min={range.min} max={range.max} step={1} disabled={busy}
      value={Math.min(range.max, Math.max(range.min, targetWidth))} aria-label={t('app.markdown_image_width')}
      onChange={event => updateWidth(Math.max(1, Math.round(Number(event.target.value))))} />
    {edit.error && <p className="markdown-image-error" role="alert">
      {t('app.markdown_image_asset_insert_failed_placeholder', { detail: markdownImageErrorMessage(edit.error) })}</p>}
    <footer className="markdown-image-actions">
      <button type="button" onClick={onCancel} disabled={busy}>{t('app.cancel')}</button>
      <span />
      <button type="button" disabled={busy} onClick={() => onSave({ quarterTurns, crop, size: null })}>{t('app.save')}</button>
      <button type="button" className="is-primary" disabled={busy}
        onClick={() => onSave({ quarterTurns, crop, size: { width: targetWidth, height: targetHeight } })}>
        {t('app.markdown_image_save_edited')}</button>
    </footer>
  </dialog>;
}

function Badge({ title, value }) {
  return <div className="markdown-image-badge"><span>{title}</span><strong>{value}</strong></div>;
}

function CropPreview({ view, quarterTurns, working, crop, onCrop, disabled }) {
  const frame = useRef(null), drag = useRef(null), [size, setSize] = useState({ width: 680, height: 360 });
  useLayoutEffect(() => {
    const element = frame.current, measure = () => {
      const rect = element.getBoundingClientRect();
      if (rect.width && rect.height) setSize({ width: rect.width, height: rect.height });
    };
    measure();
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : null;
    observer?.observe(element);
    return () => observer?.disconnect();
  }, []);
  const display = aspectFitRect(working, { x: INSET, y: INSET, width: size.width - INSET * 2, height: size.height - INSET * 2 });
  const odd = quarterTurns % 2 === 1;
  const imageWidth = odd ? display.height : display.width, imageHeight = odd ? display.width : display.height;
  const selection = crop ? toDisplay(crop, display) : null;
  const point = event => { const rect = frame.current.getBoundingClientRect(); return { x: event.clientX - rect.left, y: event.clientY - rect.top }; };
  return <div ref={frame} className="markdown-image-preview" data-disabled={disabled || undefined}
    onPointerDown={event => {
      if (disabled || event.button !== 0) return;
      drag.current = beginDrag(point(event), crop, display);
      if (!drag.current) return;
      event.currentTarget.setPointerCapture?.(event.pointerId);
      if (drag.current.mode === 'create') onCrop(null);
    }}
    onPointerMove={event => { if (drag.current) onCrop(updateDrag(drag.current, point(event), display)); }}
    onPointerUp={() => { drag.current = null; }} onPointerCancel={() => { drag.current = null; }}>
    <img alt="" draggable={false} src={view.previewDataURL} style={{ width: imageWidth, height: imageHeight,
      left: display.x + display.width / 2 - imageWidth / 2, top: display.y + display.height / 2 - imageHeight / 2,
      transform: `rotate(${quarterTurns * 90}deg)` }} />
    <svg className="markdown-image-overlay" width={size.width} height={size.height} aria-hidden="true">
      {selection ? <>
        <path fillRule="evenodd" className="markdown-image-mask" d={`M${display.x} ${display.y}h${display.width}v${display.height}h${-display.width}z
          M${selection.x} ${selection.y}h${selection.width}v${selection.height}h${-selection.width}z`} />
        {[1, 2].map(index => <g key={index} className="markdown-image-thirds">
          <line x1={selection.x + selection.width * index / 3} x2={selection.x + selection.width * index / 3} y1={selection.y} y2={selection.y + selection.height} />
          <line y1={selection.y + selection.height * index / 3} y2={selection.y + selection.height * index / 3} x1={selection.x} x2={selection.x + selection.width} />
        </g>)}
        <rect className="markdown-image-selection" x={selection.x} y={selection.y} width={selection.width} height={selection.height} rx={4} />
        {HANDLES.map(handle => {
          const position = handlePosition(handle, selection), corner = ['topLeft', 'topRight', 'bottomRight', 'bottomLeft'].includes(handle);
          const horizontal = handle === 'top' || handle === 'bottom';
          return corner ? <circle key={handle} className="markdown-image-handle" cx={position.x} cy={position.y} r={5} />
            : <rect key={handle} className="markdown-image-handle" rx={2} width={horizontal ? 18 : 10} height={horizontal ? 10 : 18}
              x={position.x - (horizontal ? 9 : 5)} y={position.y - (horizontal ? 5 : 9)} />;
        })}
      </> : <>
        <rect className="markdown-image-outline" x={display.x} y={display.y} width={display.width} height={display.height} />
        <text className="markdown-image-hint" x={display.x + display.width / 2} y={display.y + display.height / 2}>{t('app.markdown_image_crop_hint')}</text>
      </>}
    </svg>
  </div>;
}
