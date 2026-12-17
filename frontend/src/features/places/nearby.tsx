"use client";
import dynamic from "next/dynamic";
import { useRef, useState } from "react";
import { BadgeCheck, LoaderCircle, LocateFixed, Navigation } from "lucide-react";
import { useI18n } from "@/components/language-provider";
import { Card, Empty, ErrorState, Loading, Notice } from "@/components/ui";
import { errorMessage, useApi } from "@/lib/api";
import { askPosition, distanceM, routeLinks, type LatLng, type Place, type Position } from "@/lib/places";
import styles from "./places.module.css";

const MapView = dynamic(() => import("./map-view"), { ssr: false });

export function RouteLinks({ point }: { point: LatLng }) {
  const { t } = useI18n(), links = routeLinks(point);
  return <>
    <a href={links.gis} target="_blank" rel="noreferrer"><Navigation size={17} aria-hidden="true" />{t("Маршрут в 2ГИС")}</a>
    <a href={links.google} target="_blank" rel="noreferrer">Google Maps</a>
  </>;
}

/** The address under an offer, with the way to it. Nothing is promised about an unchecked address. */
export function OfferRoute({ offer }: { offer: { lat?: number | null; lng?: number | null; address_confirmed?: boolean } }) {
  const { t } = useI18n();
  if (!offer.address_confirmed || offer.lat == null || offer.lng == null) return null;
  return <div className={styles.row}><span className={styles.ok}><BadgeCheck size={18} aria-hidden="true" />{t("Адрес подтверждён")}</span><RouteLinks point={{ lat: offer.lat, lng: offer.lng }} /></div>;
}

/** Confirmed bakeries on the map. The visitor's own place is used here and goes nowhere. */
export function Nearby({ showOffers }: { showOffers: (place: Place) => void }) {
  const { t, number } = useI18n();
  const { data, error, reload } = useApi<{ places: Place[] }>("/places/map");
  const map = useRef<HTMLDivElement>(null);
  const [me, setMe] = useState<Position | null>(null), [selected, setSelected] = useState<number | null>(null), [asking, setAsking] = useState(false), [problem, setProblem] = useState("");
  async function locate() {
    setAsking(true); setProblem("");
    try { setMe(await askPosition()); setSelected(null); } catch (reason) { setProblem(errorMessage(reason)); } finally { setAsking(false); }
  }
  if (error) return <ErrorState error={error} retry={reload} />;
  if (!data) return <Loading label={t("Загружаем карту…")} />;
  if (!data.places.length) return <Card><Empty title={t("На карте пока никого нет")} description={t("Пекарня появится здесь, когда подтвердит адрес.")} /></Card>;
  const far = (place: Place) => me ? distanceM(me, place) : null;
  const away = (metres: number) => metres < 950 ? t(`${number(Math.max(10, Math.round(metres / 10) * 10))} м от вас`) : t(`${number(metres / 1000, 1)} км от вас`);
  const places = me ? [...data.places].sort((a, b) => far(a)! - far(b)!) : data.places;
  return (
    <div className={styles.near}>
      <div className={styles.bar}>
        <button type="button" className="btn-secondary" disabled={asking} onClick={() => void locate()}>{asking ? <LoaderCircle size={18} className="animate-spin" /> : <LocateFixed size={18} />}{t(asking ? "Определяем место…" : "Рядом со мной")}</button>
        <p>{t("Ваше место остаётся на этом устройстве.")}</p>
      </div>
      {problem && <Notice kind="info">{t(problem)}</Notice>}
      <div ref={map} className={styles.anchor}><MapView label={t("Пекарни на карте")} points={data.places.map((place) => ({ id: place.id, lat: place.lat, lng: place.lng, offers: place.offers, label: `${place.business_name}, ${place.address}` }))} selected={selected} onSelect={setSelected} me={me} /></div>
      <ul className={styles.places}>
        {places.map((place) => (
          <li key={place.id} data-selected={selected === place.id}>
            <h2><button type="button" aria-pressed={selected === place.id} onClick={() => { setSelected(place.id); map.current?.scrollIntoView?.({ block: "nearest", behavior: "smooth" }); }}>{place.business_name}</button></h2>
            <p>{place.city}, {place.address}</p>
            {me && <p>{away(far(place)!)}</p>}
            <div className={styles.row}>
              {place.offers > 0 ? <button type="button" onClick={() => showOffers(place)}>{t("Предложения")}: {number(place.offers)}</button> : <span>{t("Сейчас предложений нет")}</span>}
              <RouteLinks point={place} />
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
