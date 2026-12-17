"use client";

import { useI18n } from "@/components/language-provider";

import BillingPanel from "@/features/billing/billing-panel";
import styles from "@/features/billing/billing.module.css";
import { PastryImage } from "@/components/pastry-image";
import Link from "next/link";
import { PRICING } from "./pricing.config";

export default function PricingPanel() {
  const { t, money, number } = useI18n();

  return <div className="space-y-16"><BillingPanel />
    <section className={styles.section}><header><h2>{t("Что входит")}</h2><p>{t("Один запуск — один анализ всего доступного ассортимента, горизонт 1–14 дней")}</p></header><div><table data-fits><thead><tr><th>{t("Возможности")}</th><th>{t("Покупатель")}</th><th>{t("Пекарня, Business")}</th></tr></thead><tbody>
      <tr><td>{t("Цена")}</td><td>{t("Бесплатно")}</td><td>{t(`${money(PRICING.perLocationKzt)} в месяц за точку`)}</td></tr>
      <tr><td>{t("Пробный период")}</td><td>—</td><td>{t(`${PRICING.trialDays} дней, до ${PRICING.trialLocations} точек, без карты`)}</td></tr>
      <tr><td>{t("Продукты")}</td><td>—</td><td>{t(`До ${PRICING.perLocation.products} на каждую точку`)}</td></tr>
      <tr><td>{t("Запуски анализа / месяц")}</td><td>—</td><td>{t(`До ${number(PRICING.perLocation.forecastRuns)} на каждую точку`)}</td></tr>
      <tr><td>{t("SaqtaFood Save")}</td><td>{t("Поиск и бронирование")}</td><td>{t("Размещение бесплатно, 5% с завершённой продажи")}</td></tr>
    </tbody></table></div><p className={styles.small}>{t("Тариф не гарантирует точность прогноза или экономию: решение о выпечке всегда принимает человек.")}</p></section>
    <section className={`${styles.section} ${styles.free}`}><PastryImage name="баурсак" size={150} /><header><h2>{t("Сохранять ценность еды можно бесплатно")}</h2><p>{t("Размещать остатки в Save можно без тарифа. Мы берём 5% только с выданного заказа. Бронь и отмена бесплатны, а покупатель платит в пекарне.")}</p><Link href="/save" className="btn-secondary mt-5">{t("Открыть SaqtaFood Save")}</Link></header></section>
  </div>;
}
