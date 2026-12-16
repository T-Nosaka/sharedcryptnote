import { cookies, headers } from 'next/headers';
import { getRequestConfig } from 'next-intl/server';
import { LOCALE_COOKIE, type Locale } from './config';

// Locale resolution: explicit user choice (cookie) wins; on first visit,
// fall back to the browser language (Japanese -> ja, anything else -> en).
export default getRequestConfig(async () => {
  const cookieLocale = (await cookies()).get(LOCALE_COOKIE)?.value;
  let locale: Locale;
  if (cookieLocale === 'ja' || cookieLocale === 'en') {
    locale = cookieLocale;
  } else {
    const acceptLanguage = (await headers()).get('accept-language') ?? '';
    locale = acceptLanguage.toLowerCase().startsWith('ja') ? 'ja' : 'en';
  }
  return {
    locale,
    messages: (await import(`../../messages/${locale}.json`)).default,
  };
});
