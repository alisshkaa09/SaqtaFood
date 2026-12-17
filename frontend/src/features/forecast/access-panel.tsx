"use client";

import { planName } from "@/lib/billing";
import { formValidationMessage } from "@/lib/validation";

import { useI18n } from "@/components/language-provider";
import { LegalConsent } from "@/components/legal-consent";
import { ForgotPassword } from "@/features/account/reset-password";

import { Badge,Card,Field,Loading,Notice } from "@/components/ui";
import { errorMessage,post,setSessionToken,useApi } from "@/lib/api";
import type { AuthSession,Subscription,WorkspaceHealth } from "@/types/access";
import { LogIn,LogOut,ShieldCheck } from "lucide-react";
import Link from "next/link";
import { createContext,useContext,useState,type FormEvent,type ReactNode } from "react";

type Access = { canAnalyze: boolean; isDemo: boolean; signedIn: boolean; loading: boolean; reload: () => void; subscription: Subscription | null };
const AccessContext = createContext<Access | null>(null);
export const useForecastAccess = () => useContext(AccessContext);

export function AccessStatus({ subscription }: { subscription: Subscription }) {
  const { t, number } = useI18n();

  const demo = subscription.access_mode === "demo";
  return <section aria-label={t("Статус доступа Forecast")} className="rounded-2xl border border-line bg-surface p-5"><div className="flex flex-wrap items-start justify-between gap-3"><div><p className="text-sm font-semibold text-strong">{t(demo ? "Демонстрационный доступ" : `Тариф ${planName(subscription.plan)}`)}</p><p className="mt-1 text-sm text-muted">{t(demo ? "Синтетические данные · настоящая подписка не оплачена" : subscription.active ? subscription.is_trial ? "Пробный период · все функции открыты" : "Оплачен · доступ проверяется сервером" : subscription.status === "expired" ? "Срок подписки истёк. Прогноз и импорт недоступны." : "Тариф не оплачен. Прогноз и импорт недоступны.")}</p></div><Badge tone={demo || !subscription.active || subscription.is_trial ? "amber" : "green"}>{t(demo ? "DEMO DATA" : subscription.active ? subscription.is_trial ? "ПРОБНЫЙ" : "АКТИВЕН" : "НЕТ ДОСТУПА")}</Badge></div>{!demo && <div className="mt-4 flex flex-wrap gap-x-6 gap-y-2 text-sm text-muted"><p>{t("Продуктов: до ")}{t(number(subscription.limits.products ?? 0))}</p><p>{t("Точек: ")}{t(subscription.limits.locations === null ? "несколько" : number(subscription.limits.locations))}</p><p>{t("Запуски за ")}{t(subscription.usage.period)}: {t(number(subscription.usage.forecast_runs))} / {t(number(subscription.limits.forecast_runs_per_month ?? 0))}</p><p>{t("Осталось: ")}{t(subscription.usage.remaining === null ? "—" : number(subscription.usage.remaining))}</p>{subscription.expires_at && <p>{t("До ")}{t(new Date(subscription.expires_at).toLocaleDateString("ru-RU", { timeZone: "Asia/Qyzylorda" }))}</p>}</div>}<p className="mt-3 text-sm leading-relaxed text-muted">{t(demo ? "Публичное DEMO предназначено только для проверки функций. Реальные файлы здесь запрещены." : subscription.message || "Лимит считается по запуску анализа ассортимента.")}{!demo && <> <Link className="font-semibold text-accent underline" href="/billing">{t(subscription.active && !subscription.is_trial ? "Тариф и счета" : "Оплатить тариф")}</Link></>}</p></section>;
}

function OrganizationSignIn() {
  const { t } = useI18n();

  const [register, setRegister] = useState(false), [pending, setPending] = useState(false), [error, setError] = useState(""), [forgot, setForgot] = useState(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setError("");
    const data = new FormData(event.currentTarget);
    if (register && data.get("consent") !== "on") { setError("Подтвердите согласие на обработку персональных данных"); return; }
    const invalid = formValidationMessage(event.currentTarget); if (invalid) { setError(invalid); return; } setPending(true);
    const value = (name: string) => String(data.get(name) || "").trim();
    const payload = { email: value("email"), password: String(data.get("password") || ""), ...(register ? { bakery_name: value("bakery_name"), location_name: value("location_name"), address: value("address"), city: value("city"), consent: data.get("consent") === "on", requested_role: "business" } : {}) };
    try { const session = await post<AuthSession>(register ? "/auth/register" : "/auth/login", payload); setSessionToken(session.token); }
    catch (reason) { setError(errorMessage(reason)); } finally { setPending(false); }
  }
  if (forgot) return <Card title={t("Восстановление пароля")}><ForgotPassword onBack={() => setForgot(false)} /></Card>;
  return <Card title={t(register ? "Создайте организацию и первую точку" : "Войдите в свою организацию")} subtitle={t("Вход доступен только в отдельном окружении реальных данных")}><form noValidate className="space-y-4" onSubmit={event => { void submit(event); }}><div className="grid gap-4 sm:grid-cols-2"><Field label="Email"><input className="field" type="email" name="email" autoComplete="email" required maxLength={254}/></Field><Field label={t("Пароль")} hint={t("Не менее 10 символов")}><input className="field" type="password" name="password" autoComplete={register ? "new-password" : "current-password"} minLength={10} maxLength={128} required/></Field>{register && <><Field label={t("Название организации")}><input className="field" name="bakery_name" required minLength={2} maxLength={120}/></Field><Field label={t("Название первой точки")}><input className="field" name="location_name" required minLength={2} maxLength={120}/></Field><Field label={t("Адрес точки")}><input className="field" name="address" required minLength={2} maxLength={250}/></Field><Field label={t("Город")}><input className="field" name="city" defaultValue="Астана" required maxLength={100}/></Field></>}</div>{register && <Notice>{t("Новая организация получает 14 дней бесплатно, до 3 точек, без карты. История новой организации пуста; демонстрационные записи в неё не копируются.")}</Notice>}{register && <LegalConsent />}{error && <Notice kind="error">{t(error)}</Notice>}<div className="flex flex-wrap items-center gap-3"><button className="btn-primary" disabled={pending} type="submit"><LogIn size={15}/>{t(pending ? "Проверяем…" : register ? "Создать организацию" : "Войти")}</button><button className="btn-secondary" type="button" disabled={pending} onClick={() => { setRegister(value => !value); setError(""); }}>{t(register ? "Уже есть аккаунт" : "Новая организация")}</button>{!register && <button type="button" className="text-sm text-accent underline underline-offset-4" onClick={() => setForgot(true)}>{t("Забыли пароль?")}</button>}</div></form></Card>;
}

/** showStatus is off on the billing page, which has its own plan summary. */
export function ForecastAccessProvider({ children, showStatus = true }: { children: ReactNode; showStatus?: boolean }) {
  const { t } = useI18n();

  const health = useApi<WorkspaceHealth>("/health");
  const subscription = useApi<Subscription>(health.data ? "/subscription" : null);
  const [logoutError, setLogoutError] = useState("");
  const isDemo = health.data?.workspace_mode === "demo";
  const signedIn = !isDemo && Boolean(subscription.data);
  const canAnalyze = isDemo ? subscription.data?.access_mode === "demo" : subscription.data?.active === true && subscription.data?.access_mode === "paid";
  const loading = health.loading || Boolean(health.data && subscription.loading && !subscription.data);
  async function logout() { setLogoutError(""); try { await post("/auth/logout", {}); } catch (reason) { setLogoutError(`Сеанс удалён из браузера; сервер не подтвердил отзыв: ${errorMessage(reason)}`); } finally { setSessionToken(null); } }
  return <AccessContext value={{ canAnalyze, isDemo, signedIn, loading, reload: subscription.reload, subscription: subscription.data }}><div className="mb-6 space-y-4 empty:hidden">{loading ? <Loading label={t("Проверяем рабочее пространство и доступ Forecast…")}/> : health.error ? <Notice kind="error">{t(health.error)} <button className="underline" onClick={health.reload}>{t("Повторить")}</button></Notice> : subscription.data ? showStatus && <><AccessStatus subscription={subscription.data}/>{signedIn && <div className="flex justify-end"><button className="btn-secondary" onClick={() => { void logout(); }}><LogOut size={14}/>{t("Выйти из организации")}</button></div>}</> : !isDemo && health.data && subscription.status === 401 ? <><Notice><ShieldCheck size={16} className="mb-2"/>{t("Данные организаций изолированы на сервере. Для работы войдите или создайте собственную организацию. ")}<Link className="underline" href="/billing">{t("Тарифы")}</Link></Notice><OrganizationSignIn/></> : <Notice kind="error">{t(subscription.error || "Не удалось определить доступ Forecast.")} <button className="underline" onClick={subscription.reload}>{t("Повторить")}</button></Notice>}{logoutError && <Notice kind="error">{t(logoutError)}</Notice>}</div>{t(children)}</AccessContext>;
}
