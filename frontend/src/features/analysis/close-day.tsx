"use client";

import { ArrowRight, Check, Flame, Sparkles } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { useI18n } from "@/components/language-provider";
import { PastryImage } from "@/components/pastry-image";
import { RollingNumber } from "@/components/rescued-counter";
import { ErrorState, Loading, Notice, today } from "@/components/ui";
import { errorMessage, post, useApi } from "@/lib/api";
import styles from "./day.module.css";
import { shiftDay } from "./day-tools";
import { Stepper } from "./stepper";
import type { AnalysisState } from "./types";

type DayItem = {
  product_id: number; product_name: string; unit: string; price_kzt: number | null; demand: number | null; planned: number | null;
  recorded: { sold: number; produced: number | null; remaining: number | null } | null; editable: boolean;
};
type Day = { date: string; location_id: number; items: DayItem[] };
export type Knowledge = { days: number; next_step: number | null; streak: number };
type Saved = { date: string; sold: number; remaining: number; remaining_value_kzt: number; error_percent: number | null; sold_out: string[]; knowledge: Knowledge };
type Mode = "leftovers" | "till";
/** Two counted numbers; the third one follows from them. */
type Counted = { first: number | null; left: number | null };

/** produced = sold + left. People count either the tray (baked) or the till (sold). */
export function dayLine(mode: Mode, { first, left }: Counted) {
  if (first === null || left === null) return null;
  return mode === "leftovers" ? { produced: first, remaining: left, sold: first - left } : { produced: first + left, remaining: left, sold: first };
}

function startValue(item: DayItem, mode: Mode): Counted {
  const seen = item.recorded;
  if (mode === "till") return { first: seen?.sold ?? null, left: seen?.remaining ?? null };
  return { first: seen ? seen.produced : item.planned === null ? null : Math.round(item.planned), left: seen?.remaining ?? null };
}

type Draft = Record<string, Counted>;
const draftKey = (day: Day) => `saqta.day-draft.v1:${day.location_id}:${day.date}`;
/** Counting is often interrupted by a customer: half-filled rows wait on this device until the day is saved. */
function readDraft(day: Day): Draft {
  try { return JSON.parse(localStorage.getItem(draftKey(day)) ?? "{}") as Draft; } catch { return {}; }
}
function writeDraft(day: Day, draft: Draft | null) {
  try { if (draft) localStorage.setItem(draftKey(day), JSON.stringify(draft)); else localStorage.removeItem(draftKey(day)); } catch { /* The form still works without storage. */ }
}

function DayForm({ day, onSaved }: { day: Day; onSaved: (result: Saved) => void }) {
  const { t, number } = useI18n();
  const [mode, setMode] = useState<Mode>("leftovers");
  const [edits, setEdits] = useState<Draft>(() => readDraft(day));
  const [pending, setPending] = useState(false), [error, setError] = useState("");
  const valueOf = (item: DayItem) => edits[`${mode}:${item.product_id}`] ?? startValue(item, mode);
  const change = (item: DayItem, part: Partial<Counted>) => {
    const next = { ...edits, [`${mode}:${item.product_id}`]: { ...valueOf(item), ...part } };
    setEdits(next);
    writeDraft(day, next);
  };
  const open = day.items.filter((item) => item.editable);
  const lines = open.map((item) => ({ item, line: dayLine(mode, valueOf(item)) }));
  const ready = lines.filter(({ line }) => line !== null);
  const first = mode === "leftovers" ? "Испекли" : "Продано";
  const wrong = ready.some(({ line }) => line!.sold < 0);

  async function save() {
    setPending(true);
    setError("");
    try {
      const result = await post<Saved>("/analysis/day", { date: day.date, location_id: day.location_id, items: ready.map(({ item, line }) => ({ product_id: item.product_id, ...line! })) });
      writeDraft(day, null);
      onSaved(result);
    } catch (reason) {
      setError(errorMessage(reason));
    } finally {
      setPending(false);
    }
  }

  return (
    <div className={styles.sheet}>
      <div className={styles.modes} role="radiogroup" aria-label={t("Что вы посчитали?")}>
        {([["leftovers", "Считаю остатки", "Продажи посчитаем сами"], ["till", "Знаю продажи", "Например, из кассы"]] as const).map(([key, title, text]) => (
          <button key={key} type="button" role="radio" aria-checked={mode === key} onClick={() => setMode(key)}><b>{t(title)}</b><span>{t(text)}</span></button>
        ))}
      </div>
      <ul className={styles.lines}>
        {day.items.map((item) => {
          const value = valueOf(item), line = dayLine(mode, value);
          const bad = line !== null && line.sold < 0;
          return (
            <li key={item.product_id} className={styles.line} data-ready={(line !== null && !bad) || undefined}>
              <PastryImage name={item.product_name} size={68} />
              <div className={styles.title}>
                <h3>{item.product_name}</h3>
                {!item.editable && item.recorded
                  ? <p>{t("Загружено из файла")}</p>
                  : bad
                    ? <p role="alert" className={styles.bad}>{t("Осталось больше, чем испекли")}</p>
                    : line
                      ? <p className={styles.result}><Check size={18} aria-hidden="true" />{mode === "leftovers" ? t("Продано") : t("Испекли")} <b key={`${line.sold}:${line.produced}`}>{number(mode === "leftovers" ? line.sold : line.produced)}</b> {t(item.unit)}</p>
                      : <p>{item.planned !== null ? <>{t("По плану")} {number(Math.round(item.planned))} {t(item.unit)}</> : t(item.unit)}</p>}
              </div>
              {item.editable ? (
                <div className={styles.inputs}>
                  <div><span className={styles.caption}>{t(first)}</span><Stepper label={`${t(first)}: ${item.product_name}`} value={value.first} onChange={(next) => change(item, { first: next })} /></div>
                  <div>
                    <span className={styles.caption}>{t("Осталось")}{value.left === null && <button type="button" className={styles.zero} onClick={() => change(item, { left: 0 })} aria-label={`${t("Всё раскупили")}: ${item.product_name}`}>{t("Всё раскупили")}</button>}</span>
                    <Stepper label={`${t("Осталось")}: ${item.product_name}`} value={value.left} onChange={(left) => change(item, { left })} />
                  </div>
                </div>
              ) : (
                <dl className={styles.fixed}><div><dt>{t("Продано")}</dt><dd>{number(item.recorded!.sold)}</dd></div><div><dt>{t("Осталось")}</dt><dd>{item.recorded!.remaining === null ? "—" : number(item.recorded!.remaining)}</dd></div></dl>
              )}
            </li>
          );
        })}
      </ul>
      {open.length > 0 && (
        <div className={styles.foot}>
          <p><b>{t(`Заполнено ${ready.length} из ${open.length}`)}</b><span>{t("Списанное и отданное считайте как остаток. Пустые строки не сохранятся.")}</span></p>
          <button type="button" className="btn-primary" disabled={pending || wrong || !ready.length} onClick={() => void save()}>{t(pending ? "Сохраняем…" : "Закрыть день")}</button>
          {error && <div className={styles.error}><Notice kind="error">{error}</Notice></div>}
        </div>
      )}
    </div>
  );
}

const STEPS: Record<number, string> = { 3: "первый расчёт", 28: "ИИ сам выберет лучший метод", 98: "подключится самая сильная модель" };

/** How much history the bakery has collected and what it unlocks next. The steps are the real limits of the model. */
export function KnowledgeBar({ knowledge }: { knowledge: Knowledge }) {
  const { t } = useI18n();
  const goal = knowledge.next_step;
  return (
    <div className={styles.knowledge}>
      <p><Flame size={20} aria-hidden="true" /><b>{t(`Дней подряд: ${knowledge.streak}`)}</b></p>
      <div className={styles.track} role="img" aria-label={t(`Дней в истории: ${knowledge.days}`)}><i style={{ transform: `scaleX(${goal ? knowledge.days / goal : 1})` }} /></div>
      <p>{goal ? <>{t(`Дней в истории: ${knowledge.days}`)}. {t(`До следующей ступени: ${goal - knowledge.days}`)}, {t(STEPS[goal])}.</> : t("Истории хватает для всех методов ИИ. Чем свежее записи, тем точнее план.")}</p>
    </div>
  );
}

function Done({ result, pending, onAnalyze, onMore }: { result: Saved; pending: boolean; onAnalyze: () => void; onMore: () => void }) {
  const { t, number, dateLabel } = useI18n();
  return (
    <section className={styles.done} aria-live="polite">
      <p className={styles.doneTitle}><Check size={24} aria-hidden="true" />{t(`День закрыт: ${dateLabel(result.date)}`)}</p>
      <div className={styles.doneSum}><RollingNumber value={result.sold} /><small>{t("продано за день")}</small></div>
      <div className={styles.doneFacts}>
        <div><b>{number(result.remaining)}</b><span>{result.remaining_value_kzt ? <>{t("осталось на")} {number(result.remaining_value_kzt)} ₸</> : t("осталось")}</span></div>
        {result.error_percent !== null && <div><b>{number(result.error_percent, 1)}%</b><span>{t("ошибка прогноза за день")}</span></div>}
      </div>
      {result.sold_out.length > 0 && <p className={styles.doneNote}><Sparkles size={20} aria-hidden="true" />{t("Раскупили полностью:")} {result.sold_out.join(", ")}. {t("Спрос мог быть выше, попробуйте испечь чуть больше.")}</p>}
      <KnowledgeBar knowledge={result.knowledge} />
      <div className={styles.doneActions}>
        <button type="button" className={styles.lime} disabled={pending} onClick={onAnalyze}>{t(pending ? "Считаем…" : "Пересчитать план")}<ArrowRight size={20} aria-hidden="true" /></button>
        {result.remaining > 0 && <Link href="/save" className={styles.ghost}>{t("Продать остаток в Save")}</Link>}
        <button type="button" className={styles.ghost} onClick={onMore}>{t("Исправить записи")}</button>
      </div>
    </section>
  );
}

export function CloseDay({ state, pending, onAnalyze, onSaved, onDetailed }: { state: AnalysisState; pending: boolean; onAnalyze: () => void; onSaved: () => void; onDetailed: () => void }) {
  const { t, dateLabel } = useI18n();
  const now = today();
  const [date, setDate] = useState(now), [location, setLocation] = useState(state.locations[0]?.id ?? 0);
  const [result, setResult] = useState<Saved | null>(null);
  const day = useApi<Day>(location ? `/analysis/day?location_id=${location}&date=${date}` : null);
  const shown = day.data?.date === date && day.data.location_id === location ? day.data : null;
  if (result) return <Done result={result} pending={pending} onAnalyze={onAnalyze} onMore={() => { setResult(null); day.reload(); }} />;
  return (
    <section className={styles.close} aria-label={t("Закрыть день")}>
      <div className={styles.when}>
        {[[now, "Сегодня"], [shiftDay(now, -1), "Вчера"]].map(([value, label]) => <button key={value} type="button" aria-pressed={date === value} onClick={() => setDate(value)}><b>{t(label)}</b>{dateLabel(value)}</button>)}
        <label><span className="sr-only">{t("Другой день")}</span><input type="date" className="field" max={now} value={date} onChange={(event) => { if (event.target.value && event.target.value <= now) setDate(event.target.value); }} /></label>
        {state.locations.length > 1 && <label><span className="sr-only">{t("Точка")}</span><select className="field" value={location} onChange={(event) => setLocation(Number(event.target.value))}>{state.locations.map((place) => <option key={place.id} value={place.id}>{place.name}</option>)}</select></label>}
        <button type="button" className={styles.detailed} onClick={onDetailed}>{t("Подробная запись")}</button>
      </div>
      {day.error ? <ErrorState error={day.error} retry={day.reload} /> : shown ? <DayForm key={`${date}:${location}`} day={shown} onSaved={(saved) => { setResult(saved); onSaved(); }} /> : <Loading />}
    </section>
  );
}
