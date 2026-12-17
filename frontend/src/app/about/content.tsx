"use client";

import { useI18n } from "@/components/language-provider";

import { PRICING_CONNECTION_COPY,PRICING_CONNECTION_TITLE } from "@/features/forecast/pricing.config";
import { ArrowRight,ChartNoAxesCombined,ShieldCheck,ShoppingBag } from "lucide-react";
import Image from "next/image";
import Link from "next/link";


export default function AboutPage() {
  const { t } = useI18n();

  return <article className="mx-auto max-w-5xl pb-10">
    <div className="flex items-center gap-4"><Image src="/brand/saqta-symbol.svg" width={56} height={56} alt=""/><p className="eyebrow">{t("Создано в Казахстане · начинаем с пекарен Астаны")}</p></div>
    <h1 className="mt-7 max-w-3xl text-3xl font-semibold leading-tight tracking-tight text-strong md:text-4xl">{t("Сохранение еды начинается")}<br className="hidden sm:block"/> {t(" с хорошего плана.")}</h1>
    <p className="mt-6 max-w-3xl text-base leading-8 text-muted">{t("SaqtaFood — технология для пекарен, которым нужно точнее планировать выпечку и находить покупателей для подходящих остатков. Название вдохновлено казахским «сақта»: сохранять, беречь, защищать.")}</p>
    <div className="mt-10 grid gap-5 md:grid-cols-2">
      <section className="card p-7"><ChartNoAxesCombined className="text-accent" size={28}/><h2 className="mt-5 text-xl font-semibold text-strong">SaqtaFood Forecast</h2><p className="mt-4 text-sm leading-7 text-muted">{t("Платное направление продукта: история продаж, объяснимый прогноз, рекомендация с учётом остатков и проверка на прошлых днях. Сценарный калькулятор помогает оценить возможное сокращение затрат на списания.")}</p><Link href="/forecast" className="mt-6 inline-flex items-center gap-2 text-sm font-semibold text-accent">{t("Открыть прогнозирование")}<ArrowRight size={16}/></Link></section>
      <section className="card p-7"><ShoppingBag className="text-accent" size={28}/><h2 className="mt-5 text-xl font-semibold text-strong">SaqtaFood Save</h2><p className="mt-4 text-sm leading-7 text-muted">{t("Бесплатное размещение пригодных к продаже остатков на всех тарифах. Пекарня задаёт цену и окно самовывоза, покупатель оформляет демо-заказ. Количество резервируется в базе; отмена возвращает резерв. Комиссия бизнес-модели — 5% от скидочной суммы завершённой продажи, без платы за публикацию, резерв или отмену. Платежи и перечисления не интегрированы.")}</p><Link href="/save" className="mt-6 inline-flex items-center gap-2 text-sm font-semibold text-accent">{t("Перейти в SaqtaFood Save")}<ArrowRight size={16}/></Link></section>
    </div>
    <section className="mt-8 rounded-2xl border border-line bg-tint p-7"><h2 className="text-xl font-semibold text-strong">{t("Сначала предотвращать излишки. Затем сохранять их ценность.")}</h2><p className="mt-4 text-sm leading-7 text-muted">{t("Forecast работает до производства, Save — с остатками после него. Продажа остатка не доказывает, что продукт иначе был бы выброшен. Прогноз и экономия не гарантированы; показатели выдач и списаний опираются на записи, а не на выдуманные экологические коэффициенты.")}</p></section>
    <section className="card mt-8 p-7"><h2 className="text-xl font-semibold text-strong">{t(PRICING_CONNECTION_TITLE)}</h2><p className="mt-4 text-sm leading-7 text-muted">{t(PRICING_CONNECTION_COPY)}</p><Link href="/billing" className="btn-secondary mt-5">{t("Посмотреть тарифы")}</Link></section>
    <section className="mt-8 flex items-start gap-3 rounded-2xl border border-line p-6"><ShieldCheck className="mt-1 shrink-0 text-accent" size={22}/><div><h2 className="font-semibold text-strong">{t("Открытое демо — только синтетические данные")}</h2><p className="mt-3 text-sm leading-7 text-muted">{t("Публичное DEMO не принимает реальные файлы. Для данных пекарни требуется отдельное окружение реальных данных: вход, собственная организация и активный тариф для Forecast. Сервер проверяет права организации и не переносит в неё демонстрационные записи. Анкета не заменяет историю ежедневных продаж.")}</p><Link href="/docs" className="mt-4 inline-flex text-sm font-semibold text-accent">{t("Методика и документация")}</Link></div></section>
  </article>;
}
