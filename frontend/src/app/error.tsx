'use client';

import { useI18n } from "@/components/language-provider";
import { reportPageError } from "@/lib/api";
import Link from 'next/link';
import { useEffect } from 'react';
export default function ErrorPage({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const { t } = useI18n();
  useEffect(() => { reportPageError(error.name); }, [error]);

  return <main className="mx-auto flex min-h-screen max-w-xl flex-col justify-center px-6"><p className="eyebrow">SaqtaFood</p><h1 className="page-title mt-4">{t("Не удалось открыть страницу")}</h1><p className="muted mt-4 leading-7">{t("Мы уже записали эту ошибку. Попробуйте открыть страницу ещё раз.")}</p><div className="mt-7 flex gap-3"><button className="btn-primary" onClick={reset}>{t("Повторить")}</button><Link href="/" className="btn-secondary">{t("На главную")}</Link></div></main>;
}
