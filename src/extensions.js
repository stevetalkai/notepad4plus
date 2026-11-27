// Another edition registers its extensions before main.jsx starts the app.
// Shared code reads them from here and never imports edition code itself.
const extensions = [];

export function registerExtension(extension) {
  if (!extension?.id || extensions.some(item => item.id === extension.id)) throw new Error('Invalid extension');
  extensions.push(Object.freeze({ ...extension }));
}

export function registeredExtensions() {
  return extensions;
}

// Every extension's entries for one extension point, in registration order.
export function contributions(key) {
  return extensions.flatMap(extension => extension[key] ?? []);
}

// An item an extension contributes (a device group, a pack, a menu entry...) may
// carry `badge`, text shown before its label; `guard()`, asked before the item
// runs or is chosen (false stops it); and `usable()`, false while the item may
// not take effect, so a saved choice of it is not restored.
export const badgedLabel = (item, label) => item?.badge ? `${item.badge} ${label}` : label;
export const guardAllows = item => item?.guard?.() !== false;
export const itemUsable = item => item?.usable?.() !== false;
