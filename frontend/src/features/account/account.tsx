"use client";
import { createContext, useContext, useRef, useState, type FormEvent, type ReactNode } from "react";
import Image from "next/image";
import Link from "next/link";
import { post, setSessionToken, useApi, errorMessage } from "@/lib/api";
import { formValidationMessage } from "@/lib/validation";
import { useI18n } from "@/components/language-provider";
import { LegalConsent } from "@/components/legal-consent";
import { ForgotPassword } from "@/features/account/reset-password";
import { Field, Modal, Notice } from "@/components/ui";
import { Eye, EyeOff, LoaderCircle, UserRound } from "lucide-react";
import styles from "./account.module.css";

export type Role = "consumer" | "business" | "charity";
export type Account = {
  user: { id: number; email: string; role: Role; requested_role: string };
  organization: { id: number; name: string };
};
const Context = createContext<{ account: Account | null; loading: boolean; open: () => void; reload: () => void }>({ account: null, loading: true, open: () => {}, reload: () => {} });
export const useAccount = () => useContext(Context);

export function AccountProvider({ children }: { children: ReactNode }) {
  const account = useApi<Account>("/auth/me");
  const [opened, setOpened] = useState(false);
  return (
    <Context value={{ account: account.data, loading: account.loading, open: () => setOpened(true), reload: account.reload }}>
      {children}
      {opened && !account.data && <SignInModal close={() => setOpened(false)} />}
    </Context>
  );
}

export function AccountButton() {
  const { account, open } = useAccount();
  const { t } = useI18n();
  const label = t(account ? "Мой аккаунт" : "Войти");
  const content = <><UserRound size={16} /><span className="account-label">{label}</span></>;
  const look = "btn-secondary !rounded-full !px-3 !text-sm";
  return account
    ? <Link href="/account" className={look} aria-label={label}>{content}</Link>
    : <button onClick={open} className={look} aria-label={label}>{content}</button>;
}

const ROLES: { value: Role; title: string; text: string; picture: string }[] = [
  { value: "consumer", title: "Покупатель", text: "Бронирую еду со скидкой", picture: "croissant" },
  { value: "business", title: "Пекарня или кафе", text: "Планирую выпечку и продаю остатки", picture: "loaf" },
  { value: "charity", title: "Благотворительная организация", text: "Забираю еду для тех, кому нужна помощь", picture: "baursak" },
];

function SignInModal({ close }: { close: () => void }) {
  const { t } = useI18n();
  const [register, setRegister] = useState(false), [role, setRole] = useState<Role>("consumer"), [error, setError] = useState(""), [pending, setPending] = useState(false);
  const [showPassword, setShowPassword] = useState(false), [forgot, setForgot] = useState(false);
  const submitting = useRef(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting.current) return;
    setError("");
    const data = new FormData(event.currentTarget);
    if (register && data.get("consent") !== "on") { setError("Подтвердите согласие на обработку персональных данных"); return; }
    const problem = formValidationMessage(event.currentTarget);
    if (problem) { setError(problem); return; }
    const get = (name: string) => String(data.get(name) || "").trim();
    submitting.current = true;
    setPending(true);
    try {
      const result = await post<{ token: string }>(register ? "/auth/register" : "/auth/login", {
        email: get("email"),
        password: String(data.get("password") || ""),
        ...(register ? {
          bakery_name: get("name"), address: get("address") || "Не указано", city: get("city") || "Не указано", location_name: get("location") || "Основная точка",
          requested_role: role, consent: data.get("consent") === "on",
        } : {}),
      });
      setSessionToken(result.token, data.get("remember") === "on");
      close();
    } catch (reason) {
      setError(errorMessage(reason));
    } finally {
      submitting.current = false;
      setPending(false);
    }
  }
  const title = forgot ? "Восстановление пароля" : register ? "Создать аккаунт" : "С возвращением";
  return (
    <Modal title={t(title)} onClose={() => { if (!pending) close(); }}>
      {forgot ? <ForgotPassword onBack={() => setForgot(false)} /> : (
        <form noValidate onSubmit={(event) => void submit(event)} className="space-y-5" aria-busy={pending}>
          {register && (
            <fieldset className={styles.roles}>
              <legend>{t("Кто вы?")}</legend>
              {ROLES.map((item) => (
                <label key={item.value} className={styles.role}>
                  <input type="radio" name="role" value={item.value} checked={role === item.value} onChange={() => setRole(item.value)} />
                  <Image src={`/images/pastry/${item.picture}.webp`} alt="" width={64} height={64} />
                  <span><b>{t(item.title)}</b>{t(item.text)}</span>
                </label>
              ))}
            </fieldset>
          )}
          <Field label="Email"><input name="email" type="email" autoComplete="email" required maxLength={254} className="field" /></Field>
          <div className={styles.password}>
            <Field label={t("Пароль")} hint={register ? t("Не менее 10 символов") : undefined}>
              <input name="password" type={showPassword ? "text" : "password"} autoComplete={register ? "new-password" : "current-password"} minLength={10} maxLength={128} required className="field" />
            </Field>
            <button type="button" aria-pressed={showPassword} onClick={() => setShowPassword((value) => !value)}>{showPassword ? <EyeOff size={20} /> : <Eye size={20} />}<span className="sr-only">{t(showPassword ? "Скрыть пароль" : "Показать пароль")}</span></button>
          </div>
          {!register && (
            <div className={styles.between}>
              <label><input type="checkbox" name="remember" />{t("Запомнить меня на этом устройстве")}</label>
              <button type="button" onClick={() => { setForgot(true); setError(""); }}>{t("Забыли пароль?")}</button>
            </div>
          )}
          {register && (
            <Field label={t("Имя или название организации")}><input name="name" className="field" minLength={2} maxLength={120} required /></Field>
          )}
          {register && role !== "consumer" && (
            <div className={styles.unfold}>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label={t("Город")}><input name="city" required className="field" minLength={2} maxLength={100} /></Field>
                <Field label={t("Название точки")}><input name="location" required className="field" minLength={2} maxLength={120} /></Field>
              </div>
              <Field label={t("Адрес")}><input name="address" required className="field" minLength={3} maxLength={250} /></Field>
              <p>{t(role === "business" ? "Прогноз откроется сразу: 14 дней бесплатно, без карты. Чтобы продавать в Save, после регистрации отправьте заявку с данными компании." : "После регистрации отправьте заявку с данными организации. Когда мы её проверим, вы сможете забирать еду партиями.")}</p>
            </div>
          )}
          {register && <LegalConsent />}
          {error && <Notice kind="error">{t(error)}</Notice>}
          <button type="submit" className="btn-primary w-full !min-h-[54px] !text-base" disabled={pending}>
            {pending && <LoaderCircle className="animate-spin" size={18} />}
            {t(pending ? "Сохраняем…" : register ? "Создать аккаунт" : "Войти")}
          </button>
          {pending && <p role="status" className="text-sm text-muted">{t("Ожидаем ответ сервера, не более 20 секунд…")}</p>}
          <p className={styles.switch}>
            {t(register ? "Уже были у нас?" : "Впервые здесь?")}{" "}
            <button type="button" disabled={pending} onClick={() => { setRegister(!register); setError(""); setShowPassword(false); }}>{t(register ? "Уже есть аккаунт" : "Создать аккаунт")}</button>
          </p>
        </form>
      )}
    </Modal>
  );
}
