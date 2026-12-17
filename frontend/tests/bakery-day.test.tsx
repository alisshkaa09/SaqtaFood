import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider, LANGUAGE_STORAGE_KEY } from "../src/components/language-provider";
import { today } from "../src/components/ui";
import { CloseDay, dayLine } from "../src/features/analysis/close-day";
import { holidayOn, shiftDay } from "../src/features/analysis/day-tools";
import { Results } from "../src/features/analysis/results";
import type { AnalysisReport, AnalysisState } from "../src/features/analysis/types";
import { useDecisions } from "../src/features/analysis/use-decisions";
import { verdict, Week, type WeekReport } from "../src/features/analysis/week";
import { OfferDocument } from "../src/features/billing/offer";
import { formatters } from "../src/lib/i18n/translate";

vi.mock("next/navigation", () => ({ usePathname: () => "/forecast" }));

type Call = { path: string; method: string; body: Record<string, unknown> };
function stub(answers: Record<string, unknown>) {
  const calls: Call[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const path = new URL(url).pathname.replace(/^\/api/, ""), method = init?.method ?? "GET";
    if (method !== "GET") calls.push({ path, method, body: JSON.parse(String(init!.body)) });
    const answer = answers[`${method} ${path}`];
    return answer === undefined ? new Response(JSON.stringify({ detail: "Ошибка сервера" }), { status: 500 }) : new Response(JSON.stringify(answer));
  }));
  return calls;
}
const state = { profile: null, latest: null, products: [{ id: 1, name: "Круассан", unit: "шт." }, { id: 2, name: "Самса", unit: "шт." }], locations: [{ id: 7, name: "Центр", address: "" }], imports: [] } as AnalysisState;
const dayItem = (id: number, name: string, planned: number | null) => ({ product_id: id, product_name: name, unit: "шт.", price_kzt: 500, demand: planned, planned, recorded: null, editable: true });
const day = () => ({ date: today(), location_id: 7, items: [dayItem(1, "Круассан", 50), dayItem(2, "Самса", null)] });
const saved = { date: today(), sold: 48, remaining: 2, remaining_value_kzt: 1000, error_percent: 4, sold_out: [], knowledge: { days: 12, next_step: 28, streak: 3 } };

beforeEach(() => { localStorage.clear(); sessionStorage.clear(); });
afterEach(() => vi.unstubAllGlobals());

describe("closing the day", () => {
  it("works out the third number from the two that were counted", () => {
    expect(dayLine("leftovers", { first: 50, left: 2 })).toEqual({ produced: 50, remaining: 2, sold: 48 });
    expect(dayLine("till", { first: 48, left: 2 })).toEqual({ produced: 50, remaining: 2, sold: 48 });
    expect(dayLine("leftovers", { first: 50, left: null })).toBeNull();
  });

  it("starts from the plan, saves only counted rows and offers to recalculate", async () => {
    const calls = stub({ "GET /analysis/day": day(), "POST /analysis/day": saved });
    const user = userEvent.setup(), analyze = vi.fn(), onSaved = vi.fn();
    render(<LanguageProvider><CloseDay state={state} pending={false} onAnalyze={analyze} onSaved={onSaved} onDetailed={vi.fn()} /></LanguageProvider>);
    expect(await screen.findByRole("textbox", { name: "Испекли: Круассан" })).toHaveValue("50");
    expect(screen.getByText("Заполнено 0 из 2")).toBeInTheDocument();
    const left = screen.getByRole("group", { name: "Осталось: Круассан" });
    await user.click(within(left).getByRole("button", { name: "Больше" }));
    await user.click(within(left).getByRole("button", { name: "Больше" }));
    await user.click(screen.getAllByRole("button", { name: "Закрыть день" })[0]);
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0].body).toEqual({ date: today(), location_id: 7, items: [{ product_id: 1, produced: 50, remaining: 2, sold: 48 }] });
    expect(await screen.findByText("До следующей ступени: 16, ИИ сам выберет лучший метод.", { exact: false })).toBeInTheDocument();
    expect(onSaved).toHaveBeenCalledOnce();
    await user.click(screen.getByRole("button", { name: "Пересчитать план" }));
    expect(analyze).toHaveBeenCalledOnce();
  });

  it("does not save more left than baked and keeps half-filled rows when the page is left", async () => {
    stub({ "GET /analysis/day": day() });
    const user = userEvent.setup();
    const view = () => render(<LanguageProvider><CloseDay state={state} pending={false} onAnalyze={vi.fn()} onSaved={vi.fn()} onDetailed={vi.fn()} /></LanguageProvider>);
    const first = view();
    await user.type(await screen.findByRole("textbox", { name: "Осталось: Круассан" }), "60");
    expect(screen.getByRole("alert")).toHaveTextContent("Осталось больше, чем испекли");
    expect(screen.getAllByRole("button", { name: "Закрыть день" }).at(-1)).toBeDisabled();
    first.unmount();
    view();
    expect(await screen.findByRole("textbox", { name: "Осталось: Круассан" })).toHaveValue("60");
  });
});

const report = {
  run_id: 1, created_at: "2026-12-14T07:00:00Z", target_date: "2026-12-16", horizon_days: 1, task: "production", cached: false, data_source: "real",
  items: [{
    product_id: 1, product_name: "Круассан", location_id: 7, location_name: "Центр", unit: "шт.", status: "ready", model: "mean7", observations: 40, demand: 48, production: 50, inventory: 0,
    inventory_source: { warning: "", as_of_date: null }, metrics: null, comparison: [], daily: [{ date: "2026-12-16", demand: 48, production: 50, surplus: 2 }], actual_history: [],
    quality: { observed_days: 40, missing_days: 0, zero_days: 0, first_date: null, last_date: null }, explanation: { mode: "rules", facts: [] }, trend_units: null,
  }],
} as AnalysisReport;
function Plan() {
  const plans = useDecisions(true);
  return <Results report={report} decisions={plans.decisions} decide={plans.decide} problem={plans.error} />;
}

describe("the plan in people's hands", () => {
  it("sends one corrected number after quick taps, keeps the advice in sight and can return to it", async () => {
    const calls = stub({ "GET /analysis/plans": [], "PUT /analysis/plans": {} });
    const user = userEvent.setup();
    render(<LanguageProvider><Plan /></LanguageProvider>);
    const stepper = screen.getByRole("group", { name: "Печём: Круассан", hidden: true });
    const more = within(stepper).getByRole("button", { name: "Больше", hidden: true });
    await user.click(more); await user.click(more); await user.click(more);
    expect(within(stepper).getByRole("textbox", { hidden: true })).toHaveValue("53");
    expect(screen.getByText("ИИ советует 50. Решаете вы.")).toBeInTheDocument();
    await waitFor(() => expect(calls).toHaveLength(1), { timeout: 2000 });
    expect(calls[0]).toEqual({ path: "/analysis/plans", method: "PUT", body: { date: "2026-12-16", product_id: 1, location_id: 7, quantity: 53 } });
    expect(decodeURIComponent(screen.getByRole("link", { name: "Отправить в WhatsApp" }).getAttribute("href")!)).toContain("Круассан: 53 шт.");
    await user.click(screen.getByRole("button", { name: "Вернуть совет ИИ", hidden: true }));
    expect(within(stepper).getByRole("textbox", { hidden: true })).toHaveValue("50");
  });

  it("ticks a product in the kitchen and takes the tick back when the server refuses", async () => {
    const calls = stub({ "GET /analysis/plans": [] });
    const user = userEvent.setup();
    render(<LanguageProvider><Plan /></LanguageProvider>);
    await user.click(screen.getByRole("button", { name: "Экран пекаря" }));
    const product = within(screen.getByRole("dialog", { name: "Экран пекаря" })).getByRole("button", { name: /Круассан/ });
    await user.click(product);
    await waitFor(() => expect(calls[0]?.body).toMatchObject({ done: true }));
    await waitFor(() => expect(product).toHaveAttribute("aria-pressed", "false"));
    expect(within(screen.getByRole("dialog")).getByRole("alert")).toBeInTheDocument();
  });

  it("reminds about holidays and says that the forecast does not use them", () => {
    expect(holidayOn("2026-12-16")).toBe("День Независимости");
    expect([holidayOn("2027-03-15"), holidayOn("2027-08-30"), holidayOn("2026-12-17")]).toEqual(["День Конституции", null, null]);
    expect(shiftDay("2026-03-01", -1)).toBe("2026-02-28");
    render(<LanguageProvider><Results report={report} /></LanguageProvider>);
    expect(screen.getByText(/Прогноз не учитывает праздники/)).toBeInTheDocument();
  });
});

describe("the week", () => {
  const accuracy = { ai_percent: 10, yesterday_percent: 16, better_percent: 38, planned_points: 0, tested_points: 14 };
  it("says who was closer even when it was not the AI", () => {
    expect(verdict(accuracy)).toBe("ИИ ошибался меньше, чем план «как вчера», на 38%");
    expect(verdict({ ...accuracy, ai_percent: 20, better_percent: -25 })).toBe("На этой неделе план «как вчера» оказался точнее ИИ");
    expect(verdict({ ...accuracy, ai_percent: 16, better_percent: 0 })).toBe("ИИ и план «как вчера» ошиблись одинаково");
    expect(verdict({ ...accuracy, ai_percent: null, better_percent: null })).toBeNull();
  });

  it("names a check on history as a check and shows an unrecorded day as empty", async () => {
    const week: WeekReport = {
      bakery: "Нан", location: "Центр", knowledge: saved.knowledge, first_date: "2026-12-01", last_date: "2026-12-14", period: { start: "2026-12-08", end: "2026-12-14" }, closed_days: 1, sold: 48,
      days: [{ date: "2026-12-08", sold: 48, remaining: 2 }, { date: "2026-12-09", sold: 0, remaining: null }], products: [], accuracy,
      leftovers: { remaining: 2, value_kzt: 1000, share_percent: 4, previous_share_percent: null },
    };
    stub({ "GET /analysis/week": week });
    render(<LanguageProvider><Week state={state} onClose={vi.fn()} /></LanguageProvider>);
    expect(await screen.findByText(/Пока это проверка на вашей истории/)).toBeInTheDocument();
    expect(within(screen.getByRole("region", { name: "Продажи и остатки по дням" })).getByText("—")).toBeInTheDocument();
  });
});

describe("the public offer", () => {
  const plans = { plan: { title: "Business", per_location_kzt: 15000 }, seller: null };
  const russian = /предоставля|Заказчик|Исполнител|оплат[аыу]|законодательств/i;
  it.each([["kk", russian], ["en", /[а-яё]/i]])("has no Russian left in %s", async (language, forbidden) => {
    localStorage.setItem(LANGUAGE_STORAGE_KEY, language);
    stub({ "GET /billing/plans": plans });
    render(<LanguageProvider><OfferDocument /></LanguageProvider>);
    await screen.findByText(/15 000|15,000/);
    expect(screen.getByRole("article").textContent).not.toMatch(forbidden);
  });
});

it("writes Kazakh weekdays itself, because browsers show them in English", () => {
  expect(formatters("kk").weekday("2026-12-16")).toBe("ср");
  expect(formatters("kk").longDate("2026-12-16")).toBe("сәрсенбі, 16 желтоқсан");
});
