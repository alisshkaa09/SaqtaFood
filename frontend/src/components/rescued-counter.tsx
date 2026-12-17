"use client";

import Image from "next/image";
import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import type { CSSProperties } from "react";
import { useApi } from "@/lib/api";
import { useI18n } from "./language-provider";
import styles from "./rescued-counter.module.css";
import { useSeen } from "./use-seen";

export type Rescued = { items: number; orders: number; weight_kg: number | null; since: string | null };

/** A number on rolling drums. Screen readers get the plain value once. */
export function RollingNumber({ value, play = true }: { value: number; play?: boolean }) {
  const { number } = useI18n();
  const text = number(value);
  const digits = [...text];
  return (
    <span className={styles.number}>
      <span className="sr-only">{text}</span>
      <span aria-hidden="true" className={styles.drums}>
        {digits.map((digit, index) => /\d/.test(digit)
          ? <span key={digits.length - index} className={styles.drum}><span style={{ "--digit": play ? Number(digit) : 0, "--order": index } as CSSProperties}>{Array.from({ length: 10 }, (_, n) => <i key={n}>{n}</i>)}</span></span>
          : <span key={digits.length - index} className={styles.gap}>{digit}</span>)}
      </span>
    </span>
  );
}

const floating = [["croissant", 0], ["cinnabon", 1], ["baguette", 2], ["samsa", 3], ["loaf", 4], ["baursak", 5]] as const;

/** Food people really picked up through Save. The server excludes demo and test orders, so a new project honestly shows zero. */
export function RescuedCounter() {
  const { t, number } = useI18n();
  const { data } = useApi<Rescued>("/market/rescued");
  const [ref, seen] = useSeen<HTMLElement>(0.3);
  const items = data?.items ?? 0;
  return (
    <section ref={ref} className={styles.counter} data-ground="dark" aria-labelledby="rescued-title">
      <div className={styles.field} aria-hidden="true">
        {floating.map(([kind, index]) => <span key={kind} className={styles.piece} data-n={index}><Image src={`/images/pastry/${kind}.webp`} alt="" width={320} height={320} /></span>)}
      </div>
      <div className={styles.content}>
        <h2 id="rescued-title">{t("Спасённая еда")}</h2>
        <RollingNumber value={items} play={seen !== "wait"} />
        <p className={styles.lead}>
          {items > 0 ? t("штук выпечки забрали через Save, и они не остались на полке") : t("Первый заказ, который заберут через Save, откроет счёт.")}
        </p>
        {items > 0 && data && <p className={styles.details}>{t(`Заказов: ${number(data.orders)}`)}{data.weight_kg !== null && <> · {t(`${number(data.weight_kg, 1)} кг`)}</>}</p>}
        <p className={styles.note}>{t("Считаем только выданные заказы. Демо и тесты сюда не попадают.")}</p>
        <Link href="/save" className={styles.link}>{t("Открыть SaqtaFood Save")}<ArrowUpRight size={18} aria-hidden="true" /></Link>
      </div>
    </section>
  );
}
