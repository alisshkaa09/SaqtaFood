"use client";

import { Check } from "lucide-react";
import type { CSSProperties, ReactNode } from "react";
import { useI18n } from "./language-provider";
import styles from "./home-steps.module.css";
import { useSeen } from "./use-seen";

// Illustrative rows and errors, labelled as an example next to the chart.
const sales = [["12.12", "Круассан", 27], ["12.12", "Багет", 41], ["13.12", "Круассан", 31], ["13.12", "Багет", 46], ["14.12", "Круассан", 25]] as const;
const methods = [["Как вчера", 22], ["Среднее за 7 дней", 18], ["Тот же день недели", 14], ["Среднее по дням недели", 13], ["Регрессия", 10]] as const;

function Step({ tone, title, text, children }: { tone: string; title: string; text: string; children: ReactNode }) {
  const { t } = useI18n();
  const [ref, seen] = useSeen<HTMLLIElement>();
  return <li ref={ref} className={styles[tone]} data-seen={seen}><div className={styles.visual} aria-hidden="true">{children}</div><h3>{t(title)}</h3><p>{t(text)}</p></li>;
}

export function HomeSteps() {
  const { t, number } = useI18n();
  return (
    <section className={styles.how} aria-labelledby="how-title">
      <h2 id="how-title">{t("Как это работает")}</h2>
      <ol className={styles.steps}>
        <Step tone="sales" title="Загрузите продажи" text="Excel или CSV из кассы. Нет истории — ответьте на короткую анкету, и план будет предварительным.">
          <div className={styles.sheet}>
            <div className={styles.sheetHead}><span>{t("Дата")}</span><span>{t("Товар")}</span><span>{t("Продано")}</span></div>
            {sales.map(([date, name, sold], index) => <div key={index} className={styles.sheetRow} style={{ "--i": index } as CSSProperties}><span>{date}</span><span>{t(name)}</span><b>{sold}</b></div>)}
          </div>
        </Step>
        <Step tone="race" title="Получите план на завтра" text="Сколько печь каждого изделия, с запасом, который задаёте вы. Чем больше дней в истории, тем точнее.">
          <div className={styles.chart}>
            <div className={styles.chartHead}><span>{t("Ошибка каждого метода")}</span><span>{t("Пример")}</span></div>
            {methods.map(([name, error], index) => <div key={name} className={styles.method} data-best={index === methods.length - 1} style={{ "--i": index, "--w": error / 22 } as CSSProperties}>
              <span>{t(name)}</span><i /><b>{number(error)}%</b>
            </div>)}
            <div className={styles.winner}><Check size={16} />{t("ИИ выбрал самый точный")}</div>
          </div>
        </Step>
        <Step tone="sell" title="Продайте остаток" text="То, что всё-таки осталось, опубликуйте в SaqtaFood Save со скидкой. Публикация бесплатна.">
          <div className={styles.order}>
            <div className={styles.tag}>−50%</div>
            <strong>{t("Круассаны, 4 шт.").replace(/ (\S+)$/, "\u00a0$1")}</strong>
            <span>{t("Код получения")}</span>
            <div className={styles.code}>{["4", "8", "2", "1"].map((digit, index) => <b key={index} style={{ "--i": index } as CSSProperties}>{digit}</b>)}</div>
            <div className={styles.stamp}><Check size={18} strokeWidth={3} />{t("Забрали")}</div>
          </div>
        </Step>
      </ol>
    </section>
  );
}
