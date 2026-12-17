import type { AnalysisItem, AnalysisReport } from "./types";

export type Decision = { date: string; product_id: number; location_id: number; quantity: number | null; done: boolean };
export type PlanLine = {
  key: string; product_id: number; location_id: number; name: string; location: string; unit: string;
  demand: number; advised: number; bake: number; changed: boolean; done: boolean;
};

export const decisionKey = (row: { product_id: number; location_id: number; date: string }) => `${row.product_id}:${row.location_id}:${row.date}`;

/** What is really going to be baked on a day: the forecast's advice unless a person has changed it. */
export function planLine(item: AnalysisItem, date: string, decisions: Map<string, Decision>): PlanLine | null {
  const day = item.daily.find((point) => point.date === date);
  if (!day) return null;
  const decision = decisions.get(decisionKey({ product_id: item.product_id, location_id: item.location_id, date }));
  const advised = day.production ?? day.demand;
  const bake = decision?.quantity ?? advised;
  return {
    key: `${item.product_id}:${item.location_id}`, product_id: item.product_id, location_id: item.location_id,
    name: item.product_name, location: item.location_name, unit: item.unit,
    demand: day.demand, advised, bake, changed: bake !== advised, done: decision?.done ?? false,
  };
}

export function planLines(report: AnalysisReport, date: string, decisions: Map<string, Decision>) {
  return report.items.map((item) => planLine(item, date, decisions)).filter((line): line is PlanLine => line !== null);
}

/** Fixed public holidays of Kazakhstan. Constitution Day moved from 30 August to 15 March by the law of 11 June 2026.
 *  Kurban Ait moves every year and is not listed here. */
const HOLIDAYS: Record<string, string> = {
  "01-01": "Новый год", "01-02": "Новый год", "01-07": "Рождество", "03-08": "Международный женский день", "03-15": "День Конституции",
  "03-21": "Наурыз", "03-22": "Наурыз", "03-23": "Наурыз", "05-01": "Праздник единства", "05-07": "День защитника Отечества",
  "05-09": "День Победы", "07-06": "День столицы", "10-25": "День Республики", "12-16": "День Независимости",
};

/** Only a reminder for the person. The forecast does not use holidays, and the page says so. */
export function holidayOn(date: string): string | null {
  return HOLIDAYS[date.slice(5)] ?? null;
}

export function shiftDay(date: string, days: number) {
  const value = new Date(`${date}T12:00:00Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}
