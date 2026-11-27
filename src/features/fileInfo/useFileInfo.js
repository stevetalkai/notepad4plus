import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { captureFileInfo, requestFileInfo } from './fileInfo.js';

export function useFileInfo(document, platform) {
  const initial = useMemo(() => captureFileInfo(document), [document]);
  const [current, setCurrent] = useState({ document, info: initial });
  const cancelRef = useRef(null);
  const latest = useRef(document);
  latest.current = document;
  useEffect(() => {
    const cancel = requestFileInfo(document, platform, (info) => {
      if (latest.current === document) setCurrent({ document, info });
    }, initial);
    cancelRef.current = cancel;
    return cancel;
  }, [document, platform, initial]);
  const cancel = useCallback(() => cancelRef.current?.(), []);
  return { info: current.document === document ? current.info : initial, cancel };
}
