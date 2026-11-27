import { useLayoutEffect, useRef, useState } from 'react';
import { graphemeSegments } from 'unicode-segmenter/grapheme';

// Keep both ends of a long parent directory, as main's native label does.
export function MiddlePath({ path }) {
  const ref = useRef(null);
  const [visible, setVisible] = useState(path);
  useLayoutEffect(() => {
    const element = ref.current;
    const context = document.createElement('canvas').getContext('2d');
    const parts = [...graphemeSegments(path)].map(({ segment }) => segment);
    const fit = () => {
      context.font = getComputedStyle(element).font;
      const width = element.clientWidth;
      if (!width || context.measureText(path).width <= width) { setVisible(path); return; }
      let low = 0, high = parts.length;
      const shorten = length => {
        const left = Math.ceil(length / 2), right = Math.floor(length / 2);
        return parts.slice(0, left).join('') + '…' + (right ? parts.slice(-right).join('') : '');
      };
      while (low < high) {
        const length = Math.ceil((low + high) / 2);
        if (context.measureText(shorten(length)).width <= width) low = length;
        else high = length - 1;
      }
      setVisible(shorten(low));
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(element);
    return () => observer.disconnect();
  }, [path]);
  return <small className="quick-open-parent" ref={ref} title={path} aria-label={path}>{visible}</small>;
}

export function parentDirectory(path) {
  const separator = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'));
  if (separator < 0) return '';
  if (separator === 0 || (separator === 2 && /^[A-Za-z]:/.test(path))) return path.slice(0, separator + 1);
  return path.slice(0, separator);
}
