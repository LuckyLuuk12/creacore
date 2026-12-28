import { loadLanguage, resolveLanguage, storedChoice } from '#lib/i18n/index.ts';

/** Runs before the app and the website load, so that their texts are in the right language from the start. */
export const init = () => loadLanguage(resolveLanguage(storedChoice()));
