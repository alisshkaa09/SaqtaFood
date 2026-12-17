import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("next/navigation", () => ({ usePathname: () => "/" }));
import { BakeHero } from "../src/components/bake-tray/bake-hero";
import { layoutTray, pastryGeometry, type PastryKind } from "../src/components/bake-tray/pastry";
import { DAYS, PRODUCTS, examplePlan } from "../src/components/bake-tray/plan";
import { LanguageProvider } from "../src/components/language-provider";

beforeEach(() => localStorage.clear());

describe("tray layout", () => {
  it("has a separate place for every planned piece, inside the tray", () => {
    for (let day = 0; day < DAYS.length; day++) for (const row of examplePlan(day).rows) {
      const { scale, slots } = layoutTray(row.bake, row.kind, 6, 3.9);
      expect(slots).toHaveLength(row.bake);
      expect(scale).toBeGreaterThan(0.2);
      expect(new Set(slots.map(slot => `${slot.x.toFixed(2)}:${slot.z.toFixed(2)}`)).size).toBe(row.bake);
      for (const slot of slots) { expect(Math.abs(slot.x)).toBeLessThan(3); expect(Math.abs(slot.z)).toBeLessThan(1.95); }
    }
    expect(layoutTray(0, "croissant", 6, 3.9).slots).toEqual([]);
  });

  it("keeps the 3D capacity above the largest plan", () => {
    const largest = Math.max(...DAYS.flatMap((_, day) => examplePlan(day).rows.map(row => row.bake)));
    expect(largest).toBeLessThanOrEqual(90);
  });

  it.each(PRODUCTS.map(product => product.kind))("bakes a %s that faces outwards", (kind: PastryKind) => {
    const geometry = pastryGeometry(kind), p = geometry.getAttribute("position"), index = geometry.getIndex()!;
    let volume = 0;
    for (let i = 0; i < index.count; i += 3) {
      const [a, b, c] = [0, 1, 2].map(k => index.getX(i + k)).map(k => [p.getX(k), p.getY(k), p.getZ(k)]);
      volume += a[0] * (b[1] * c[2] - b[2] * c[1]) + a[1] * (b[2] * c[0] - b[0] * c[2]) + a[2] * (b[0] * c[1] - b[1] * c[0]);
    }
    expect(volume).toBeGreaterThan(0);
    expect(Array.from(p.array).every(Number.isFinite)).toBe(true);
  });
});

describe("first screen without WebGL", () => {
  it("still switches product, day and time of day", async () => {
    const { container } = render(<LanguageProvider><BakeHero /></LanguageProvider>);
    expect(await screen.findByText("На противне: Круассан, 24 шт.")).toBeInTheDocument();
    await waitFor(() => expect(container.querySelector('img[src*="tray-croissant"]')).not.toBeNull());
    fireEvent.click(screen.getByRole("button", { name: "Багет" }));
    fireEvent.click(screen.getByRole("radio", { name: "Сб" }));
    expect(screen.getByText("На противне: Багет, 46 шт.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Вечером" }));
    expect(container.querySelector("section")).toHaveAttribute("data-evening", "true");
    expect(screen.getByText(/^Продано 44\s*шт\. Остаток, 2\s*шт\., уже в Save/)).toBeInTheDocument();
    expect(container.querySelector('img[src*="tray-evening"]')).not.toBeNull();
    fireEvent.click(screen.getByRole("radio", { name: "Пн" }));
    expect(container.querySelector("section")).toHaveAttribute("data-evening", "false");
  });

  it("never claims a saving on days when the usual batch would run out", () => {
    render(<LanguageProvider><BakeHero /></LanguageProvider>);
    expect(screen.getByText("≈ 8 шт. вместо 23")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("radio", { name: "Сб" }));
    expect(screen.queryByText(/вместо/)).toBeNull();
    expect(screen.getByText("Если печь как обычно, не хватит")).toBeInTheDocument();
  });

  it("keeps the plan readable as a table", () => {
    render(<LanguageProvider><BakeHero /></LanguageProvider>);
    const rows = within(screen.getByRole("table")).getAllByRole("row");
    expect(rows).toHaveLength(6);
    expect(within(rows[2]).getByRole("button", { name: "Круассан" })).toHaveAttribute("aria-pressed", "true");
  });
});
