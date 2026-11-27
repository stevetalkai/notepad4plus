// Source: fixed main de52d696; preserve its Markdown behavior.
const CODE_COPY_BUTTON_SELECTOR = 'button[data-markdown-code-copy="true"]';

export function codeCopyPayloadFromTarget(target, preview) {
  const button = target?.closest?.(CODE_COPY_BUTTON_SELECTOR);
  if (!button || !preview?.contains?.(button)) {
    return null;
  }

  const pre = button.closest?.("pre");
  if (!pre || !preview.contains(pre)) {
    return null;
  }

  const code = pre.querySelector?.("code");
  if (!code || !preview.contains(code)) {
    return null;
  }

  return {
    button,
    text: String(code.textContent ?? ""),
  };
}
