// Prints a page through the engine's own print dialog without showing it in
// the window: a hidden same-document frame holds only the escaped print page.
export function printPage(html, root = globalThis.document) {
  return new Promise((resolve, reject) => {
    const frame = root.createElement('iframe');
    frame.setAttribute('aria-hidden', 'true');
    frame.tabIndex = -1;
    Object.assign(frame.style, { position: 'fixed', right: '0', bottom: '0', width: '0', height: '0', border: '0', visibility: 'hidden' });
    frame.addEventListener('load', () => {
      try {
        frame.contentWindow.focus();
        // Chromium and WebKitGTK return after the dialog closes.
        frame.contentWindow.print();
        resolve();
      } catch (error) { reject(error); }
      finally { setTimeout(() => frame.remove(), 0); }
    }, { once: true });
    frame.srcdoc = html;
    root.body.appendChild(frame);
  });
}
