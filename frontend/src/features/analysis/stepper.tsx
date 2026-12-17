"use client";

import { Minus, Plus } from "lucide-react";
import { useI18n } from "@/components/language-provider";
import styles from "./day.module.css";

const MAX = 1_000_000;

/** Big − and + for floury fingers; the number itself can be typed too. Empty means "not entered yet". */
export function Stepper({ label, value, onChange, disabled = false }: { label: string; value: number | null; onChange: (value: number | null) => void; disabled?: boolean }) {
  const { t } = useI18n();
  const set = (next: number) => onChange(Math.min(MAX, Math.max(0, next)));
  return (
    <div className={styles.stepper} role="group" aria-label={label} data-empty={value === null || undefined}>
      <button type="button" aria-label={t("Меньше")} disabled={disabled || value === 0} onClick={() => set((value ?? 1) - 1)}><Minus size={22} aria-hidden="true" /></button>
      <input
        inputMode="numeric" aria-label={label} disabled={disabled} placeholder="–" value={value ?? ""}
        onFocus={(event) => event.currentTarget.select()}
        onChange={(event) => { const digits = event.target.value.replace(/\D/g, ""); if (digits) set(Number(digits)); else onChange(null); }}
      />
      <button type="button" aria-label={t("Больше")} disabled={disabled} onClick={() => set((value ?? 0) + 1)}><Plus size={22} aria-hidden="true" /></button>
    </div>
  );
}
