"use client";

import { useI18n } from "@/components/language-provider";
import { ProductIntro } from "@/components/product-intro";
import { Badge, Field, Loading, Modal, Notice } from "@/components/ui";
import { useAccount } from "@/features/account/account";
import { useForecastAccess } from "@/features/forecast/access-panel";
import { PRICING } from "@/features/forecast/pricing.config";
import type { Location } from "@/types/api";
import { api, errorMessage, post, useApi } from "@/lib/api";
import { type BillingPlans, type CheckoutResult, type Invoice, type WidgetLaunch, kztDate, methodLabel, payByCard, planName, pointsWord, statusLabel } from "@/lib/billing";
import { Check, CreditCard, FileText, LoaderCircle, Minus, Plus, RefreshCw, ShieldCheck } from "lucide-react";
import styles from "./billing.module.css";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { type FormEvent, useEffect, useRef, useState } from "react";

type Months = 1 | 3 | 12;

function CurrentPlan({ onChanged }: { onChanged: () => void }) {
  const { t, number } = useI18n();
  const access = useForecastAccess();
  const [pending, setPending] = useState(false), [error, setError] = useState("");
  const sub = access?.subscription;
  if (!access?.signedIn || !sub) return null;
  const until = kztDate(sub.expires_at);
  const places = sub.limits.locations ?? 1;
  const title = !sub.active ? "Нет активного тарифа" : sub.is_trial ? `Пробный период до ${until}` : `${planName(sub.plan)}, ${places} ${pointsWord(places)}, оплачен до ${until}`;
  async function stopRenewal() {
    setPending(true); setError("");
    try { await post("/billing/auto-renew", { enabled: false }); access?.reload(); onChanged(); }
    catch (reason) { setError(errorMessage(reason)); } finally { setPending(false); }
  }
  return <section className={styles.status} data-tone={sub.active && !sub.is_trial ? "ok" : undefined} aria-label={t("Ваш тариф")}>
    <div><b>{t(title)}</b>
      <p>{t(sub.active ? sub.is_trial ? `Все функции открыты, до ${places} ${pointsWord(places)}. Оплатите тариф до конца пробного периода, чтобы прогнозы и импорт не остановились.` : "Оплата с тем же числом точек продлевает срок с даты окончания. Если число точек меняется, новый период начинается сегодня." : "Прогноз, импорт и проверка на истории откроются сразу после оплаты.")}</p></div>
    {sub.active && sub.limits.forecast_runs_per_month !== null && <dl><div><dt>{t("Расчётов в этом месяце")}</dt><dd>{number(sub.usage.forecast_runs)} / {number(sub.limits.forecast_runs_per_month)}</dd></div></dl>}
    {sub.auto_renew && <div className={styles.renew}><RefreshCw size={18} aria-hidden="true" />{t("Автопродление включено: карта списывается раз в месяц.")}<button className="btn-secondary" disabled={pending} onClick={() => { void stopRenewal(); }}>{t(pending ? "Отключаем…" : "Отключить автопродление")}</button></div>}
    {error && <Notice kind="error">{t(error)}</Notice>}
  </section>;
}

function InvoiceList({ rows, reload }: { rows: Invoice[]; reload: () => void }) {
  const { t, money } = useI18n();
  const [error, setError] = useState("");
  if (!rows.length) return null;
  async function cancel(number: string) {
    setError("");
    try { await post(`/billing/invoices/${number}/cancel`, {}); reload(); } catch (reason) { setError(errorMessage(reason)); }
  }
  return <section className={styles.section}>
    <header><h2>{t("Счета и платежи")}</h2><p>{t("Последние 50 документов организации")}</p></header>
    <div><table><thead><tr><th>{t("Номер")}</th><th>{t("Дата")}</th><th>{t("Тариф")}</th><th>{t("Сумма")}</th><th>{t("Способ")}</th><th>{t("Статус")}</th><th /></tr></thead>
      <tbody>{rows.map(row => <tr key={row.number}><td className="font-medium text-strong">{row.number}</td><td>{t(kztDate(row.created_at))}</td><td>{t(`${planName(row.plan)}, ${row.locations ?? 1} ${pointsWord(row.locations ?? 1)}, ${row.months} мес.`)}</td><td>{t(money(row.amount_kzt))}</td><td>{t(methodLabel[row.method])}</td>
        <td><Badge tone={row.status === "paid" ? "green" : row.status === "pending" ? "amber" : "gray"}>{t(statusLabel[row.status])}</Badge>{row.status === "paid" && row.period_end && <span className="mt-1 block text-muted">{t("до ")}{t(kztDate(row.period_end))}</span>}{row.failure_reason && row.status === "pending" && <span className="mt-1 block text-red-700">{t(row.failure_reason)}</span>}</td>
        <td className="whitespace-nowrap text-right">{row.method === "transfer" && <Link className="font-semibold text-accent underline" href={`/billing/invoice/${row.number}`}>{t("Открыть счёт")}</Link>}{row.status === "pending" && <button className="ml-3 text-warn underline" onClick={() => { void cancel(row.number); }}>{t("Отменить")}</button>}</td></tr>)}</tbody></table></div>
    {error && <Notice kind="error">{t(error)}</Notice>}
  </section>;
}

export default function BillingPanel() {
  const { t, money } = useI18n();
  const router = useRouter();
  const access = useForecastAccess();
  const { account } = useAccount();
  const plans = useApi<BillingPlans>("/billing/plans");
  const invoices = useApi<{ invoices: Invoice[] }>(access?.signedIn ? "/billing/invoices" : null);
  const locations = useApi<Location[]>(access?.signedIn ? "/locations" : null);
  const [months, setMonths] = useState<Months>(1), [picked, setPicked] = useState<number | null>(null);
  const [method, setMethod] = useState<"card" | "transfer" | null>(null), [autoRenew, setAutoRenew] = useState(true);
  const [pending, setPending] = useState(false), [error, setError] = useState(""), [message, setMessage] = useState("");
  const [waiting, setWaiting] = useState<string | null>(null), [simulated, setSimulated] = useState<{ invoice: Invoice; widget: WidgetLaunch } | null>(null);

  const methods = plans.data?.methods;
  const chosen = method ?? (methods?.card ? "card" : methods?.transfer ? "transfer" : null);
  const plan = plans.data?.plan;
  const minPlaces = Math.max(1, locations.data?.length ?? 1);
  const maxPlaces = plan?.max_locations ?? 50;
  const places = Math.min(maxPlaces, Math.max(minPlaces, picked ?? Math.max(minPlaces, access?.subscription?.is_trial ? 1 : access?.subscription?.limits.locations ?? 1)));
  const perLocation = plan?.per_location_kzt ?? PRICING.perLocationKzt;
  const multiplier = plan?.periods.find(item => item.months === months)?.multiplier ?? months;
  const amount = perLocation * places * multiplier;

  const refresh = useRef(() => {});
  useEffect(() => { refresh.current = () => { access?.reload(); invoices.reload(); }; });

  // After the card form closes, the bank confirms through the server; poll until the invoice is paid.
  useEffect(() => {
    if (!waiting) return;
    let tries = 0;
    const timer = window.setInterval(async () => {
      tries += 1;
      try {
        const row = await api<Invoice>(`/billing/invoices/${waiting}`);
        if (row.status === "paid") { setWaiting(null); setMessage(`Оплата получена. Тариф ${planName(row.plan)} на ${row.locations} ${pointsWord(row.locations)} активен до ${kztDate(row.period_end)}.`); refresh.current(); }
      } catch { /* keep polling; a network blip must not lose a successful payment */ }
      if (tries >= 40) { setWaiting(null); setMessage("Платёж отправлен в банк. Подтверждение может занять несколько минут: статус обновится в списке счетов."); refresh.current(); }
    }, 3000);
    return () => window.clearInterval(timer);
  }, [waiting]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!chosen) return;
    const data = new FormData(event.currentTarget);
    setPending(true); setError(""); setMessage("");
    try {
      const result = await post<CheckoutResult>("/billing/checkout", {
        months, locations: places, method: chosen, auto_renew: chosen === "card" && months === 1 && autoRenew,
        payer_name: String(data.get("payer_name") || "").trim(), payer_bin: String(data.get("payer_bin") || "").trim(),
        payer_email: String(data.get("payer_email") || "").trim(),
      });
      invoices.reload();
      if (result.invoice.method === "transfer") { router.push(`/billing/invoice/${result.invoice.number}`); return; }
      if (!result.widget) throw new Error("Платёжная форма недоступна.");
      if (result.widget.simulator) { setSimulated({ invoice: result.invoice, widget: result.widget }); return; }
      const outcome = await payByCard(result.widget.intent);
      if (outcome.type === "payment" || outcome.status === "success") { setMessage("Банк принял платёж. Ждём подтверждения…"); setWaiting(result.invoice.number); }
      else if (outcome.type === "cancel") setMessage("Оплата не завершена: форма закрыта. Счёт сохранён, его можно оплатить позже.");
      else setError(outcome.message || "Банк отклонил платёж. Проверьте данные карты или выберите оплату по счёту.");
    } catch (reason) { setError(errorMessage(reason)); }
    finally { setPending(false); }
  }

  async function simulate() {
    if (!simulated) return;
    setPending(true);
    try { const row = await post<Invoice>(`/billing/simulate/${simulated.invoice.number}`, {}); setSimulated(null); setMessage(`Тестовая оплата проведена. Тариф ${planName(row.plan)} на ${row.locations} ${pointsWord(row.locations)} активен до ${kztDate(row.period_end)}.`); access?.reload(); invoices.reload(); }
    catch (reason) { setError(errorMessage(reason)); } finally { setPending(false); }
  }

  if (plans.loading && !plans.data) return <Loading label={t("Загружаем тарифы…")} />;
  if (!plans.data) return <Notice kind="error">{t(plans.error || "Не удалось загрузить тарифы.")} <button className="underline" onClick={plans.reload}>{t("Повторить")}</button></Notice>;
  const canPay = Boolean(access?.signedIn && chosen);

  return <div className={styles.page}>
    <ProductIntro title={t("Тариф и оплата")} description={t(`Один тариф для бизнеса: ${money(perLocation)} в месяц за каждую точку. Новые пекарни получают ${plans.data.trial_days} дней бесплатно. Покупатели пользуются SaqtaFood Save бесплатно.`)} />
    <CurrentPlan onChanged={invoices.reload} />
    {message && <Notice kind="success">{t(message)}</Notice>}
    {waiting && <div className="flex items-center gap-2 text-sm text-muted"><LoaderCircle size={15} className="animate-spin" />{t("Проверяем подтверждение оплаты…")}</div>}

    <form noValidate onSubmit={event => { void submit(event); }} className={styles.form}>
      <section className={styles.plan} aria-labelledby="plan-title">
        <div><h2 id="plan-title">{t(plan?.title ?? "SaqtaFood Business")}</h2><p className={styles.price}><strong>{t(money(perLocation))}</strong>{t("в месяц за точку")}</p></div>
        <ul>{[...PRICING.features, `До ${PRICING.perLocation.products} продуктов и ${PRICING.perLocation.forecastRuns} запусков анализа в месяц на точку`].map(item => <li key={item}><Check size={20} aria-hidden="true" />{t(item)}</li>)}</ul>
        <div className={styles.places}>
          <div><p id="places-label">{t("Сколько точек подключить")}</p><p>{t(locations.data && locations.data.length > 1 ? `Сейчас у вас ${locations.data.length} ${pointsWord(locations.data.length)}: меньше оплатить нельзя.` : "Точка — это пекарня, кафе или магазин со своим учётом.")}</p></div>
          <div className={styles.counter} role="group" aria-labelledby="places-label">
            <button type="button" disabled={places <= minPlaces} onClick={() => setPicked(places - 1)} aria-label={t("Убрать точку")}><Minus size={20} /></button>
            <input type="number" inputMode="numeric" min={minPlaces} max={maxPlaces} value={places} aria-labelledby="places-label" onChange={event => { const value = Number(event.target.value); if (Number.isFinite(value)) setPicked(Math.round(value)); }} />
            <button type="button" disabled={places >= maxPlaces} onClick={() => setPicked(places + 1)} aria-label={t("Добавить точку")}><Plus size={20} /></button>
          </div>
        </div>
        <fieldset className={styles.periods}><legend className="sr-only">{t("Период оплаты")}</legend>{(plan?.periods ?? PRICING.periods).map(item => { const saving = perLocation * places * (item.months - item.multiplier); return <label key={item.months}><input type="radio" name="months" className="sr-only" checked={months === item.months} onChange={() => setMonths(item.months as Months)} />{t(item.months === 1 ? "1 месяц" : item.months === 3 ? "3 месяца" : "12 месяцев")}<span>{t(saving ? `выгода ${money(saving)}` : money(perLocation * places * item.multiplier))}</span></label>; })}</fieldset>
      </section>

      <section className={styles.pay}><header><h2>{t("Оплата")}</h2><p>{t(`Business, ${places} ${pointsWord(places)}, ${months} мес.`)}</p></header>
        {!access?.signedIn ? <Notice>{t(access?.isDemo ? "В публичном DEMO оплата недоступна. Зарегистрируйте пекарню в рабочем пространстве." : "Войдите в организацию или создайте её выше, чтобы оплатить тариф.")}</Notice> : <>
          <fieldset className={styles.methods}><legend>{t("Способ оплаты")}</legend>
            <label><input type="radio" name="method" disabled={!methods?.card} checked={chosen === "card"} onChange={() => setMethod("card")} /><CreditCard size={22} aria-hidden="true" /><span><b>{t("Картой онлайн")}</b>{t(methods?.card ? "Visa, Mastercard. Тариф включится сразу после оплаты." : "Появится после подключения эквайринга TipTop Pay.")}</span></label>
            <label><input type="radio" name="method" disabled={!methods?.transfer} checked={chosen === "transfer"} onChange={() => setMethod("transfer")} /><FileText size={22} aria-hidden="true" /><span><b>{t("Счёт на оплату")}</b>{t(methods?.transfer ? "Для ИП и ТОО: перевод по реквизитам или Kaspi. Тариф включится после поступления оплаты." : "Появится после указания реквизитов продавца.")}</span></label>
          </fieldset>
          {chosen && <div key={account?.user.id ?? "guest"} className="space-y-4">
            <Field label={t("Плательщик (ИП, ТОО или ФИО)")}><input className="field" name="payer_name" required minLength={2} maxLength={160} defaultValue={account?.organization.name || ""} /></Field>
            <Field label={t("БИН / ИИН")} hint={t(chosen === "transfer" ? "12 цифр. Нужен для бухгалтерии." : "Необязательно")}><input className="field" name="payer_bin" inputMode="numeric" pattern="\d{12}" maxLength={12} required={chosen === "transfer"} /></Field>
            <Field label={t("Email для чеков и счетов")}><input className="field" name="payer_email" type="email" required maxLength={254} defaultValue={account?.user.email || ""} /></Field>
            {chosen === "card" && months === 1 && <label className="flex cursor-pointer items-start gap-3 text-[15px] leading-normal text-muted"><input type="checkbox" checked={autoRenew} onChange={event => setAutoRenew(event.target.checked)} />{t("Продлевать автоматически каждый месяц. Отключить можно в любой момент.")}</label>}
          </div>}
          {!methods?.card && !methods?.transfer && <Notice>{t("Приём оплаты ещё настраивается. Напишите нам, и мы подключим тариф вручную.")}</Notice>}
          <p className={styles.total}>{t("К оплате")}<strong>{t(money(amount))}</strong></p>
          {error && <Notice kind="error">{t(error)}</Notice>}
          <button className="btn-primary w-full !min-h-[56px] !text-[17px]" type="submit" disabled={!canPay || pending}>{pending && <LoaderCircle size={15} className="animate-spin" />}{t(pending ? "Создаём счёт…" : chosen === "transfer" ? "Выставить счёт" : `Оплатить ${money(amount)}`)}</button>
          <p className={styles.small}><ShieldCheck size={18} aria-hidden="true" /><span>{t("Нажимая кнопку, вы принимаете условия ")}<Link className="underline" href="/offer" target="_blank">{t("публичной оферты")}</Link>{t(". Данные карты вводятся в защищённой форме TipTop Pay и не попадают к нам.")}{plans.data.methods.test_mode && methods?.card ? t(" Тестовый режим: деньги не списываются.") : ""}</span></p>
        </>}
      </section>
    </form>
    {access?.signedIn && <InvoiceList rows={invoices.data?.invoices || []} reload={invoices.reload} />}
    {simulated && <Modal title={t("Тестовая оплата")} onClose={() => { if (!pending) setSimulated(null); }}><p className="text-sm leading-relaxed text-muted">{t(`Счёт ${simulated.invoice.number} на ${money(simulated.invoice.amount_kzt)}. Это демонстрационный режим без эквайринга: деньги не списываются, сервер отметит счёт оплаченным.`)}</p><div className="mt-6 flex justify-end gap-2"><button className="btn-secondary" disabled={pending} onClick={() => setSimulated(null)}>{t("Отмена")}</button><button className="btn-primary" disabled={pending} onClick={() => { void simulate(); }}>{t(pending ? "Проводим…" : "Оплатить (тест)")}</button></div></Modal>}
  </div>;
}
