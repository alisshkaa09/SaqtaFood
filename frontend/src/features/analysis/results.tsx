"use client";
import {
  Area,
  CartesianGrid,
  ComposedChart,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { useI18n } from "@/components/language-provider";
import { PastryImage } from "@/components/pastry-image";
import { RollingNumber } from "@/components/rescued-counter";
import { Card, Notice, today } from "@/components/ui";
import type { AnalysisItem, AnalysisReport } from "./types";
import { DailyPlan } from "./daily-plan";
import Link from "next/link";
import { ArrowRight, CalendarHeart, Check, ChefHat, ChevronDown, MessageCircle, Printer, RotateCcw, Sparkles } from "lucide-react";
import { useState, type CSSProperties } from "react";
import styles from "./results.module.css";
import { holidayOn, planLine, planLines, type Decision, type PlanLine } from "./day-tools";
import { Kitchen } from "./kitchen";
import { Stepper } from "./stepper";
import type { Decide } from "./use-decisions";
const NO_DECISIONS = new Map<string, Decision>();
const methods: Record<string, string> = {
  last: "Последнее наблюдение",
  mean7: "Среднее последних 7 наблюдений",
  seasonal: "Аналогичный день недели",
  weighted: "Среднее с поправкой на день недели",
  ridge: "Регрессия по прошлым продажам и дням недели",
  questionnaire: "Оценка по анкете",
};
const facts: Record<string, string> = {
  stale:
    "История не обновлялась больше недели. Обновите продажи перед принятием решения.",
  estimate:
    "Это предварительная оценка по вашим ответам, а не прогноз, обученный на истории.",
  history: "Расчёт основан на фактически записанных продажах.",
  empty: "Пока недостаточно данных для числового прогноза.",
  metrics:
    "Качество проверено на последних 7 наблюдениях, которые не участвовали в выборе модели.",
  no_metrics:
    "Данных пока недостаточно для отдельной проверки точности. Метрики не рассчитаны.",
  stock:
    "При планировании учтён подтверждённый остаток без резерва Save. Проверьте срок хранения.",
  no_stock:
    "Текущий остаток неизвестен. Рекомендация по производству не рассчитана.",
  daily_tracking:
    "Записывайте продажи и остатки каждый день, включая дни с нулевыми продажами.",
  gaps: "В истории есть пропуски. Они не заменены нулевыми продажами.",
  rising: "Средние продажи последних 7 наблюдений выше предыдущих 7.",
  falling: "Средние продажи последних 7 наблюдений ниже предыдущих 7.",
  stable: "Средние продажи двух последних периодов совпадают.",
};
export function accuracySummary(item: AnalysisItem) {
  if (!item.metrics || !item.model) return null;
  const naive = item.comparison.find((row) => row.model === "last");
  const chosen = item.comparison.find((row) => row.model === item.model);
  const gain = naive && chosen && naive.mae > 0 && chosen.mae < naive.mae ? Math.round((1 - chosen.mae / naive.mae) * 100) : null;
  return { wape: item.metrics.wape, gain, tried: item.comparison.length };
}
function ItemDetails({ item }: { item: AnalysisItem }) {
  const { t, number, dateLabel } = useI18n();
  const accuracy = accuracySummary(item);
  const chart = [
    ...item.actual_history.slice(-28).map((p) => ({ date: p.date, actual: p.sold as number | undefined, demand: undefined as number | undefined })),
    ...item.daily.map((p) => ({ date: p.date, actual: undefined as number | undefined, demand: p.demand as number | undefined })),
  ];
  return (
    <div className={styles.details}>
      {item.status !== "insufficient" && (
        <>
          <dl className={styles.totals}>
            <div><dt>{t("Ожидаемый спрос за период")}</dt><dd>{number(item.demand ?? 0)} <small>{t(item.unit)}</small></dd></div>
            <div><dt>{t("Рекомендуемое производство")}</dt><dd>{item.production == null ? "—" : <>{number(item.production)} <small>{t(item.unit)}</small></>}</dd></div>
            <div><dt>{t("Доступный текущий остаток")}</dt><dd>{item.inventory == null ? t("Неизвестно") : <>{number(item.inventory)} <small>{t(item.unit)}</small></>}</dd></div>
          </dl>
          {accuracy && (
            <p className={styles.accuracy}>
              <Sparkles size={18} aria-hidden="true" />
              {t(`ИИ проверил методов: ${accuracy.tried}. Выбран: «${t(methods[item.model!] || item.model!)}».`)}
              {accuracy.wape !== null && <span>{t(`Ошибка на проверке — ${number(accuracy.wape, 1)}%.`)}</span>}
              {accuracy.gain !== null && accuracy.gain > 0 && <strong>{t(`Точнее, чем «как вчера», на ${accuracy.gain}%.`)}</strong>}
            </p>
          )}
          <div
            className="mt-6 h-64 w-full"
            role="img"
            aria-label={t("Фактические продажи и прогноз спроса")}
          >
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart
                data={chart}
                margin={{ top: 15, right: 15, left: -20, bottom: 5 }}
              >
                <CartesianGrid vertical={false} stroke="var(--color-line)" />
                <XAxis
                  dataKey="date"
                  tickFormatter={dateLabel}
                  tick={{ fontSize: 13 }}
                  minTickGap={30}
                  axisLine={false}
                  tickLine={false}
                />
                <YAxis
                  tick={{ fontSize: 13 }}
                  axisLine={false}
                  tickLine={false}
                />
                <Tooltip labelFormatter={(value) => dateLabel(String(value))} />
                <Area
                  dataKey="actual"
                  name={t("Фактические продажи")}
                  stroke="var(--color-accent)"
                  fill="var(--color-tint)"
                  strokeWidth={2}
                  connectNulls={false}
                />
                <Line
                  dataKey="demand"
                  name={t(
                    item.status === "estimate" ? "Оценка по анкете" : "Прогноз",
                  )}
                  stroke="var(--color-muted)"
                  strokeWidth={2.5}
                  strokeDasharray="6 4"
                  dot={false}
                  connectNulls={false}
                />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
          <div className="mb-5 flex gap-5 text-sm muted">
            <span>● {t("Фактические продажи")}</span>
            <span>
              ┄ {t(item.status === "estimate" ? "Оценка по анкете" : "Прогноз")}
            </span>
          </div>
        </>
      )}
      <ul className={styles.facts}>
        {item.explanation.facts.map((fact) => (
          <li key={fact}>{t(facts[fact] || fact)}</li>
        ))}
      </ul>
      <details className="smooth-details mt-6 border-t border-line pt-4">
        <summary className="flex min-h-11 items-center text-[15px] font-semibold text-accent">
          {t("Расчёт, качество данных и ограничения")}<ChevronDown className="turn ml-2" size={18} aria-hidden="true" />
        </summary>
        <div className="mt-5 space-y-5">
          <p className="text-sm">
            {t("Метод")}:{" "}
            {item.model ? t(methods[item.model] || item.model) : "—"}
          </p>
          <p className="text-sm muted">
            {t("Пропущенных дней")}: {item.quality.missing_days} ·{" "}
            {t("Явных нулей")}: {item.quality.zero_days} ·{" "}
            {item.quality.first_date ?? "—"} — {item.quality.last_date ?? "—"}
          </p>
          {item.metrics && (
            <>
              <div className="grid grid-cols-3 gap-3">
                {[
                  ["MAE", number(item.metrics.mae, 2)],
                  ["RMSE", number(item.metrics.rmse, 2)],
                  [
                    "WAPE",
                    item.metrics.wape === null
                      ? t("Не определена")
                      : `${number(item.metrics.wape, 2)}%`,
                  ],
                ].map(([label, value]) => (
                  <div key={label} className="rounded-xl bg-tint p-4">
                    <p className="text-sm muted">{label}</p>
                    <p className="mt-1 font-semibold">{value}</p>
                  </div>
                ))}
              </div>
              <p className="text-sm muted">
                {t("Проверочный период")}: {item.holdout_period?.join(" — ")}.{" "}
                {t(
                  "MAE и RMSE измеряются в единицах товара; WAPE — доля абсолютной ошибки. Это не гарантия будущей точности.",
                )}
              </p>
              <div className="overflow-auto">
                <table>
                  <thead>
                    <tr>
                      <th>{t("Сравнение на периоде выбора модели")}</th>
                      <th>MAE</th>
                      <th>RMSE</th>
                    </tr>
                  </thead>
                  <tbody>
                    {item.comparison.map((model) => (
                      <tr key={model.model}>
                        <td>{t(methods[model.model])}</td>
                        <td>{number(model.mae, 2)}</td>
                        <td>{number(model.rmse, 2)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
          {item.daily.length > 0 && (
            <div className="overflow-auto">
              <table>
                <thead>
                  <tr>
                    {["Дата", "Спрос", "Производство", "Расчётный избыток"].map(
                      (label) => (
                        <th key={label}>{t(label)}</th>
                      ),
                    )}
                  </tr>
                </thead>
                <tbody>
                  {item.daily.map((point) => (
                    <tr key={point.date}>
                      <td>{dateLabel(point.date)}</td>
                      <td>{point.demand}</td>
                      <td>{point.production ?? "—"}</td>
                      <td>{point.surplus ?? "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <Notice>
            {t(
              "Расчётный избыток не является физическим запасом и не публикуется в Save автоматически. Буфер производства — 10%. Перенос будущих остатков не предполагается.",
            )}
          </Notice>
          <p className="text-sm muted">{t(item.inventory_source.warning)}</p>
          <p className="text-sm muted">
            {t(
              "Погода, акции и праздники сохранены как контекст. Их причинное влияние не оценено. Доверительный интервал не рассчитан.",
            )}
          </p>
        </div>
      </details>
    </div>
  );
}

/** The person has the last word: change the advice, the forecast itself stays as it was. */
function Adjust({ line, date, decide }: { line: PlanLine; date: string; decide: Decide }) {
  const { t, number, dateLabel } = useI18n();
  const place = { date, product_id: line.product_id, location_id: line.location_id };
  return (
    <div className={`no-print ${styles.adjust}`}>
      <div><b>{t(`Сколько печём ${dateLabel(date)}?`)}</b><span>{t(`ИИ советует ${number(line.advised)}. Решаете вы.`)}</span></div>
      <Stepper label={`${t("Печём")}: ${line.name}`} value={Math.round(line.bake)} onChange={(value) => decide(place, { quantity: value === null || value === Math.round(line.advised) ? null : value })} />
      {line.changed && <button type="button" onClick={() => decide(place, { quantity: null })}><RotateCcw size={17} aria-hidden="true" />{t("Вернуть совет ИИ")}</button>}
    </div>
  );
}

function ItemRow({ item, date, peak, decisions, decide }: { item: AnalysisItem; date: string; peak: number; decisions: Map<string, Decision>; decide?: Decide }) {
  const { t, number } = useI18n();
  const [opened, setOpened] = useState(false);
  const line = planLine(item, date, decisions);
  const bake = line?.bake ?? null;
  return (
    <details className={`smooth-details ${styles.item}`} onToggle={(event) => { if (event.currentTarget.open) setOpened(true); }}>
      <summary className={styles.row}>
        <PastryImage name={item.product_name} size={72} />
        <div className={styles.name}>
          <h2>{item.product_name}{line?.done && <span className={styles.ready}><Check size={16} strokeWidth={3} aria-hidden="true" />{t("Готово")}</span>}</h2>
          <span>{item.location_name} · {t(item.status === "ready" ? "По истории продаж" : item.status === "estimate" ? "Предварительная оценка" : "Нужно больше данных")}</span>
        </div>
        <span className={styles.gauge} aria-hidden="true">
          {line && <><i style={{ "--w": line.bake / peak } as CSSProperties} /><b style={{ "--w": Math.min(line.demand, line.bake) / peak } as CSSProperties} /></>}
        </span>
        <span className={styles.demand}>{line ? line.changed ? <>{t("ИИ")} <b>{number(line.advised)}</b></> : <>{t("спрос")} <b>{number(line.demand)}</b></> : "—"}</span>
        <span className={styles.bake} data-changed={line?.changed || undefined}>{bake === null ? "—" : <span key={`${date}:${bake}`}>{number(bake)}</span>}<small>{bake === null ? "" : t(item.unit)}</small></span>
        <ChevronDown className="turn no-print" size={22} aria-hidden="true" />
      </summary>
      {line && decide && <Adjust line={line} date={date} decide={decide} />}
      {/* The chart measures its box, so it is drawn once the row has been opened. */}
      <ItemDetails item={opened ? item : { ...item, actual_history: [] }} />
    </details>
  );
}

/** The day's tray: the more of a product is baked, the bigger it lies. */
function Tray({ lines }: { lines: PlanLine[] }) {
  const top = lines.filter((line) => line.bake > 0).sort((a, b) => b.bake - a.bake).slice(0, 5);
  const most = top[0]?.bake ?? 1;
  return <div className={`no-print ${styles.tray}`} aria-hidden="true">{top.map((line) => <span key={line.key} style={{ "--s": 0.5 + 0.5 * Math.sqrt(line.bake / most) } as CSSProperties}><PastryImage name={line.name} size={210} /></span>)}</div>;
}

function Board({ report, decisions, decide, problem = "" }: { report: AnalysisReport; decisions: Map<string, Decision>; decide?: Decide; problem?: string }) {
  const { t, dateLabel, number, weekday } = useI18n();
  const [kitchen, setKitchen] = useState(false);
  const dates = [...new Set(report.items.flatMap((item) => item.daily.map((point) => point.date)))].sort();
  const [chosen, setChosen] = useState("");
  const date = dates.includes(chosen) ? chosen : dates.includes(today()) ? today() : dates[0] ?? "";
  const points = planLines(report, date, decisions);
  const peak = Math.max(1, ...points.map((point) => point.bake), ...report.items.flatMap((item) => item.daily.map((point) => point.production ?? point.demand)));
  const holiday = date ? holidayOn(date) : null;
  const oneUnit = new Set(points.map((point) => point.unit)).size === 1;
  const message = [`${t(`Испечь на ${dateLabel(date)}`)}, ${date && weekday(date)}`, "", ...points.map((point) => `${point.name}: ${number(Math.round(point.bake))} ${t(point.unit)}`), "", "SaqtaFood"].join("\n");
  return (
    <div className={`print-area ${styles.board}`}>
      <div className={styles.top}>
        <div className={styles.total}>
          <p>{date ? t(`Испечь на ${dateLabel(date)}`) : t("План выпечки")}</p>
          {oneUnit
            ? <p className={styles.sum}><RollingNumber value={Math.round(points.reduce((sum, point) => sum + point.bake, 0))} /><small>{t(points[0].unit)}</small></p>
            : <p className={styles.sum}><RollingNumber value={points.length} /><small>{t("товаров")}</small></p>}
          {points.length > 0 && (
            <div className={`no-print ${styles.actions}`}>
              {decide && <button type="button" className={styles.main} onClick={() => setKitchen(true)}><ChefHat size={21} aria-hidden="true" />{t("Экран пекаря")}</button>}
              <a className={styles.print} href={`https://wa.me/?text=${encodeURIComponent(message)}`} target="_blank" rel="noopener noreferrer"><MessageCircle size={18} aria-hidden="true" />{t("Отправить в WhatsApp")}</a>
              <button type="button" className={styles.print} onClick={() => window.print()}><Printer size={18} aria-hidden="true" />{t("Распечатать план")}</button>
            </div>
          )}
        </div>
        <Tray lines={points} />
      </div>
      {dates.length > 1 && (
        <div className={`no-print ${styles.days}`} role="radiogroup" aria-label={t("День выпечки")} style={{ "--count": dates.length, "--day": dates.indexOf(date) } as CSSProperties}>
          {dates.map((value) => <button key={value} type="button" role="radio" aria-checked={value === date} onClick={() => setChosen(value)}><span>{weekday(value)}</span><b>{Number(value.slice(8))}</b></button>)}
        </div>
      )}
      {holiday && <p className={styles.holiday}><CalendarHeart size={24} aria-hidden="true" /><span><b>{dateLabel(date)}: {t(holiday)}.</b> {t("Прогноз не учитывает праздники. Вспомните, как было в прошлом году, и поправьте план.")}</span></p>}
      {problem && <div className="p-4"><Notice kind="error">{problem}</Notice></div>}
      <div className={styles.list}>
        {report.items.map((item) => <ItemRow key={`${item.product_id}:${item.location_id}`} item={item} date={date} peak={peak} decisions={decisions} decide={decide} />)}
      </div>
      <Link href="/save" className={`no-print ${styles.handoff}`}><span><b>{t("Осталось к вечеру?")}</b>{t("Выставьте остаток в Save, покупатели рядом заберут его со скидкой.")}</span><ArrowRight size={22} aria-hidden="true" /></Link>
      {kitchen && decide && <Kitchen date={date} lines={points} error={problem} onClose={() => setKitchen(false)} onToggle={(line) => decide({ date, product_id: line.product_id, location_id: line.location_id }, { done: !line.done })} />}
    </div>
  );
}

export function Results({ report, decisions = NO_DECISIONS, decide, problem }: { report: AnalysisReport; decisions?: Map<string, Decision>; decide?: Decide; problem?: string }) {
  const { t } = useI18n();
  return (
    <section className="space-y-6" aria-label={t("Результат анализа")}>
      {report.items.length ? <Board key={report.run_id} report={report} decisions={decisions} decide={decide} problem={problem} /> : <Card><Notice>{t("Добавьте товары через файл или анкету, чтобы начать анализ.")}</Notice></Card>}
      <Notice>
        {t("Прогноз рассчитан ИИ: модель машинного обучения изучает вашу историю продаж и выбирает самый точный метод. Это рекомендация — сколько печь, решаете вы.")}{" "}
        <Link href="/ai" className="font-semibold text-accent underline underline-offset-2">{t("Как работает ИИ")}</Link>
      </Notice>
      {report.items.some((item) => item.daily.length > 0) && (
        <details className={`smooth-details ${styles.sheet}`}>
          <summary>{t("Таблица по дням и файл CSV")}<ChevronDown className="turn" size={22} aria-hidden="true" /></summary>
          <DailyPlan key={report.run_id} report={report} />
        </details>
      )}
    </section>
  );
}
