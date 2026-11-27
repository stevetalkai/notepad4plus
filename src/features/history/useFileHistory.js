import { useEffect, useRef, useState } from 'react';
import { listHistory, readHistory, deleteHistory } from '../documents/historyOperations.js';
import { errorMessage } from '../../i18n/zh-Hans.js';

export function previewText(text) {
  let count = 0; let length = 0;
  // Match Swift Character: a joined emoji or CRLF is one displayed character.
  const segments = new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(text);
  for (const { segment } of segments) {
    if (count++ === 5000) break;
    length += segment.length;
  }
  return { text: text.slice(0, length), truncated: length < text.length };
}

export function useFileHistory(session, target) {
  const [items, setItems] = useState([]);
  const [selected, setSelected] = useState(null);
  const [preview, setPreview] = useState(null);
  const [loading, setLoading] = useState(true);
  const [reading, setReading] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState(null);
  const [refresh, setRefresh] = useState(0);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);

  useEffect(() => {
    let cancelled = false;
    setLoading(true); setError(null); setPreview(null);
    listHistory(session, target).then((next) => {
      if (cancelled) return;
      setItems(next);
      setSelected((previous) => next.some((item) => item.id === previous) ? previous : next[0]?.id ?? null);
    }).catch((failure) => { if (!cancelled) { setError(errorMessage(failure)); setItems([]); setSelected(null); } })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [session, target, refresh]);

  useEffect(() => {
    let cancelled = false;
    setPreview(null);
    if (!selected || loading) { setReading(false); return; }
    setReading(true); setError(null);
    readHistory(session, target, selected).then((result) => {
      if (!cancelled) setPreview({ ...previewText(result.snapshot.text), info: result.snapshot.info });
    }).catch((failure) => { if (!cancelled) setError(errorMessage(failure)); })
      .finally(() => { if (!cancelled) setReading(false); });
    return () => { cancelled = true; };
  }, [session, target, selected, loading, refresh]);

  const remove = async () => {
    if (!selected || deleting) return;
    setDeleting(true); setError(null);
    try {
      await deleteHistory(session, target, selected);
      if (alive.current) setRefresh((value) => value + 1);
    } catch (failure) { if (alive.current) setError(errorMessage(failure)); }
    finally { if (alive.current) setDeleting(false); }
  };
  return { items, selected, select: setSelected, preview, loading, reading, deleting, error, remove };
}
