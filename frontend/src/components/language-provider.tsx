'use client';

import { formatters,isLanguage,translate,type Language } from '@/lib/i18n/translate';
import { usePathname } from 'next/navigation';
import { createContext,useContext,useEffect,useMemo,useSyncExternalStore,type ReactNode } from 'react';

export const LANGUAGE_STORAGE_KEY = 'saqta.language.v1';
const LANGUAGE_EVENT = 'saqta:language-changed';
let memoryLanguage: Language | undefined;
function getSnapshot(): Language {
  if (memoryLanguage) return memoryLanguage;
  try { const stored = localStorage.getItem(LANGUAGE_STORAGE_KEY); return isLanguage(stored) ? stored : 'ru'; }
  catch { return 'ru'; }
}
function subscribe(callback: () => void) {
  const onStorage = (event: StorageEvent) => { if (event.key === LANGUAGE_STORAGE_KEY || event.key === null) { memoryLanguage = undefined; callback(); } };
  window.addEventListener(LANGUAGE_EVENT, callback);
  window.addEventListener('storage', onStorage);
  return () => { window.removeEventListener(LANGUAGE_EVENT, callback); window.removeEventListener('storage', onStorage); };
}
function setLanguage(language: Language) {
  memoryLanguage = language;
  try { localStorage.setItem(LANGUAGE_STORAGE_KEY, language); } catch { /* The current tab still works when storage is unavailable. */ }
  window.dispatchEvent(new Event(LANGUAGE_EVENT));
}
function makeValue(language: Language) {
  return { language, setLanguage, units: (value: number | null, unit: string) => value === null ? translate("Неизвестно", language) : `${formatters(language).number(value)} ${translate(unit, language)}`, t: <T,>(value: T): T => translate(value, language), ...formatters(language) };
}
const LanguageContext = createContext(makeValue('ru'));
/** Browser tab titles by the first part of the address. */
const TITLES: Record<string, string> = {
  '/': 'Сохраняем еду с помощью данных', '/forecast': 'SaqtaFood Forecast', '/save': 'SaqtaFood Save', '/account': 'Мой аккаунт', '/billing': 'Тариф и оплата',
  '/reset-password': 'Новый пароль', '/ai': 'Как работает ИИ', '/offer': 'Публичная оферта', '/docs': 'Документация', '/about': 'О проекте',
  '/privacy': 'Политика конфиденциальности', '/terms': 'Пользовательское соглашение', '/admin': 'Администратор',
};
export function LanguageProvider({ children }: { children: ReactNode }) {
  const language = useSyncExternalStore(subscribe, getSnapshot, () => 'ru' as Language);
  const pathname = usePathname();
  const value = useMemo(() => makeValue(language), [language]);
  const title = TITLES[pathname === '/' ? '/' : `/${pathname.split('/')[1]}`] ?? 'Эта страница не найдена';
  const pageTitle = title.startsWith('SaqtaFood') ? title : `${value.t(title)} · SaqtaFood`;
  const description = value.t('Прогноз спроса и продажа подходящих остатков для пекарен Казахстана.');
  useEffect(() => { document.documentElement.lang = language; }, [language]);
  return <LanguageContext.Provider value={value}>
    <title>{pageTitle}</title>
    <meta name="description" content={description} />
    <meta property="og:title" content={pageTitle} />
    <meta property="og:description" content={description} />
    <meta property="og:site_name" content="SaqtaFood" />
    <meta property="og:type" content="website" />
    <meta property="og:locale" content={{ ru: 'ru_KZ', kk: 'kk_KZ', en: 'en_GB' }[language]} />
    {children}
  </LanguageContext.Provider>;
}
export function useI18n() { return useContext(LanguageContext); }
