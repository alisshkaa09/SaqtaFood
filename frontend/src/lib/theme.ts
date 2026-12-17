export type Theme = "light" | "dark";
export const THEME_STORAGE_KEY = "saqta.theme.v1";

/** Runs before the first paint, so a dark page never flashes white. The visitor's choice beats the system. */
export const themeScript = `(()=>{let t;try{t=localStorage.getItem("${THEME_STORAGE_KEY}")}catch{}if(t!=="light"&&t!=="dark")t=matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light";document.documentElement.dataset.theme=t})()`;

const EVENT = "saqta:theme-changed";
const systemTheme = (): Theme => typeof matchMedia === "function" && matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
function storedTheme(): Theme | null {
  try { const value = localStorage.getItem(THEME_STORAGE_KEY); return value === "light" || value === "dark" ? value : null; } catch { return null; }
}

export function currentTheme(): Theme {
  const applied = document.documentElement.dataset.theme;
  return applied === "dark" || applied === "light" ? applied : storedTheme() ?? systemTheme();
}

function apply(theme: Theme) {
  document.documentElement.dataset.theme = theme;
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", theme === "dark" ? "#0b1f18" : "#123C2F");
  window.dispatchEvent(new Event(EVENT));
}

export function subscribeTheme(callback: () => void) {
  const system = typeof matchMedia === "function" ? matchMedia("(prefers-color-scheme: dark)") : null;
  const onSystem = () => { if (!storedTheme()) apply(systemTheme()); };
  const onStorage = (event: StorageEvent) => { if (event.key === THEME_STORAGE_KEY || event.key === null) apply(storedTheme() ?? systemTheme()); };
  window.addEventListener(EVENT, callback); window.addEventListener("storage", onStorage); system?.addEventListener("change", onSystem);
  return () => { window.removeEventListener(EVENT, callback); window.removeEventListener("storage", onStorage); system?.removeEventListener("change", onSystem); };
}

/** The new theme opens as a circle from the button that was pressed; browsers without view transitions just switch. */
export function switchTheme(theme: Theme, origin?: { x: number; y: number }) {
  try { localStorage.setItem(THEME_STORAGE_KEY, theme); } catch { /* The theme still applies to this tab. */ }
  const root = document.documentElement;
  const still = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (!origin || still || typeof document.startViewTransition !== "function") { apply(theme); return; }
  const radius = Math.hypot(Math.max(origin.x, innerWidth - origin.x), Math.max(origin.y, innerHeight - origin.y));
  root.style.setProperty("--reveal-x", `${origin.x}px`); root.style.setProperty("--reveal-y", `${origin.y}px`); root.style.setProperty("--reveal-r", `${radius}px`);
  root.dataset.themeSwitching = "";
  document.startViewTransition(() => apply(theme)).finished.finally(() => { delete root.dataset.themeSwitching; });
}
