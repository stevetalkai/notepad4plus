const HEX = /^#[\da-f]{6}([\da-f]{2})?$/i;

function rgb(value, fallback) {
  const hex = HEX.test(value || "") ? value : fallback;
  return [1, 3, 5].map(index => parseInt(hex.slice(index, index + 2), 16));
}

function mix(a, b, amount) {
  return a.map((channel, index) => Math.round(channel * (1 - amount) + b[index] * amount));
}

function opaque(value, background) {
  if (!HEX.test(value || "")) return background;
  const alpha = value.length === 9 ? parseInt(value.slice(7), 16) / 255 : 1;
  return mix(background, rgb(value), alpha);
}

function hex(color) {
  return "#" + color.map(channel => channel.toString(16).padStart(2, "0")).join("");
}

function luminance(color) {
  const values = color.map(channel => {
    const value = channel / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return values[0] * 0.2126 + values[1] * 0.7152 + values[2] * 0.0722;
}

export function contrastRatio(a, b) {
  const lightness = [luminance(rgb(a)), luminance(rgb(b))].sort((x, y) => x - y);
  return (lightness[1] + 0.05) / (lightness[0] + 0.05);
}

function readable(color, backgrounds, minimum = 4.5) {
  const passes = candidate => backgrounds.every(background =>
    contrastRatio(hex(candidate), hex(background)) >= minimum);
  if (passes(color)) return color;
  const target = [[0, 0, 0], [255, 255, 255]].sort((a, b) =>
    Math.min(...backgrounds.map(bg => contrastRatio(hex(b), hex(bg))))
      - Math.min(...backgrounds.map(bg => contrastRatio(hex(a), hex(bg)))))[0];
  for (let step = 1; step <= 100; step += 1) {
    const candidate = mix(color, target, step / 100);
    if (passes(candidate)) return candidate;
  }
  return target;
}

// Only validated editor definitions reach this function. Colors are derived for display,
// without adding preview fields to saved themes or changing the user's chosen editor colors.
export function buildPreviewPalette(definition, appearance = "light") {
  const colors = definition.colors;
  const background = opaque(colors["editor.background"], rgb(appearance === "dark" ? "#1e1e1e" : "#ffffff"));
  const foreground = readable(opaque(colors["editor.foreground"],
    rgb(luminance(background) < 0.18 ? "#eeeeee" : "#222222")), [background]);
  const surfaceTarget = luminance(foreground) < luminance(background) ? [255, 255, 255] : [0, 0, 0];
  const safeSurface = candidate => {
    for (let step = 0; step <= 100; step += 1) {
      const value = mix(candidate, surfaceTarget, step / 100);
      if (contrastRatio(hex(foreground), hex(value)) >= 4.5) return value;
    }
    return background;
  };
  const surface = safeSurface(mix(background, surfaceTarget, 0.06));
  const accent = opaque(colors["textLink.foreground"] || colors["editorLink.activeForeground"]
    || colors["editorCursor.foreground"], foreground);
  const selected = safeSurface(mix(background, accent, 0.16));
  const surfaces = [background, surface, selected];
  const tokenColor = (tokens, fallback) => {
    const rule = [...definition.rules].reverse().find(rule => tokens.includes(rule.token) && rule.foreground);
    return readable(rule ? rgb("#" + rule.foreground) : fallback, surfaces);
  };
  const palette = {
    background, surface, selected,
    foreground: readable(foreground, surfaces),
    muted: readable(mix(foreground, background, 0.25), surfaces),
    border: readable(mix(background, foreground, 0.28), [background, surface], 3),
    accent: readable(accent, surfaces),
    comment: tokenColor(["comment", "comment.line", "comment.block"], mix(foreground, background, 0.25)),
    keyword: tokenColor(["keyword", "keyword.control"], rgb("#a855f7")),
    string: tokenColor(["string", "string.quoted"], rgb("#059669")),
    number: tokenColor(["number", "constant.numeric"], rgb("#d97706")),
    title: tokenColor(["type", "type.identifier", "entity.name.function"], accent),
    error: readable(rgb("#dc2626"), surfaces),
  };
  return Object.fromEntries(Object.entries(palette).map(([key, value]) => [key, hex(value)]));
}
