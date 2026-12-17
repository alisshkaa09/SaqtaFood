import type { PastryKind } from "./pastry";

/*
 * Illustrative numbers for the landing page, labelled as an example on screen.
 * Friday is the base day; the other days scale it the way a bakery week usually moves.
 */
export const DAYS = ["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"] as const;
const WEEK = [0.84, 0.86, 0.92, 0.96, 1, 1.22, 1.1];

export const PRODUCTS: { kind: PastryKind; name: string; usual: number; friday: number }[] = [
  { kind: "baguette", name: "Багет", usual: 44, friday: 38 },
  { kind: "croissant", name: "Круассан", usual: 32, friday: 24 },
  { kind: "samsa", name: "Самса с мясом", usual: 48, friday: 52 },
  { kind: "rye", name: "Бородинский", usual: 14, friday: 14 },
  { kind: "cinnabon", name: "Синнабон", usual: 20, friday: 16 },
];

export function examplePlan(day: number) {
  const rows = PRODUCTS.map(product => {
    const bake = Math.round(product.friday * WEEK[day]);
    const left = Math.max(1, Math.round(bake * 0.05));
    const sold = bake - left;
    return { ...product, bake, left, sold, usualLeft: Math.max(0, product.usual - sold), usualShort: Math.max(0, sold - product.usual) };
  });
  return { rows, left: rows.reduce((sum, row) => sum + row.left, 0), usualLeft: rows.reduce((sum, row) => sum + row.usualLeft, 0), usualShort: rows.reduce((sum, row) => sum + row.usualShort, 0) };
}
