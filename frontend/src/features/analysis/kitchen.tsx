"use client";

import { Check, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useI18n } from "@/components/language-provider";
import { PastryImage } from "@/components/pastry-image";
import styles from "./day.module.css";
import type { PlanLine } from "./day-tools";

/** Keeps the kitchen tablet awake while the plan is open. Not every browser can, then nothing changes. */
function useAwake() {
  const [awake, setAwake] = useState(false);
  useEffect(() => {
    if (!("wakeLock" in navigator)) return;
    let lock: WakeLockSentinel | null = null, closed = false;
    const ask = () => {
      if (document.visibilityState !== "visible") return;
      navigator.wakeLock.request("screen").then((value) => { if (closed) void value.release(); else { lock = value; setAwake(true); } }).catch(() => {});
    };
    ask();
    document.addEventListener("visibilitychange", ask);
    return () => { closed = true; document.removeEventListener("visibilitychange", ask); void lock?.release().catch(() => {}); };
  }, []);
  return awake;
}

/** Full-screen plan for the kitchen: read from two metres away, one tap when a product is ready. */
export function Kitchen({ date, lines, error, onToggle, onClose }: { date: string; lines: PlanLine[]; error: string; onToggle: (line: PlanLine) => void; onClose: () => void }) {
  const { t, number, longDate } = useI18n();
  const ref = useRef<HTMLDialogElement>(null);
  const awake = useAwake();
  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) { if (dialog.showModal) dialog.showModal(); else dialog.setAttribute("open", ""); }
  }, []);
  const done = lines.filter((line) => line.done).length;
  const places = new Set(lines.map((line) => line.location_id)).size > 1;
  return (
    <dialog ref={ref} className={styles.kitchen} aria-label={t("Экран пекаря")} onClose={onClose}>
      <header>
        <div><h2>{longDate(date)}</h2><p aria-live="polite">{done === lines.length ? t("Всё испечено. Отличная работа!") : t(`Готово ${done} из ${lines.length}`)}</p></div>
        <button type="button" aria-label={t("Закрыть")} onClick={onClose}><X size={30} aria-hidden="true" /></button>
        <div className={styles.progress} aria-hidden="true"><i style={{ transform: `scaleX(${lines.length ? done / lines.length : 0})` }} /></div>
      </header>
      {error && <p role="alert" className={styles.kitchenError}>{error}</p>}
      <div className={styles.trays}>
        {lines.map((line) => (
          <button key={line.key} type="button" aria-pressed={line.done} className={styles.tray} onClick={() => onToggle(line)}>
            <span className={styles.picture}><PastryImage name={line.name} size={150} /></span>
            <span className={styles.trayName}>{line.name}{places && <small>{line.location}</small>}</span>
            <span className={styles.trayCount}>{number(Math.round(line.bake))}<small>{t(line.unit)}</small></span>
            <span className={styles.tick} aria-hidden="true"><Check size={34} strokeWidth={3} /></span>
          </button>
        ))}
      </div>
      <p className={styles.hint}>{t("Нажмите на продукт, когда он готов.")}{awake && <> {t("Экран не погаснет.")}</>}</p>
    </dialog>
  );
}
