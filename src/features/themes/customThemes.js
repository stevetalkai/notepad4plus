// An extension can supply user-made themes through `customThemes: source`:
//   subscribe(listener) / getSnapshot()  the current themes, each with an `id`
//   resolve(theme, systemMode)           { id, mode, scheme, variables, editor }:
//     mode is the light/dark variant in use, scheme the shell's light/dark look,
//     variables the CSS custom properties and editor the Monaco definition.
// A source whose usable() is false lists no themes (see extensions.js).
import { contributions, itemUsable } from '../../extensions.js';

const NONE = Object.freeze([]);
const EMPTY_SOURCE = Object.freeze({ subscribe: () => () => {}, getSnapshot: () => NONE, resolve: () => null });

export const customThemeSource = () => contributions('customThemes').find(itemUsable) ?? EMPTY_SOURCE;
