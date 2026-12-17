"use client";

import Image from "next/image";
import Link from "next/link";
import { ArrowUpRight, Check, Moon, Sun } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type PointerEvent } from "react";
import { useI18n } from "@/components/language-provider";
import { DAYS, examplePlan } from "./plan";
import type { TrayScene } from "./tray-scene";
import styles from "./bake-hero.module.css";

const facts = ["Без карты на старте", "Excel и CSV из кассы", "Қазақша, русский, English"];

export function BakeHero() {
  const { t, number } = useI18n();
  const [day, setDay] = useState(4);
  const [product, setProduct] = useState(1);
  const [evening, setEvening] = useState(false);
  const [view, setView] = useState<"loading" | "live" | "still">("loading");
  const canvas = useRef<HTMLCanvasElement>(null);
  const track = useRef<HTMLDivElement>(null);
  const tray = useRef<TrayScene | null>(null);
  const plan = useMemo(() => examplePlan(day), [day]);
  const row = plan.rows[product];
  const latest = useRef({ kind: row.kind, bake: row.bake, left: row.left, evening });
  useEffect(() => { latest.current = { kind: row.kind, bake: row.bake, left: row.left, evening }; });

  useEffect(() => {
    const element = canvas.current;
    if (!element) return;
    let cancelled = false, cleanup = () => {};
    const connection = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
    const start = async () => {
      if (typeof WebGL2RenderingContext === "undefined" || connection?.saveData) { setView("still"); return; }
      try {
        const { TrayScene } = await import("./tray-scene");
        if (cancelled) return;
        const scene = new TrayScene(element, {
          reduced: matchMedia("(prefers-reduced-motion: reduce)").matches,
          light: matchMedia("(max-width: 900px)").matches,
        });
        await new Promise(resolve => setTimeout(resolve));
        await scene.prepare(latest.current.kind);
        if (cancelled) { scene.dispose(); return; }
        tray.current = scene;
        const size = new ResizeObserver(([entry]) => scene.resize(entry.contentRect.width, entry.contentRect.height));
        const seen = new IntersectionObserver(([entry]) => scene.setVisible(entry.isIntersecting));
        size.observe(element); seen.observe(element);
        scene.resize(element.clientWidth, element.clientHeight);
        scene.show(latest.current.kind, latest.current.bake);
        element.addEventListener("webglcontextlost", event => { event.preventDefault(); setView("still"); });
        cleanup = () => { size.disconnect(); seen.disconnect(); scene.dispose(); tray.current = null; };
        setView("live");
      } catch { if (!cancelled) setView("still"); }
    };
    // The headline and buttons come first: the tray starts once the browser has a free moment.
    const idle = typeof requestIdleCallback === "function" ? requestIdleCallback(() => void start(), { timeout: 1500 }) : window.setTimeout(() => void start(), 200);
    return () => { cancelled = true; if (typeof cancelIdleCallback === "function") cancelIdleCallback(idle); else clearTimeout(idle); cleanup(); };
  }, []);

  useEffect(() => { window.dispatchEvent(new Event("saqta:ground")); }, [evening]);

  function choose(nextDay: number, nextProduct: number) {
    setDay(nextDay); setProduct(nextProduct); setEvening(false);
    const next = examplePlan(nextDay).rows[nextProduct];
    tray.current?.morning(); tray.current?.show(next.kind, next.bake);
  }
  function turn(next: boolean) {
    if (next === evening) return;
    setEvening(next);
    if (next) tray.current?.evening(row.left);
    else { tray.current?.morning(); tray.current?.show(row.kind, row.bake); }
  }
  // Scrolling tells the same story as the buttons: the day ends halfway through the first screen.
  const turnRef = useRef(turn);
  useEffect(() => { turnRef.current = turn; });
  useEffect(() => {
    const element = track.current;
    if (!element || typeof matchMedia !== "function" || !matchMedia("(min-width: 961px) and (prefers-reduced-motion: no-preference)").matches) return;
    let frame = 0, late = false;
    const read = () => {
      frame = 0;
      const box = element.getBoundingClientRect(), range = box.height - innerHeight;
      if (range <= 0) return;
      const progress = Math.max(0, Math.min(1, -box.top / range));
      tray.current?.setScroll(progress);
      if (!late && progress > 0.4) { late = true; turnRef.current(true); }
      else if (late && progress < 0.22) { late = false; turnRef.current(false); }
    };
    const onScroll = () => { frame ||= requestAnimationFrame(read); };
    addEventListener("scroll", onScroll, { passive: true });
    return () => { removeEventListener("scroll", onScroll); cancelAnimationFrame(frame); };
  }, []);
  function point(event: PointerEvent<HTMLElement>) {
    if (event.pointerType === "touch" || !canvas.current) return;
    const box = canvas.current.getBoundingClientRect();
    const x = ((event.clientX - box.left) / box.width) * 2 - 1, y = -(((event.clientY - box.top) / box.height) * 2 - 1);
    const over = tray.current?.setPointer(Math.max(-1.4, Math.min(1.4, x)), Math.max(-1.2, Math.min(1.2, y)), event.target === canvas.current);
    canvas.current.style.cursor = over ? "pointer" : "";
  }

  return (
    <div ref={track} className={styles.track}>
    <section className={styles.hero} data-evening={evening} data-ground={evening ? "dark" : undefined} data-view={view} aria-labelledby="home-title" onPointerMove={point}>
      <div className={styles.inner}>
        <div className={styles.copy}>
          <h1 id="home-title">{t("Пеките столько, сколько купят.")}</h1>
          <p className={styles.lead}>{t("SaqtaFood смотрит на ваши продажи и каждый вечер подсказывает, сколько печь завтра. А то, что всё-таки осталось, покупатели рядом забирают со скидкой.")}</p>
          <div className={styles.actions}>
            <Link href="/forecast" className={styles.primary}>{t("Попробовать 14 дней бесплатно")}<ArrowUpRight size={18} aria-hidden="true" /></Link>
            <Link href="/save" className={styles.secondary}>{t("Купить выпечку со скидкой")}</Link>
          </div>
          <ul className={styles.facts}>{facts.map(fact => <li key={fact}><Check size={16} aria-hidden="true" />{t(fact)}</li>)}</ul>
        </div>

        <div className={styles.stage}>
          {view === "still" && <Image className={styles.still} src={evening ? "/images/tray-evening.webp" : `/images/tray-${row.kind}.webp`} alt="" fill sizes="(max-width: 960px) 100vw, 66vw" />}
          <canvas ref={canvas} className={styles.canvas} aria-hidden="true" onClick={() => tray.current?.poke()} />
        </div>

        <article className={styles.ticket} aria-label={t("Пример плана выпечки на завтра")}>
          <header>
            <h2>{t("План выпечки на завтра")}</h2>
            <p>{t("Пример расчёта")}</p>
          </header>
          <table>
            <thead><tr><th scope="col">{t("Изделие")}</th><th scope="col">{t("Обычно")}</th><th scope="col">{t("Испечь")}</th></tr></thead>
            <tbody style={{ "--pick": product } as React.CSSProperties}>
              {plan.rows.map((item, index) => {
                const delta = item.bake - item.usual;
                return (
                  <tr key={item.name} data-picked={index === product}>
                    <th scope="row"><button type="button" aria-pressed={index === product} onClick={() => choose(day, index)}>{t(item.name)}</button></th>
                    <td>{number(item.usual)}</td>
                    <td><strong key={item.bake}>{number(item.bake)}</strong><span className={delta <= 0 ? styles.less : styles.more}>{delta === 0 ? "" : `${delta > 0 ? "+" : "−"}${number(Math.abs(delta))}`}</span></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {/* On busy days the plan's benefit is the other way round: the usual batch would run out. */}
          {plan.usualLeft > plan.left
            ? <footer><span>{t("Остаток к закрытию")}</span><strong>{t(`≈ ${number(plan.left)} шт. вместо ${number(plan.usualLeft)}`)}</strong></footer>
            : <footer><span>{t("Если печь как обычно, не хватит")}</span><strong>{t(`${number(plan.usualShort)} шт.`)}</strong></footer>}
        </article>

        <div className={styles.controls}>
          <div className={styles.days} role="radiogroup" aria-label={t("День недели")} style={{ "--day": day } as React.CSSProperties}>
            {DAYS.map((label, index) => <button key={label} type="button" role="radio" aria-checked={index === day} onClick={() => choose(index, product)}>{t(label)}</button>)}
          </div>
          <div className={styles.time} role="group" aria-label={t("Время дня")}>
            <button type="button" aria-pressed={!evening} onClick={() => turn(false)}><Sun size={18} aria-hidden="true" />{t("Утром")}</button>
            <button type="button" aria-pressed={evening} onClick={() => turn(true)}><Moon size={18} aria-hidden="true" />{t("Вечером")}</button>
          </div>
          <p className={styles.status} aria-live="polite">
            {evening
              ? t(`Продано ${number(row.sold)}\u00a0шт. Остаток, ${number(row.left)}\u00a0шт., уже в Save со скидкой.`)
              : t(`На противне: ${t(row.name)}, ${number(row.bake)} шт.`)}
          </p>
        </div>
      </div>
    </section>
    </div>
  );
}
