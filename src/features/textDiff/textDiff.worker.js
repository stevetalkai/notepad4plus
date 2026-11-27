import { calculateTextDiff } from './calculateTextDiff.js';

self.onmessage = event => {
  try {
    const { original, modified, options } = event.data;
    self.postMessage(calculateTextDiff(original, modified, options));
  } catch { self.postMessage({ error: 'scriptDiffFailed' }); }
};
