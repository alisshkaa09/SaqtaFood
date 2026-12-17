"use client";

import { ChevronLeft, ChevronRight, Printer } from "lucide-react";
import { useState, type CSSProperties } from "react";
import { useI18n } from "@/components/language-provider";
import { PastryImage } from "@/components/pastry-image";
import { Card, Empty, ErrorState, Loading, today } from "@/components/ui";
import { useApi } from "@/lib/api";
import { KnowledgeBar, type Knowledge } from "./close-day";
import styles from "./day.module.css";
import { shiftDay } from "./day-tools";
import type { AnalysisState } from "./types";

export type WeekReport = {
  bakery: string; location: string; knowledge: Knowledge; first_date: string | null; last_date: string | null;
  period: { start: string; end: string } | null;
  closed_days?: number; sold?: number;
  days?: { date: string; sold: number; remaining: number | null }[];
  products?: { product_id: number; product_name: string; unit: string; sold: number; remaining: number | null; sold_out_days: number; error_percent: number | null }[];
  leftovers?: { remaining: number; value_kzt: number; share_percent: number | null; previous_share_percent: number | null };
  accuracy?: { ai_percent: number | null; yesterday_percent: number | null; better_percent: number | null; planned_points: number; tested_points: number };
};

/** Says plainly who was closer, also when it was not the AI. */
export function verdict(accuracy: NonNullable<WeekReport["accuracy"]>) {
  const { ai_percent: ai, yesterday_percent: yesterday, better_percent: better } = accuracy;
  if (ai === null || yesterday === null) return null;
  if (better !== null && better > 0) return `ИИ ошибался меньше, чем план «как вчера», на ${better}%`;
  return ai === yesterday ? "ИИ и план «как вчера» ошиблись одинаково" : "На этой неделе план «как вчера» оказался точнее ИИ";
}

function Report({ week }: { week: WeekReport & { period: { start: string; end: string } } }) {
  const { t, number, dateLabel, weekday } = useI18n();
  const accuracy = week.accuracy!, leftovers = week.leftovers!, days = week.days!, products = week.products!;
  const line = verdict(accuracy);
  const worst = Math.max(accuracy.ai_percent ?? 0, accuracy.yesterday_percent ?? 0, 1);
  const peak = Math.max(1, ...days.map((day) => day.sold + (day.remaining ?? 0)));
  const change = leftovers.share_percent !== null && leftovers.previous_share_percent !== null ? leftovers.share_percent - leftovers.previous_share_percent : null;
  return (
    <div className={`print-area ${styles.week}`}>
      <header className={styles.weekTop}>
        <div><h2>{week.bakery}</h2><p>{week.location} · {dateLabel(week.period.start)} – {dateLabel(week.period.end)} · {t(`Записано дней: ${week.closed_days} из 7`)}</p></div>
        <button type="button" className={`no-print ${styles.ghost}`} onClick={() => window.print()}><Printer size={18} aria-hidden="true" />{t("Распечатать или сохранить PDF")}</button>
      </header>

      <section className={styles.duel} aria-label={t("Точность прогноза")}>
        {line ? (
          <>
            <h3>{t(line)}</h3>
            <dl>
              {([["Прогноз ИИ", accuracy.ai_percent!, true], ["План «как вчера»", accuracy.yesterday_percent!, false]] as const).map(([label, value, ai]) => (
                <div key={label} data-ai={ai || undefined}><dt>{t(label)}</dt><dd><i style={{ "--w": value / worst } as CSSProperties} /><b>{number(value, 1)}%</b></dd></div>
              ))}
            </dl>
            <p>{t("Средняя ошибка в процентах от продаж. Чем меньше, тем лучше.")} {t(accuracy.planned_points
              ? accuracy.tested_points ? "Часть дней сравнили с планом, сделанным заранее, остальные проверили на истории." : "Сравнили с планом, который был сделан до этих дней."
              : "Пока это проверка на вашей истории: ИИ не видел эти дни, когда считал.")}</p>
          </>
        ) : <><h3>{t("Точность появится после первого расчёта")}</h3><p>{t("Рассчитайте план и закройте хотя бы один день из него.")}</p></>}
      </section>

      <section className={styles.numbers} aria-label={t("Главное за неделю")}>
        <div><b>{number(week.sold!)}</b><span>{t("продано за неделю")}</span></div>
        <div><b>{number(leftovers.remaining)}</b><span>{leftovers.value_kzt ? <>{t("осталось, по цене продажи это")} {number(leftovers.value_kzt)} ₸</> : t("осталось")}</span></div>
        <div><b>{leftovers.share_percent === null ? "—" : `${number(leftovers.share_percent, 1)}%`}</b><span>{t("выпечки осталось непроданной")}{change !== null && Math.abs(change) >= 0.1 && <>. {t(change < 0 ? `Неделей раньше было больше на ${number(-change, 1)} п. п.` : `Неделей раньше было меньше на ${number(change, 1)} п. п.`)}</>}</span></div>
      </section>

      <section className={styles.chart} aria-label={t("Продажи и остатки по дням")}>
        <h3>{t("По дням")}</h3>
        <ul>
          {days.map((day, index) => (
            <li key={day.date} data-empty={(day.sold === 0 && day.remaining === null) || undefined}>
              <b>{day.sold || day.remaining !== null ? number(day.sold) : "—"}</b>
              <span className={styles.bar} style={{ "--order": index } as CSSProperties} aria-hidden="true">
                <i style={{ height: `${((day.remaining ?? 0) / peak) * 100}%` }} /><u style={{ height: `${(day.sold / peak) * 100}%` }} />
              </span>
              <span>{weekday(day.date)}<small>{day.remaining !== null && <><span>{t("ост.")} </span>{number(day.remaining)}</>}</small></span>
            </li>
          ))}
        </ul>
        <p className={styles.legend}><u aria-hidden="true" />{t("Продано")}<i aria-hidden="true" />{t("Осталось")}</p>
      </section>

      <section className={styles.goods}>
        <h3>{t("По продуктам")}</h3>
        <table>
          <thead><tr>{["Продукт", "Продано", "Осталось", "Раскупили полностью", "Ошибка ИИ"].map((label) => <th key={label}>{t(label)}</th>)}</tr></thead>
          <tbody>
            {products.map((row) => (
              <tr key={row.product_id}>
                <th scope="row"><span><PastryImage name={row.product_name} size={44} />{row.product_name}</span></th>
                <td data-label={t("Продано")}>{number(row.sold)} {t(row.unit)}</td>
                <td data-label={t("Осталось")}>{row.remaining === null ? "—" : number(row.remaining)}</td>
                <td data-label={t("Раскупили полностью")}>{t(`дней: ${row.sold_out_days}`)}</td>
                <td data-label={t("Ошибка ИИ")}>{row.error_percent === null ? "—" : `${number(row.error_percent, 1)}%`}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      <p className={styles.origin}>{t("Посчитано по записям вашей пекарни. Ничего не додумываем: пустые дни остаются пустыми.")}</p>
    </div>
  );
}

export function Week({ state, onClose }: { state: AnalysisState; onClose: () => void }) {
  const { t, dateLabel } = useI18n();
  const [location, setLocation] = useState(state.locations[0]?.id ?? 0), [end, setEnd] = useState("");
  const week = useApi<WeekReport>(location ? `/analysis/week?location_id=${location}${end ? `&end=${end}` : ""}` : null);
  if (week.error) return <ErrorState error={week.error} retry={week.reload} />;
  if (!week.data) return <Loading />;
  const { period, first_date: first } = week.data;
  if (!period) return <Card><Empty title={t("Неделя ещё не началась")} description={t("Закройте первый день или загрузите историю продаж, и здесь появится отчёт.")} /><p className="text-center"><button type="button" className="btn-primary" onClick={onClose}>{t("Закрыть день")}</button></p></Card>;
  return (
    <div className="space-y-5">
      <div className={styles.when}>
        <button type="button" aria-label={t("Предыдущая неделя")} disabled={week.loading || !first || first >= period.start} onClick={() => setEnd(shiftDay(period.end, -7))}><ChevronLeft size={22} aria-hidden="true" /></button>
        <p className={styles.range}>{dateLabel(period.start)} – {dateLabel(period.end)}</p>
        <button type="button" aria-label={t("Следующая неделя")} disabled={week.loading || period.end >= (week.data.last_date ?? today())} onClick={() => setEnd(shiftDay(period.end, 7))}><ChevronRight size={22} aria-hidden="true" /></button>
        {state.locations.length > 1 && <label><span className="sr-only">{t("Точка")}</span><select className="field" value={location} onChange={(event) => { setLocation(Number(event.target.value)); setEnd(""); }}>{state.locations.map((place) => <option key={place.id} value={place.id}>{place.name}</option>)}</select></label>}
      </div>
      <Report key={`${period.end}:${location}`} week={{ ...week.data, period }} />
      <div className={styles.growth}><KnowledgeBar knowledge={week.data.knowledge} /></div>
    </div>
  );
}
