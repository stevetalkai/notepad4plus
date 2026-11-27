
export function mermaidThemeConfig(palette, systemIsDark) {
  const config = {
    startOnLoad: false,
    securityLevel: "strict",
    theme: systemIsDark ? "dark" : "default",
  };
  if (!palette) return config;
  return {
    ...config,
    theme: "base",
    themeVariables: {
      background: palette.background,
      primaryColor: palette.surface,
      primaryTextColor: palette.foreground,
      primaryBorderColor: palette.border,
      secondaryColor: palette.selected,
      secondaryTextColor: palette.foreground,
      secondaryBorderColor: palette.border,
      tertiaryColor: palette.background,
      tertiaryTextColor: palette.foreground,
      tertiaryBorderColor: palette.border,
      lineColor: palette.accent,
      textColor: palette.foreground,
      mainBkg: palette.surface,
      nodeBorder: palette.border,
      clusterBkg: palette.background,
      clusterBorder: palette.border,
      edgeLabelBackground: palette.background,
      actorBkg: palette.surface,
      actorTextColor: palette.foreground,
      actorBorder: palette.border,
      signalColor: palette.accent,
      signalTextColor: palette.foreground,
      noteBkgColor: palette.selected,
      noteTextColor: palette.foreground,
      noteBorderColor: palette.border,
    },
  };
}

// Mermaid has global configuration. Serialize initialization and rendering so a
// preview repaint cannot leak its palette into a simultaneous export.
export function createMermaidRenderer(engine) {
  let pending = Promise.resolve();
  let serial = 0;
  const generations = new WeakMap();
  return function render(container, { palette, repaint = false } = {}) {
    if (!container) return Promise.resolve();
    const generation = (generations.get(container) || 0) + 1;
    generations.set(container, generation);
    const current = () => generations.get(container) === generation;
    const task = pending.then(async () => {
      if (!current()) return;
      const entries = Array.from(container.querySelectorAll("pre > code.language-mermaid"))
        .map(code => ({ code, source: code.textContent || "" }));
      if (repaint) {
        for (const wrapper of container.querySelectorAll(".markdown-mermaid[data-mermaid-source]")) {
          entries.push({ wrapper, source: wrapper.dataset.mermaidSource });
        }
      }
      if (!entries.length) return;
      const dark = globalThis.window?.matchMedia?.("(prefers-color-scheme: dark)")?.matches;
      let initializationError;
      try {
        engine.initialize(mermaidThemeConfig(palette, dark));
      } catch (error) {
        initializationError = error;
      }
      for (const entry of entries) {
        if (!current()) return;
        const wrapper = entry.wrapper || createWrapper(entry.code, entry.source);
        try {
          if (initializationError) throw initializationError;
          const result = await engine.render(`mermaid-${Date.now()}-${++serial}`, entry.source);
          if (!current()) return;
          wrapper.innerHTML = result.svg;
          wrapper.classList.remove("markdown-render-error");
        } catch (error) {
          if (!current()) return;
          wrapper.classList.add("markdown-render-error");
          wrapper.textContent = `Mermaid render failed: ${error instanceof Error ? error.message : String(error)}`;
        }
        if (entry.code) entry.code.parentElement?.replaceWith(wrapper);
      }
    });
    pending = task.catch(() => {});
    return task;
  };
}

function createWrapper(code, source) {
  const pre = code.parentElement;
  const wrapper = code.ownerDocument.createElement("div");
  wrapper.className = "markdown-mermaid";
  wrapper.dataset.mermaidSource = source;
  wrapper.dataset.sourceLine = pre?.dataset.sourceLine || code.dataset.sourceLine || "";
  wrapper.dataset.mdBlockId = pre?.dataset.mdBlockId || code.dataset.mdBlockId || "";
  return wrapper;
}

let renderer;
export async function renderMermaidDiagrams(...args) {
  const [container, options] = args;
  if (!container || (!container.querySelectorAll('pre > code.language-mermaid').length
    && !(options?.repaint && container.querySelectorAll('.markdown-mermaid[data-mermaid-source]').length))) return;
  renderer ??= import("mermaid").then(module => createMermaidRenderer(module.default));
  return (await renderer)(...args);
}
