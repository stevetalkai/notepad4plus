import { getLocale } from '../../i18n/localeStore.js';
import { EDITOR_LOCALE_LOADERS } from './editorLocaleResources.js';
import { createEditorLocaleInitializer } from './editorLocaleState.js';

const initializer = createEditorLocaleInitializer({ loaders: EDITOR_LOCALE_LOADERS });
export const getEditorLocaleState = initializer.getState;
export const initializeEditorLocale = () => initializer.initialize(getLocale());
export const hasEditorLocale = locale => Object.hasOwn(EDITOR_LOCALE_LOADERS, locale);
