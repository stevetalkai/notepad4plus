import { useEffect, useState } from 'react';
import { getIconPack, iconPresentation } from './iconPacks.js';
import { useIconPackId } from './IconPackContext.jsx';
import './iconPacks.css';

export function PackIcon({ iconKey, packId, size = 14, symbolSize = size, Fallback,
  strokeWidth = 1.7, className = '', ...accessibleProps }) {
  const contextId = useIconPackId();
  const selectedId = getIconPack(packId ?? contextId).id;
  const { src, scale, radius } = iconPresentation(selectedId, iconKey, size);
  const [failedSrc, setFailedSrc] = useState(null);
  // Retry a new source, but never retry a failed image on every render.
  useEffect(() => { setFailedSrc(null); }, [src]);
  const showImage = !!src && failedSrc !== src;
  const { style, 'aria-label': label, 'aria-labelledby': labelledBy, ...props } = accessibleProps;
  const named = !!label || !!labelledBy;

  return <span {...props} className={`pack-icon${className ? ` ${className}` : ''}`}
    role={named ? 'img' : props.role} aria-hidden={named ? undefined : props['aria-hidden'] ?? true}
    aria-label={label} aria-labelledby={labelledBy}
    data-icon-pack={selectedId} data-icon-key={iconKey} data-icon-source={showImage ? 'pack' : 'builtin'}
    style={{ ...style, width: size, height: size, borderRadius: showImage ? radius : 0 }}>
    {showImage ? <img key={src} className="pack-icon-image" src={src} alt="" aria-hidden="true"
      draggable={false} style={{ transform: `scale(${scale})` }} onError={() => setFailedSrc(src)} />
      : Fallback && <Fallback size={symbolSize} strokeWidth={strokeWidth} aria-hidden="true" focusable="false" />}
  </span>;
}
