export type PastryKind = "baguette" | "croissant" | "samsa" | "rye" | "cinnabon" | "loaf" | "baursak";

/** Picks the closest model for a product the bakery named itself; null when nothing fits. */
export function pastryKindFor(name: string): PastryKind | null {
  const text = name.toLocaleLowerCase();
  const rules: [PastryKind, RegExp][] = [
    ["baursak", /баурсак|бауырсақ|baursak|пончик|donut/], ["samsa", /самса|samsa|сочник|слойк|пирожок|бәліш|pie/],
    ["croissant", /круассан|croissant|рогалик/], ["cinnabon", /синнабон|cinnabon|cinnamon|даршын|улитк|булочк|булка|bun|roll|тоқаш/],
    ["baguette", /багет|baguette|батон/], ["rye", /бородин|ржан|rye|кирпич|тостов/], ["loaf", /хлеб|нан|bread|loaf|закваск|лепёшк|лепешк/],
  ];
  return rules.find(([, pattern]) => pattern.test(text))?.[0] ?? null;
}
