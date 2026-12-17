import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("next/navigation", () => ({ usePathname: () => "/" }));
import { LanguageProvider } from "../src/components/language-provider";
import { RescuedCounter, type Rescued } from "../src/components/rescued-counter";
import { ThemeSwitcher } from "../src/components/theme-switcher";
import { pastryKindFor } from "../src/lib/pastry-kind";
import { THEME_STORAGE_KEY, themeScript } from "../src/lib/theme";

beforeEach(() => { localStorage.clear(); delete document.documentElement.dataset.theme; });
afterEach(() => { vi.unstubAllGlobals(); delete document.documentElement.dataset.theme; });
const system = (dark: boolean) => vi.stubGlobal("matchMedia", (query: string) => ({ matches: dark && query.includes("dark"), addEventListener() {}, removeEventListener() {} }));
const runScript = () => { new Function(themeScript)(); return document.documentElement.dataset.theme; };

describe("theme", () => {
  it("follows the system until the visitor chooses", () => {
    system(true);
    expect(runScript()).toBe("dark");
    localStorage.setItem(THEME_STORAGE_KEY, "light");
    expect(runScript()).toBe("light");
    localStorage.setItem(THEME_STORAGE_KEY, "broken");
    expect(runScript()).toBe("dark");
  });

  it("switches, remembers the choice and tells assistive technology", () => {
    system(false); runScript();
    render(<LanguageProvider><ThemeSwitcher /></LanguageProvider>);
    const toggle = screen.getByRole("switch", { name: "Тёмная тема" });
    expect(toggle).not.toBeChecked();
    fireEvent.click(toggle);
    expect(toggle).toBeChecked();
    expect(document.documentElement.dataset.theme).toBe("dark");
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe("dark");
    act(() => { localStorage.setItem(THEME_STORAGE_KEY, "light"); window.dispatchEvent(new StorageEvent("storage", { key: THEME_STORAGE_KEY })); });
    expect(toggle).not.toBeChecked();
  });
});

describe("rescued food counter", () => {
  const show = (body: Rescued) => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } })));
    render(<LanguageProvider><RescuedCounter /></LanguageProvider>);
  };
  it("says plainly that nothing has been picked up yet", async () => {
    show({ items: 0, orders: 0, weight_kg: null, since: null });
    expect(await screen.findByText("Первый заказ, который заберут через Save, откроет счёт.")).toBeInTheDocument();
    expect(screen.queryByText(/Заказов/)).toBeNull();
  });
  it("shows the server's number and hides an unknown weight", async () => {
    show({ items: 1284, orders: 86, weight_kg: null, since: "2026-12-01T00:00:00Z" });
    expect(await screen.findByText(/^1\s284$/)).toBeInTheDocument();
    expect(screen.getByText("Заказов: 86")).toBeInTheDocument();
    expect(screen.queryByText(/кг/)).toBeNull();
  });
});

it.each([["Самса с тыквой", "samsa"], ["Круассан классический", "croissant"], ["Бауырсақ", "baursak"], ["Хлеб Бородинский", "rye"], ["Хлеб на закваске", "loaf"], ["Cinnamon roll", "cinnabon"], ["Торт Наполеон", null]])("picks a picture for %s", (name, kind) => {
  expect(pastryKindFor(name)).toBe(kind);
});
