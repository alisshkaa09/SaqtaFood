"use client";
import { useState, type FormEvent } from "react";
import Link from "next/link";
import { Check, LoaderCircle, LogOut, X } from "lucide-react";
import { useI18n } from "@/components/language-provider";
import { LegalConsent } from "@/components/legal-consent";
import { ProductIntro } from "@/components/product-intro";
import { ErrorState, Field, Loading, Notice } from "@/components/ui";
import { api, errorMessage, post, setSessionToken, useApi } from "@/lib/api";
import { formValidationMessage } from "@/lib/validation";
import { Addresses } from "@/features/places/address-check";
import type { Subscription } from "@/types/access";
import { useAccount, type Account } from "./account";
import styles from "./account.module.css";

export type Application = {
  id: number; role: "business" | "charity"; legal_form: string; legal_name: string; tax_id: string; contact_name: string; contact_phone: string;
  link: string; comment: string; status: "pending" | "approved" | "rejected"; note: string; created_at: string; decided_at: string | null;
};

export function AccountPage() {
  const { account, loading, open } = useAccount();
  const { t } = useI18n();
  if (loading && !account) return <Loading label={t("Открываем аккаунт…")} />;
  if (!account) return <ProductIntro title={t("Мой аккаунт")} description={t("Войдите, чтобы увидеть данные организации, заявку и пробный период.")} action={<button className="btn-primary" onClick={open}>{t("Войти или создать аккаунт")}</button>} />;
  return (
    <div className={styles.page}>
      <ProductIntro title={account.organization.name} description={account.user.email} />
      <div className={styles.columns}>
        <div className="grid gap-14">
          <Organization account={account} />
          {(account.user.role === "business" || account.user.requested_role === "business") && <Addresses />}
        </div>
        <aside className={styles.side}>
          {(account.user.role === "business" || account.user.requested_role === "business") && <ForecastAccess />}
          <Password />
          <SignOut />
        </aside>
      </div>
    </div>
  );
}

function Organization({ account }: { account: Account }) {
  const { t } = useI18n();
  const { reload } = useAccount();
  const application = useApi<{ application: Application | null }>("/application");
  const [started, setStarted] = useState(false);
  const role = account.user.role, current = application.data?.application ?? null;
  if (application.loading && !application.data) return <Loading label={t("Загружаем заявку…")} />;
  if (application.error) return <ErrorState error={application.error} retry={application.reload} />;
  if (role !== "consumer") return (
    <section>
      <h2 className={styles.heading}>{t(role === "business" ? "Вы можете продавать в Save" : "Вы можете забирать еду партиями")}</h2>
      <p className={styles.lead}>{t(role === "business" ? "Организация проверена. Подтвердите адрес ниже и размещайте остатки." : "Организация проверена. Отправляйте заявки на предложения с отметкой для благотворительности.")}</p>
      <div className="mt-6 flex flex-wrap gap-3"><Link className="btn-primary" href="/save">{t("Открыть Save")}</Link>{role === "business" && <Link className="btn-secondary" href="/forecast">{t("План выпечки")}</Link>}</div>
    </section>
  );
  const asked = account.user.requested_role !== "consumer" || current !== null;
  if (!asked && !started) return (
    <section>
      <h2 className={styles.heading}>{t("Вы покупатель")}</h2>
      <p className={styles.lead}>{t("Бронируйте еду в Save и оставляйте отзывы после получения. Если у вас пекарня, кафе или благотворительная организация, подайте заявку.")}</p>
      <div className="mt-6 flex flex-wrap gap-3"><Link className="btn-primary" href="/save">{t("Открыть Save")}</Link><button className="btn-secondary" onClick={() => setStarted(true)}>{t("Подать заявку от организации")}</button></div>
    </section>
  );
  const pending = current?.status === "pending", rejected = current?.status === "rejected";
  return (
    <section>
      <h2 className={styles.heading}>{t(pending ? "Заявка на проверке" : rejected ? "Заявку нужно исправить" : "Расскажите об организации")}</h2>
      <p className={styles.lead}>{t(pending ? "Мы сверим данные с открытым реестром и свяжемся с вами. Прогноз можно использовать уже сейчас." : "Проверка нужна только для Save: покупатели должны знать, у кого они берут еду.")}</p>
      <ol className={styles.path}>
        <Step state="done" number={1} title="Аккаунт создан" />
        <Step state={current && !rejected ? "done" : "now"} number={2} title="Данные организации">{pending && `${current.legal_name} · ${current.tax_id}`}</Step>
        <Step state={pending ? "now" : rejected ? "stop" : "wait"} number={3} title="Проверка">{rejected && <>{t("Причина отказа")}: {current.note}</>}</Step>
        <Step state="wait" number={4} title={(current?.role ?? account.user.requested_role) === "charity" ? "Заявки на еду партиями" : "Продажи в Save"} />
      </ol>
      {!pending && <ApplicationForm previous={current} defaultRole={account.user.requested_role === "charity" ? "charity" : "business"} done={() => { application.reload(); reload(); }} />}
    </section>
  );
}

function Step({ state, number, title, children }: { state: "done" | "now" | "wait" | "stop"; number: number; title: string; children?: React.ReactNode }) {
  const { t } = useI18n();
  return <li data-state={state} aria-current={state === "now" ? "step" : undefined}><span className={styles.dot}>{state === "done" ? <Check size={20} /> : state === "stop" ? <X size={20} /> : number}</span><div><b>{t(title)}</b>{children && <p>{children}</p>}</div></li>;
}

const FORMS = {
  business: [["ip", "ИП"], ["too", "ТОО"], ["self", "Самозанятый"], ["other", "Другая форма"]],
  charity: [["fund", "Фонд или объединение"], ["too", "ТОО"], ["other", "Другая форма"]],
} as const;

function ApplicationForm({ previous, defaultRole, done }: { previous: Application | null; defaultRole: "business" | "charity"; done: () => void }) {
  const { t } = useI18n();
  const [role, setRole] = useState<"business" | "charity">(previous?.role ?? defaultRole);
  const [form, setForm] = useState<string>(previous?.legal_form ?? FORMS[previous?.role ?? defaultRole][0][0]);
  const [pending, setPending] = useState(false), [error, setError] = useState("");
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const get = (name: string) => String(data.get(name) || "").trim();
    if (data.get("rules") !== "on") { setError("Подтвердите, что можете законно продавать или передавать еду"); return; }
    if (data.get("consent") !== "on") { setError("Подтвердите согласие на обработку персональных данных"); return; }
    const problem = formValidationMessage(event.currentTarget);
    if (problem) { setError(problem); return; }
    if (!/^\d{12}$/.test(get("tax_id").replace(/\s/g, ""))) { setError("Проверьте БИН или ИИН: нужно 12 цифр без ошибок"); return; }
    setPending(true); setError("");
    try {
      await post("/application", { role, legal_form: form, legal_name: get("legal_name"), tax_id: get("tax_id"), contact_name: get("contact_name"), customer_phone: get("phone"),
        link: get("link"), comment: get("comment"), consent: true, rules_accepted: true });
      done();
    } catch (reason) { setError(errorMessage(reason)); } finally { setPending(false); }
  }
  const single = form === "ip" || form === "self";
  return (
    <form noValidate className={styles.form} onSubmit={(event) => void submit(event)} aria-label={t("Заявка организации")}>
      <fieldset className={styles.chips}>
        <legend>{t("От кого заявка")}</legend>
        {([["business", "Пекарня или кафе"], ["charity", "Благотворительная организация"]] as const).map(([value, label]) => (
          <label key={value}><input type="radio" name="role" checked={role === value} onChange={() => { setRole(value); setForm(FORMS[value][0][0]); }} />{t(label)}</label>
        ))}
      </fieldset>
      <fieldset className={styles.chips}>
        <legend>{t("Форма")}</legend>
        {FORMS[role].map(([value, label]) => <label key={value}><input type="radio" name="legal_form" checked={form === value} onChange={() => setForm(value)} />{t(label)}</label>)}
      </fieldset>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t("Название по документам")}><input className="field" name="legal_name" required minLength={2} maxLength={160} defaultValue={previous?.legal_name} placeholder={t(single ? "ИП Ахметова" : "ТОО «Нан»")} /></Field>
        <Field label={t(single ? "ИИН" : "БИН")}><input className="field" name="tax_id" required inputMode="numeric" autoComplete="off" maxLength={15} placeholder="000000000000" /></Field>
        <Field label={t("Контактное лицо")}><input className="field" name="contact_name" required minLength={2} maxLength={100} autoComplete="name" defaultValue={previous?.contact_name} /></Field>
        <Field label={t("Мобильный телефон")}><input className="field" type="tel" name="phone" required maxLength={32} autoComplete="tel" placeholder="+7 701 123 45 67" defaultValue={previous?.contact_phone} /></Field>
      </div>
      <Field label={t("Сайт, 2ГИС или Instagram")} hint={t("Необязательно, но так проверка идёт быстрее.")}><input className="field" name="link" maxLength={300} inputMode="url" defaultValue={previous?.link} /></Field>
      <Field label={t("Комментарий")}><textarea className="field" name="comment" rows={2} maxLength={500} defaultValue={previous?.comment} /></Field>
      <p className="text-sm leading-relaxed text-muted">{t("Номер нужен, чтобы найти организацию в открытом реестре. После проверки мы храним только последние 4 цифры.")}</p>
      <label className={styles.check}><input type="checkbox" name="rules" /><span>{t(role === "business" ? "Я могу законно продавать еду, указываю настоящий срок годности, состав и аллергены." : "Организация передаёт еду людям бесплатно и соблюдает срок годности.")}</span></label>
      <LegalConsent />
      {error && <Notice kind="error">{t(error)}</Notice>}
      <div><button className="btn-primary !min-h-[54px] !px-7 !text-base" disabled={pending} type="submit">{pending && <LoaderCircle size={18} className="animate-spin" />}{t(pending ? "Отправляем…" : "Отправить на проверку")}</button></div>
    </form>
  );
}

function ForecastAccess() {
  const { t, dateLabel } = useI18n();
  const { data } = useApi<Subscription>("/subscription");
  if (!data) return null;
  return (
    <section>
      <h2>{t(data.active ? data.is_trial ? "Пробный период" : "Прогноз оплачен" : "Прогноз не активен")}</h2>
      <p>{data.active && data.expires_at ? <>{t("Доступ открыт до")} {dateLabel(data.expires_at)}</> : t("Чтобы снова строить план выпечки, выберите оплату.")}</p>
      <Link className="btn-secondary" href="/billing">{t("Тариф и оплата")}</Link>
    </section>
  );
}

function Password() {
  const { t } = useI18n();
  const [open, setOpen] = useState(false), [pending, setPending] = useState(false), [error, setError] = useState(""), [done, setDone] = useState("");
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const problem = formValidationMessage(event.currentTarget);
    if (problem) { setError(problem); return; }
    const data = new FormData(event.currentTarget);
    setPending(true); setError("");
    try { setDone((await post<{ message: string }>("/auth/change-password", { current_password: String(data.get("current")), password: String(data.get("password")) })).message); setOpen(false); }
    catch (reason) { setError(errorMessage(reason)); } finally { setPending(false); }
  }
  return (
    <section>
      <h2>{t("Пароль")}</h2>
      {done && <p role="status">{t(done)}</p>}
      {!open ? <>{!done && <p>{t("Смените пароль, если его знает кто-то ещё.")}</p>}<button className="btn-secondary" onClick={() => { setOpen(true); setDone(""); }}>{t("Сменить пароль")}</button></> : (
        <form noValidate onSubmit={(event) => void submit(event)}>
          <Field label={t("Текущий пароль")}><input className="field" type="password" name="current" autoComplete="current-password" required maxLength={128} /></Field>
          <Field label={t("Новый пароль")} hint={t("Не менее 10 символов")}><input className="field" type="password" name="password" autoComplete="new-password" required minLength={10} maxLength={128} /></Field>
          {error && <Notice kind="error">{t(error)}</Notice>}
          <div className="flex flex-wrap gap-2"><button className="btn-primary" disabled={pending} type="submit">{t("Сохранить пароль")}</button><button className="btn-secondary" type="button" onClick={() => { setOpen(false); setError(""); }}>{t("Отмена")}</button></div>
        </form>
      )}
    </section>
  );
}

function SignOut() {
  const { t } = useI18n();
  const [pending, setPending] = useState(false);
  async function leave() {
    setPending(true);
    // The device forgets the session even when the server does not answer.
    try { await api("/auth/logout", { method: "POST" }); } catch { /* It also expires on the server by itself. */ } finally { setSessionToken(null); setPending(false); }
  }
  return <section><h2>{t("Сеанс")}</h2><p>{t("На чужом телефоне или кассе выходите после работы.")}</p><button className="btn-secondary" disabled={pending} onClick={() => void leave()}><LogOut size={17} />{t("Выйти")}</button></section>;
}
