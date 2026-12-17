"use client";
import dynamic from "next/dynamic";
import { useState, type FormEvent } from "react";
import { LoaderCircle, LocateFixed } from "lucide-react";
import { useI18n } from "@/components/language-provider";
import { ErrorState, Field, Loading, Notice } from "@/components/ui";
import { api, errorMessage, useApi } from "@/lib/api";
import { askPosition, distanceM, MAX_ACCURACY_M, MAX_DISTANCE_M, type LatLng, type Position } from "@/lib/places";
import { formValidationMessage } from "@/lib/validation";
import styles from "./places.module.css";

const MapView = dynamic(() => import("./map-view"), { ssr: false });

type OwnPlace = {
  id: number; name: string; address: string; city: string; confirmed: boolean;
  check: { status: "pending" | "approved" | "rejected"; note: string; address: string } | null;
};
const STATE = { confirmed: "Адрес подтверждён", pending: "На проверке", rejected: "Нужно исправить", none: "Не подтверждён" } as const;

/** Every place of the bakery and whether buyers may be sent there. */
export function Addresses() {
  const { t } = useI18n();
  const places = useApi<{ places: OwnPlace[] }>("/places");
  return (
    <section className={styles.addresses} id="address">
      <div>
        <h2 className={styles.title}>{t("Адрес на карте")}</h2>
        <p className={styles.lead}>{t("Покупатели едут по карте, поэтому адрес нужно подтвердить на месте. После этого пекарня появится на карте Save.")}</p>
      </div>
      {places.error ? <ErrorState error={places.error} retry={places.reload} /> : !places.data ? <Loading /> : places.data.places.map((place) => <PlaceCard key={place.id} place={place} reload={places.reload} />)}
    </section>
  );
}

function PlaceCard({ place, reload }: { place: OwnPlace; reload: () => void }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const last = place.check?.status;
  const state = last === "pending" ? "pending" : last === "rejected" ? "rejected" : place.confirmed ? "confirmed" : "none";
  return (
    <article className={styles.card}>
      <div className={styles.head}><h3>{t(place.name)}</h3><span className={styles.state} data-state={state}>{t(STATE[state])}</span></div>
      <p>{state === "pending" ? place.check!.address : place.address}</p>
      {state === "pending" && <p>{t("Мы сверим фото и точку с картой и ответим здесь.")}{place.confirmed && ` ${t("До решения на карте остаётся прежний адрес.")}`}</p>}
      {state === "rejected" && <p>{t("Причина отказа")}: {place.check!.note}</p>}
      {state !== "pending" && (open
        ? <CheckForm place={place} done={() => { setOpen(false); reload(); }} />
        : <div><button className={state === "confirmed" ? "btn-secondary" : "btn-primary"} onClick={() => setOpen(true)}>{t(state === "confirmed" ? "Изменить адрес" : "Подтвердить адрес")}</button></div>)}
    </article>
  );
}

function CheckForm({ place, done }: { place: OwnPlace; done: () => void }) {
  const { t, number } = useI18n();
  const [device, setDevice] = useState<Position | null>(null), [point, setPoint] = useState<LatLng | null>(null);
  const [asking, setAsking] = useState(false), [pending, setPending] = useState(false), [error, setError] = useState("");
  const far = device && point ? distanceM(device, point) > MAX_DISTANCE_M : false, rough = device ? device.accuracy > MAX_ACCURACY_M : false;
  async function locate() {
    setAsking(true); setError("");
    try { const position = await askPosition(); setDevice(position); if (position.accuracy <= MAX_ACCURACY_M) setPoint({ lat: position.lat, lng: position.lng }); }
    catch (reason) { setError(errorMessage(reason)); } finally { setAsking(false); }
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!device || !point || rough) { setError("Сначала определите место: нажмите «Я сейчас в пекарне»"); return; }
    if (far) { setError("Метка слишком далеко от вас. Поставьте её у входа, рядом с которым вы стоите."); return; }
    const body = new FormData(event.currentTarget), photo = (event.currentTarget.elements.namedItem("photo") as HTMLInputElement).files?.[0];
    if (!photo?.size) { setError("Приложите фото вывески"); return; }
    if (!/\d/.test(String(body.get("address")))) { setError("Укажите улицу и номер дома"); return; }
    const problem = formValidationMessage(event.currentTarget);
    if (problem) { setError(problem); return; }
    Object.entries({ lat: point.lat, lng: point.lng, device_lat: device.lat, device_lng: device.lng, accuracy: device.accuracy }).forEach(([key, value]) => body.set(key, String(value)));
    body.set("photo", photo);
    setPending(true); setError("");
    try { await api(`/places/${place.id}/check`, { method: "POST", body }); done(); }
    catch (reason) { setError(errorMessage(reason)); } finally { setPending(false); }
  }
  return (
    <form noValidate onSubmit={(event) => void submit(event)} className="space-y-6" aria-label={t("Проверка адреса")}>
      <ol className={styles.steps}>
        <li>
          <b>{t("Откройте эту страницу на телефоне в пекарне")}</b>
          <p>{t("Встаньте у входа. Браузер спросит разрешение на геопозицию: она нужна один раз, чтобы сравнить её с точкой на карте.")}</p>
          <div><button type="button" className={device && !rough ? "btn-secondary" : "btn-primary"} disabled={asking} onClick={() => void locate()}>{asking ? <LoaderCircle size={18} className="animate-spin" /> : <LocateFixed size={18} />}{t(asking ? "Определяем место…" : "Я сейчас в пекарне")}</button></div>
          {device && <p role="status">{t(`Место определено с точностью ${number(Math.round(device.accuracy))} м.`)}{rough && ` ${t("Это слишком неточно. С компьютера так бывает почти всегда: попробуйте с телефона, у окна или у входа.")}`}</p>}
        </li>
        {point && <li>
          <b>{t("Подвиньте метку ко входу")}</b>
          <MapView label={t("Точка пекарни на карте")} pick={point} onPick={setPoint} me={device} />
          {far && <Notice kind="info">{t("Метка слишком далеко от вас. Поставьте её у входа, рядом с которым вы стоите.")}</Notice>}
        </li>}
        <li>
          <b>{t("Проверьте адрес")}</b>
          <div className="grid gap-4 sm:grid-cols-[1fr_2fr]">
            <Field label={t("Город")}><input className="field" name="city" required minLength={2} maxLength={100} defaultValue={place.city} /></Field>
            <Field label={t("Адрес")}><input className="field" name="address" required minLength={3} maxLength={250} placeholder={t("Улица и номер дома")} defaultValue={/\d/.test(place.address) ? place.address : ""} /></Field>
          </div>
        </li>
        <li>
          <b>{t("Сфотографируйте вывеску вместе со входом")}</b>
          <Field label={t("Фото вывески")} hint={t("Без людей и документов. После проверки мы удалим фото.")}><input className="field" name="photo" type="file" accept="image/jpeg,image/png,image/webp" /></Field>
        </li>
      </ol>
      {error && <Notice kind="error">{t(error)}</Notice>}
      <button className="btn-primary !min-h-[54px] !px-7 !text-base" disabled={pending}>{pending && <LoaderCircle size={18} className="animate-spin" />}{t(pending ? "Отправляем…" : "Отправить на проверку")}</button>
    </form>
  );
}
