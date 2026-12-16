export const locales = ['ja', 'en'] as const;
export type Locale = (typeof locales)[number];
export const LOCALE_COOKIE = 'locale';
