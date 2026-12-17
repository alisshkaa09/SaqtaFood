"use client";
import { createContext, useCallback, useContext, useEffect, useState, type FormEvent, type ReactNode } from "react";
import { Check, Download, LoaderCircle, RefreshCw, ShieldAlert, X } from "lucide-react";
import { ProductIntro } from "@/components/product-intro";
import { Empty, Field, Notice } from "@/components/ui";
import type { Application } from "@/features/account/account-page";
import { ComplaintFacts, ComplaintPhotos, KIND_LABEL, Stars, type Complaint, type Review, type SellerTrust } from "@/features/save/feedback";
import { api, errorMessage, fetchBlob } from "@/lib/api";
import { spotLinks } from "@/lib/places";
import styles from "./admin.module.css";

/*
 * The team's own page, Russian only. The token stays in this component's memory:
 * reloading or closing the tab signs the operator out, and nothing is written to the browser.
 */
const TokenContext = createContext("");
function useOperator() {
  const token = useContext(TokenContext);
  const headers = { Authorization: `Bearer ${token}` };
  return {
    headers,
    get: <T,>(path: string) => api<T>(`/admin${path}`, { headers }),
    send: <T,>(path: string, body: unknown = {}) => api<T>(`/admin${path}`, { method: "POST", headers, body: JSON.stringify(body) }),
  };
}

const FORM_LABEL: Record<string, string> = { ip: "ИП", too: "ТОО", self: "Самозанятый", fund: "Фонд", other: "Другая форма" };
const ROLE_LABEL: Record<string, string> = { business: "Пекарня", charity: "Благотворительная", consumer: "Покупатель" };
const time = (value: string | null) => value ? new Date(value).toLocaleString("ru-RU", { timeZone: "Asia/Qyzylorda", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "нет";
const day = (value: string | null) => value ? new Date(value).toLocaleDateString("ru-RU", { timeZone: "Asia/Qyzylorda", day: "numeric", month: "long", year: "numeric" }) : "нет";

const TABS = { applications: "Заявки", places: "Адреса", complaints: "Жалобы", reviews: "Отзывы", organizations: "Организации", invoices: "Счета", server: "Сервер" };
type Tab = keyof typeof TABS;

export function AdminPage() {
  const [token, setToken] = useState(""), [tab, setTab] = useState<Tab>("applications"), [pending, setPending] = useState(false), [error, setError] = useState("");
  async function enter(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const value = String(new FormData(event.currentTarget).get("token") || "").trim();
    if (!value) { setError("Введите токен"); return; }
    setPending(true); setError("");
    try { await api("/admin/setup", { headers: { Authorization: `Bearer ${value}` } }); setToken(value); }
    catch (reason) { setError(errorMessage(reason)); } finally { setPending(false); }
  }
  if (!token) return (
    <div className={styles.enter}>
      <ProductIntro title="Администратор" description="Страница только для команды SaqtaFood. Токен лежит в настройках Render, в переменной ADMIN_TOKEN." />
      <form noValidate onSubmit={(event) => void enter(event)}>
        <Field label="Токен"><input className="field" type="password" name="token" autoComplete="off" /></Field>
        {error && <Notice kind="error">{error}</Notice>}
        <button className="btn-primary" disabled={pending} type="submit">{pending && <LoaderCircle size={17} className="animate-spin" />}Войти</button>
      </form>
    </div>
  );
  return (
    <TokenContext value={token}>
      <div className={styles.page}>
        <ProductIntro title="Администратор" description="Проверка организаций, жалобы покупателей и состояние сервера." action={<button className="btn-secondary" onClick={() => setToken("")}>Выйти</button>} />
        <div className="workspace-segments" role="group" aria-label="Разделы">
          {(Object.keys(TABS) as Tab[]).map((key) => <button key={key} className={tab === key ? "btn-primary" : "btn-secondary"} aria-pressed={tab === key} onClick={() => setTab(key)}>{TABS[key]}</button>)}
        </div>
        {tab === "applications" && <Applications />}
        {tab === "places" && <Places />}
        {tab === "complaints" && <Complaints />}
        {tab === "reviews" && <Reviews />}
        {tab === "organizations" && <Organizations />}
        {tab === "invoices" && <Invoices />}
        {tab === "server" && <Server />}
      </div>
    </TokenContext>
  );
}

function useList<T>(path: string) {
  const { get } = useOperator();
  const [data, setData] = useState<T | null>(null), [error, setError] = useState(""), [revision, setRevision] = useState(0);
  useEffect(() => {
    let active = true;
    get<T>(path).then((value) => { if (active) { setData(value); setError(""); } }).catch((reason) => { if (active) setError(errorMessage(reason)); });
    return () => { active = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the token cannot change while this page is open
  }, [path, revision]);
  return { data, error, reload: useCallback(() => setRevision((value) => value + 1), []) };
}

function List<T>({ path, empty, children }: { path: string; empty: string; children: (data: T, reload: () => void) => ReactNode[] }) {
  const { data, error, reload } = useList<T>(path);
  if (error) return <Notice kind="error">{error} <button className="underline" onClick={reload}>Повторить</button></Notice>;
  if (!data) return <p className="muted" role="status">Загружаем…</p>;
  const rows = children(data, reload);
  return rows.length ? <ul className={styles.list}>{rows}</ul> : <Empty title={empty} description="Когда что-то появится, вы увидите это здесь." />;
}

/** One text field, one or two buttons: every decision on this page has this shape. */
function Decision({ label, actions, run }: { label: string; actions: { text: string; value: string; primary?: boolean; min?: number }[]; run: (value: string, note: string) => Promise<void> }) {
  const [note, setNote] = useState(""), [pending, setPending] = useState(false), [error, setError] = useState("");
  async function decide(value: string, min = 0) {
    if (note.trim().length < min) { setError(`Напишите объяснение, не короче ${min} символов`); return; }
    setPending(true); setError("");
    try { await run(value, note.trim()); } catch (reason) { setError(errorMessage(reason)); setPending(false); }
  }
  return (
    <div className={styles.decision}>
      <Field label={label}><textarea className="field" rows={2} maxLength={500} value={note} onChange={(event) => setNote(event.target.value)} /></Field>
      {error && <Notice kind="error">{error}</Notice>}
      <div>{actions.map((action) => <button key={action.value} className={action.primary ? "btn-primary" : "btn-secondary"} disabled={pending} onClick={() => void decide(action.value, action.min)}>{action.text}</button>)}</div>
    </div>
  );
}

function Facts({ rows }: { rows: [string, ReactNode][] }) {
  return <dl className={styles.facts}>{rows.map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{value || "не указано"}</dd></div>)}</dl>;
}

type PendingUser = { id: number; email: string; bakery_name: string; requested_role: string; registered_at: string; application: Application | null };
function Applications() {
  const { send } = useOperator();
  return (
    <List<{ users: PendingUser[] }> path="/pending" empty="Новых заявок нет">
      {(data, reload) => data.users.map((user) => {
        const item = user.application?.status === "pending" ? user.application : null;
        return (
          <li key={user.id}>
            <h2>{item?.legal_name ?? user.bakery_name}</h2>
            <p className={styles.sub}>{ROLE_LABEL[item?.role ?? user.requested_role]} · {user.email} · {time(item?.created_at ?? user.registered_at)}</p>
            {item ? <>
              <Facts rows={[["Название на сайте", user.bakery_name], ["Форма", FORM_LABEL[item.legal_form] ?? item.legal_form], ["БИН или ИИН", item.tax_id], ["Контакт", `${item.contact_name}, ${item.contact_phone}`],
                ["Ссылка", item.link && <a href={item.link} target="_blank" rel="noreferrer nofollow">{item.link}</a>], ["Комментарий", item.comment]]} />
              <p className={styles.tip}>Сверьте БИН в открытом реестре <a href="https://stat.gov.kz/ru/juridical/by/bin/" target="_blank" rel="noreferrer">stat.gov.kz</a> и позвоните по номеру. После решения полный номер удалится сам.</p>
              <Decision label="Комментарий (при отказе заявитель увидит причину)" actions={[{ text: "Одобрить", value: "approved", primary: true }, { text: "Отклонить", value: "rejected", min: 5 }]}
                run={async (status, note) => { await send(`/applications/${item.id}/decision`, { status, note }); reload(); }} />
            </> : <p className={styles.tip}>Зарегистрировались, но заявку с данными организации ещё не отправили.</p>}
          </li>
        );
      })}
    </List>
  );
}

type PlaceCheck = { id: number; bakery_name: string; location_name: string; address: string; city: string; lat: number; lng: number; distance_m: number; accuracy_m: number; neighbours: string[]; confirmed_before: string | null; created_at: string };
function Places() {
  const { send, headers } = useOperator();
  return (
    <List<{ checks: PlaceCheck[] }> path="/places" empty="Адресов на проверке нет">
      {(data, reload) => data.checks.map((item) => {
        const links = spotLinks(item);
        return (
          <li key={item.id}>
            <h2>{item.city}, {item.address}</h2>
            <p className={styles.sub}>{item.bakery_name} · {item.location_name} · {time(item.created_at)}</p>
            <ComplaintPhotos ids={[item.id]} path="/admin/place-photos/" headers={headers} />
            <Facts rows={[["Точка на карте", <span key="links"><a href={links.gis} target="_blank" rel="noreferrer">Открыть в 2ГИС</a>, <a href={links.google} target="_blank" rel="noreferrer">в Google Maps</a></span>],
              ["Телефон был", `в ${item.distance_m} м от точки (точность ${item.accuracy_m} м)`],
              ...(item.confirmed_before ? [["Прежний адрес", item.confirmed_before] as [string, ReactNode]] : []),
              ...(item.neighbours.length ? [["Внимание", `здесь же подтверждены: ${item.neighbours.join(", ")}`] as [string, ReactNode]] : [])]} />
            <p className={styles.tip}>Сравните: вывеска на фото, название и дом в 2ГИС, адрес в заявке. Геопозицию можно подделать, поэтому при сомнении позвоните по номеру из 2ГИС, а не из заявки, или заезжайте лично.</p>
            <Decision label="Комментарий (при отказе пекарня увидит причину)" actions={[{ text: "Адрес настоящий", value: "approved", primary: true }, { text: "Отклонить", value: "rejected", min: 5 }]}
              run={async (status, note) => { await send(`/places/${item.id}/decision`, { status, note }); reload(); }} />
          </li>
        );
      })}
    </List>
  );
}

type AdminComplaint = Complaint & { seller: SellerTrust & { name: string }; buyer_history: { confirmed: number; rejected: number } };
function Complaints() {
  const { send, headers } = useOperator();
  const [status, setStatus] = useState("open");
  return <>
    <div className={styles.filter}><Field label="Показать"><select className="field" value={status} onChange={(event) => setStatus(event.target.value)}><option value="open">Ждут решения</option><option value="confirmed">Подтверждённые</option><option value="rejected">Отклонённые</option></select></Field></div>
    <List<{ complaints: AdminComplaint[] }> key={status} path={`/complaints?status=${status}`} empty="Жалоб нет">
      {(data, reload) => data.complaints.map((item) => (
        <li key={item.id}>
          <h2>{KIND_LABEL[item.kind]}</h2>
          <p className={styles.sub}>Заказ №{item.order_id} · {item.seller.name} · {time(item.created_at)}</p>
          <p>{item.text}</p>
          <ComplaintPhotos ids={item.photos} path="/admin/complaint-photos/" headers={headers} />
          <ComplaintFacts facts={item.facts} />
          <Facts rows={[["Ответ продавца", item.seller_reply || "ещё не ответил"], ["Подтверждённых жалоб на продавца", String(item.seller.confirmed_complaints)],
            ["Прошлые жалобы покупателя", `подтверждено ${item.buyer_history.confirmed}, отклонено ${item.buyer_history.rejected}`], ...(item.note ? [["Решение", item.note] as [string, ReactNode]] : [])]} />
          {item.status === "open" && <Decision label="Почему такое решение (увидят обе стороны)" actions={[
            { text: "Подтвердить жалобу", value: "confirmed", primary: true, min: 10 }, { text: "Отклонить", value: "rejected", min: 10 }, { text: "Подтвердить и остановить продавца", value: "suspend", min: 10 }]}
            run={async (value, note) => { await send(`/complaints/${item.id}/decision`, { status: value === "rejected" ? "rejected" : "confirmed", note, suspend_seller: value === "suspend" }); reload(); }} />}
        </li>
      ))}
    </List>
  </>;
}

function Reviews() {
  const { send } = useOperator();
  return (
    <List<{ reviews: (Review & { seller_name: string })[] }> path="/reviews" empty="Отзывов нет">
      {(data, reload) => data.reviews.map((item) => (
        <li key={item.id}>
          <p className={styles.sub}><Stars value={item.rating} /> {item.rating} из 5 · {item.seller_name} · {time(item.created_at)}</p>
          {item.text && <p>{item.text}</p>}
          {item.reply && <Facts rows={[["Ответ продавца", item.reply]]} />}
          {item.hidden ? <p className={styles.tip}>Скрыт: {item.hidden_reason}</p> : <details className="smooth-details"><summary className={styles.link}>Скрыть отзыв</summary>
            <p className={styles.tip}>Скрывайте только оскорбления, личные данные и рекламу. Низкая оценка не причина.</p>
            <Decision label="Причина" actions={[{ text: "Скрыть", value: "hide", min: 5 }]} run={async (_, reason) => { await send(`/reviews/${item.id}/hide`, { reason }); reload(); }} /></details>}
        </li>
      ))}
    </List>
  );
}

type Organization = { id: number; email: string; bakery_name: string; role: string; registered_at: string; demo: boolean; access_until: string | null; is_trial: boolean; forecast_runs: number; last_forecast_at: string | null; sales_days: number };
function Organizations() {
  return <List<{ organizations: Organization[] }> path="/organizations" empty="Организаций пока нет">{(data, reload) => data.organizations.map((item) => <OrganizationRow key={item.id} item={item} reload={reload} />)}</List>;
}
function OrganizationRow({ item, reload }: { item: Organization; reload: () => void }) {
  const { send } = useOperator();
  const [link, setLink] = useState<{ link: string; minutes: number } | null>(null), [pending, setPending] = useState(false), [error, setError] = useState("");
  async function act(run: () => Promise<void>) { setPending(true); setError(""); try { await run(); } catch (reason) { setError(errorMessage(reason)); } finally { setPending(false); } }
  return (
    <li>
      <h2>{item.bakery_name}{item.demo && <span className={styles.demo}>демо</span>}</h2>
      <p className={styles.sub}>{ROLE_LABEL[item.role]} · {item.email} · с {day(item.registered_at)}</p>
      <Facts rows={[["Дней с продажами", String(item.sales_days)], ["Прогнозов", `${item.forecast_runs}, последний: ${time(item.last_forecast_at)}`], ["Доступ до", `${day(item.access_until)}${item.is_trial ? " (пробный)" : ""}`]]} />
      {error && <Notice kind="error">{error}</Notice>}
      <div className={styles.row}>
        <button className="btn-secondary" disabled={pending} onClick={() => void act(async () => { await send("/extend-access", { email: item.email, days: 30 }); reload(); })}>Продлить пробный на 30 дней</button>
        <button className="btn-secondary" disabled={pending} onClick={() => void act(async () => setLink(await send("/reset-link", { email: item.email })))}>Ссылка для нового пароля</button>
      </div>
      {link && <div className={styles.secret}><p>Отправьте владельцу лично. Действует {link.minutes} минут, сработает один раз.</p><input className="field" readOnly value={link.link} aria-label="Ссылка для нового пароля" onFocus={(event) => event.target.select()} /><button className="btn-secondary" onClick={() => void navigator.clipboard.writeText(link.link)}>Скопировать</button></div>}
    </li>
  );
}

type Invoice = { number: string; title: string; amount_kzt: number; method: string; status: string; payer_name: string; payer_bin: string; bakery_name: string; created_at: string; due_at: string | null };
function Invoices() {
  const { send } = useOperator();
  return (
    <List<{ invoices: Invoice[] }> path="/invoices?status=pending" empty="Неоплаченных счетов нет">
      {(data, reload) => data.invoices.map((item) => (
        <li key={item.number}>
          <h2>{item.amount_kzt.toLocaleString("ru-RU")} ₸</h2>
          <p className={styles.sub}>Счёт {item.number} · {item.bakery_name} · {item.title}</p>
          <Facts rows={[["Плательщик", [item.payer_name, item.payer_bin].filter(Boolean).join(", ")], ["Оплатить до", day(item.due_at)]]} />
          {item.method === "transfer" && <Decision label="Номер платежа из выписки" actions={[{ text: "Деньги пришли", value: "paid", primary: true, min: 2 }]} run={async (_, reference) => { await send(`/invoices/${item.number}/mark-paid`, { reference }); reload(); }} />}
        </li>
      ))}
    </List>
  );
}

type Setup = { email: boolean; operator_email: boolean; support_contact: boolean; real_payments: boolean; payment_simulator: boolean; public_url: string };
type ServerError = { id: number; source: string; kind: string; place: string; times: number; last_seen_at: string };
function Server() {
  const { headers } = useOperator();
  const setup = useList<Setup>("/setup");
  const [pending, setPending] = useState(false), [error, setError] = useState("");
  async function download() {
    setPending(true); setError("");
    try {
      const url = URL.createObjectURL(await fetchBlob("/admin/backup", headers));
      const anchor = document.createElement("a");
      anchor.href = url; anchor.download = `saqtafood-${new Date().toISOString().slice(0, 10)}.zip`; anchor.click(); URL.revokeObjectURL(url);
    } catch (reason) { setError(errorMessage(reason)); } finally { setPending(false); }
  }
  const s = setup.data;
  const checks: [boolean, string, string][] = s ? [
    [s.email, "Отправка писем", "Нужны SMTP_HOST, SMTP_USER, SMTP_PASSWORD и MAIL_FROM"],
    [s.operator_email, "Уведомления команде", "Нужен OPERATOR_EMAIL: новые заявки, жалобы и ошибки"],
    [s.support_contact, "Контакт для помощи", "Нужен SUPPORT_CONTACT: телефон, email или Telegram"],
    [s.real_payments, "Оплата картой", "Нужны ключи TipTop Pay. Для бесплатного пилота не требуется"],
    [!s.payment_simulator, "Учебная оплата", "BILLING_SIMULATOR включён: тариф можно «оплатить» без денег"],
  ] : [];
  return (
    <div className={styles.server}>
      <section>
        <h2>Готовность</h2>
        {setup.error && <Notice kind="error">{setup.error}</Notice>}
        <ul className={styles.checks}>{checks.map(([ok, good, bad]) => <li key={good} data-ok={ok}>{ok ? <Check size={20} aria-label="Готово" /> : <X size={20} aria-label="Не готово" />}<div><b>{good}</b>{!ok && <p>{bad}</p>}</div></li>)}</ul>
      </section>
      <section>
        <h2>Копия базы</h2>
        <p className={styles.tip}>Скачивайте раз в неделю и храните не в GitHub: внутри данные людей. Восстановление описано в docs/OPERATOR.md.</p>
        {error && <Notice kind="error">{error}</Notice>}
        <button className="btn-secondary" disabled={pending} onClick={() => void download()}>{pending ? <LoaderCircle size={17} className="animate-spin" /> : <Download size={17} />}Скачать копию</button>
      </section>
      <section className={styles.wide}>
        <h2>Ошибки</h2>
        <List<{ errors: ServerError[] }> path="/errors" empty="Ошибок нет">
          {(data, reload) => data.errors.map((item, index) => (
            <li key={item.id}>
              <p className={styles.sub}><ShieldAlert size={18} aria-hidden="true" /><b>{item.kind}</b> {item.place}{index === 0 && <button className={styles.link} aria-label="Обновить" onClick={reload}><RefreshCw size={17} /></button>}</p>
              <p className={styles.sub}>{item.source === "client" ? "На странице" : "На сервере"} · раз: {item.times} · последний раз {time(item.last_seen_at)}</p>
            </li>
          ))}
        </List>
      </section>
    </div>
  );
}
