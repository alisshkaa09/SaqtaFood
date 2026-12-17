"use client";

import { Moon, Sun } from "lucide-react";
import { useSyncExternalStore, type MouseEvent } from "react";
import { currentTheme, subscribeTheme, switchTheme, type Theme } from "@/lib/theme";
import { useI18n } from "./language-provider";

export function ThemeSwitcher() {
  const { t } = useI18n();
  const theme = useSyncExternalStore(subscribeTheme, currentTheme, () => "light" as Theme);
  const dark = theme === "dark";
  function toggle(event: MouseEvent<HTMLButtonElement>) {
    const box = event.currentTarget.getBoundingClientRect();
    switchTheme(dark ? "light" : "dark", { x: box.left + box.width / 2, y: box.top + box.height / 2 });
  }
  return (
    <button type="button" className="theme-switcher" role="switch" aria-checked={dark} aria-label={t("Тёмная тема")} title={t("Тёмная тема")} onClick={toggle}>
      <Sun size={19} aria-hidden="true" /><Moon size={19} aria-hidden="true" />
    </button>
  );
}
