"use client";

import { useI18n } from "@/components/language-provider";

import type { Order } from "@/types/api";

export const tiynMoney = (value: number) => new Intl.NumberFormat("ru-KZ", { minimumFractionDigits: value % 100 ? 2 : 0, maximumFractionDigits: 2 }).format(value / 100) + " ₸";

export function SaveSettlement({ order }: { order: Order }) {
  const { t, tiynMoney } = useI18n();

  const settlement = order.settlement;
  if (!settlement) return <p className="mt-4 text-sm text-muted">{t("Расчёт комиссии пока недоступен. Обновите заказ.")}</p>;
  const completed = order.status === "collected";
  return <section aria-label={t(`Расчёт продажи заказа ${order.id}`)} className="mt-4 rounded-xl border border-line bg-tint p-4">
    <dl className="grid gap-3 text-sm sm:grid-cols-3">
      <div><dt className="text-muted">{t(completed ? "Завершённая продажа по скидке" : "Завершённые продажи")}</dt><dd className="mt-1 font-semibold text-strong">{t(tiynMoney(settlement.completed_sale_tiyn))}</dd></div>
      <div><dt className="text-muted">{t("Комиссия SaqtaFood · 5%")}</dt><dd className="mt-1 font-semibold text-strong">{t(tiynMoney(settlement.commission_tiyn))}</dd></div>
      <div><dt className="text-muted">{t("Расчётная сумма продавцу")}</dt><dd className="mt-1 font-semibold text-strong">{t(tiynMoney(settlement.seller_proceeds_tiyn))}</dd></div>
    </dl>
    {order.status === "reserved" && <p className="mt-3 text-sm leading-6 text-muted">{t("Сейчас комиссия не начислена. При подтверждении выдачи она составит ")}{t(tiynMoney(settlement.estimated_commission_tiyn))} {t(" от скидочной суммы заказа.")}</p>}
    {order.status === "cancelled" && <p className="mt-3 text-sm text-muted">{t("Заказ отменён. Комиссия не начисляется.")}</p>}
    {settlement.status === "historical_estimate" && <p className="mt-3 text-sm leading-6 text-muted">{t("Архивный заказ: оценка по новой модели 5%, без создания исторического начисления.")}</p>}
    <p className="mt-3 text-sm leading-6 text-muted">{t("Размещение бесплатно. Это расчёт по бизнес-модели: платёжная система не подключена, деньги не списаны и не перечислены.")}</p>
  </section>;
}
