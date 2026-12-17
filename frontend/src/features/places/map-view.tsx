"use client";
import "maplibre-gl/dist/maplibre-gl.css";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { LngLatBounds, Map as MapLibre, Marker, NavigationControl, setWorkerUrl, type StyleSpecification } from "maplibre-gl";
import { useI18n } from "@/components/language-provider";
import { currentTheme, subscribeTheme, type Theme } from "@/lib/theme";
import type { LatLng } from "@/lib/places";
import styles from "./places.module.css";

/* Free OpenStreetMap tiles without a key. Another map (2GIS, Google) would replace this file only. */
const TILES = "https://tiles.openfreemap.org/styles/";
const ASTANA: [number, number] = [71.4305, 51.1283];
// Copied from the package by scripts/copy-docs.mjs: the security policy allows workers from our own address only.
setWorkerUrl("/map/maplibre-gl-worker.mjs");

/** The ready dark map is black on black: our greens, with streets and names a person can read. */
const NIGHT: [RegExp, string][] = [
  [/^(background|landcover_ice|landcover_glacier|road_area_pier|road_pier|.*dashline)/, "#10261e"], [/^landuse_residential/, "#132c23"], [/^(landcover_wood|landuse_park)/, "#17382b"],
  [/^water/, "#0b3440"], [/^building/, "#1c3c31"], [/casing$/, "#0c1d17"], [/^(highway_major|highway_motorway)/, "#3f6657"], [/^(highway|aeroway|railway)/, "#2a4b3f"], [/^boundary/, "#41685a"],
];
function paintNight(style: StyleSpecification) {
  for (const layer of style.layers) {
    const paint = layer.paint as Record<string, unknown> | undefined, color = NIGHT.find(([id]) => id.test(layer.id))?.[1];
    if (!paint) continue;
    if (layer.type === "symbol") { if ("text-color" in paint) { paint["text-color"] = "#b9cfc4"; paint["text-halo-color"] = "#0b1f18"; paint["text-halo-width"] = 1.2; } }
    else if (color) { paint[`${layer.type}-color`] = color; delete paint["fill-outline-color"]; }
  }
}

/** Local names instead of Latin transcription, and house numbers: a bakery is looked for by its building. */
async function loadStyle(theme: Theme, language: string, signal: AbortSignal): Promise<StyleSpecification> {
  const response = await fetch(TILES + (theme === "dark" ? "dark" : "bright"), { signal });
  if (!response.ok) throw new Error("map style");
  const style = await response.json() as StyleSpecification;
  const name = ["coalesce", ["get", `name:${language}`], ["get", "name"]];
  for (const layer of style.layers) {
    if (layer.type === "symbol" && JSON.stringify(layer.layout?.["text-field"] ?? "").includes("name")) layer.layout!["text-field"] = name as never;
  }
  if (theme === "dark") paintNight(style);
  style.layers.push({
    id: "house-numbers", type: "symbol", source: "openmaptiles", "source-layer": "housenumber", minzoom: 16.5,
    layout: { "text-field": ["get", "housenumber"], "text-font": ["Noto Sans Regular"], "text-size": 12 },
    paint: theme === "dark" ? { "text-color": "#a9bdb4", "text-halo-color": "#0b1f18", "text-halo-width": 1 } : { "text-color": "#5d6b64", "text-halo-color": "#ffffff", "text-halo-width": 1.2 },
  });
  return style;
}

export type MapPoint = LatLng & { id: number; label: string; offers: number };
type Props = {
  label: string;
  points?: MapPoint[];
  selected?: number | null;
  onSelect?: (id: number) => void;
  /** With onPick the map sets one point by a tap or by dragging. */
  pick?: LatLng | null;
  onPick?: (point: LatLng) => void;
  me?: LatLng | null;
};

export default function MapView({ label, points, selected, onSelect, pick, onPick, me }: Props) {
  const { t, language } = useI18n();
  const theme = useSyncExternalStore(subscribeTheme, currentTheme, () => "light" as Theme);
  const box = useRef<HTMLDivElement>(null), map = useRef<MapLibre | null>(null);
  const [ready, setReady] = useState(false), [failed, setFailed] = useState(false);
  const handlers = useRef({ onSelect, onPick });
  useEffect(() => { handlers.current = { onSelect, onPick }; });

  useEffect(() => {
    const abort = new AbortController();
    loadStyle(theme, language, abort.signal).then((style) => {
      if (abort.signal.aborted || !box.current) return;
      if (map.current) { map.current.setStyle(style); return; }
      const created = new MapLibre({
        container: box.current, style, center: ASTANA, zoom: 11, maxZoom: 19, minZoom: 3, dragRotate: false, pitchWithRotate: false,
        // One finger scrolls the page, two fingers move the map.
        cooperativeGestures: true,
        locale: {
          "CooperativeGesturesHandler.WindowsHelpText": t("Чтобы приблизить карту, держите Ctrl и крутите колёсико"), "CooperativeGesturesHandler.MacHelpText": t("Чтобы приблизить карту, держите ⌘ и крутите колёсико"),
          "CooperativeGesturesHandler.MobileHelpText": t("Двигайте карту двумя пальцами"), "NavigationControl.ZoomIn": t("Приблизить"), "NavigationControl.ZoomOut": t("Отдалить"),
          "AttributionControl.ToggleAttribution": t("Авторы карты"), "Map.Title": label,
        },
      });
      created.touchZoomRotate.disableRotation();
      created.addControl(new NavigationControl({ showCompass: false }), "top-right");
      created.on("click", (event) => handlers.current.onPick?.({ lat: event.lngLat.lat, lng: event.lngLat.lng }));
      map.current = created;
      setReady(true);
    }).catch((reason) => { if (!abort.signal.aborted) { console.warn("map", reason); setFailed(!map.current); } });
    return () => abort.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the names of the buttons do not need a new map
  }, [theme, language]);
  useEffect(() => () => { map.current?.remove(); map.current = null; }, []);

  // All bakeries, and the whole list in view.
  const shown = JSON.stringify(points ?? []);
  useEffect(() => {
    const view = map.current, list = JSON.parse(shown) as MapPoint[];
    if (!ready || !view || !list.length) return;
    const markers = list.map((point) => {
      const element = document.createElement("button");
      element.type = "button"; element.className = styles.pin; element.dataset.id = String(point.id); element.dataset.offers = String(point.offers > 0);
      element.setAttribute("aria-label", point.label);
      element.innerHTML = "<i><b></b></i>";
      element.querySelector("b")!.textContent = point.offers ? String(point.offers) : "";
      element.addEventListener("click", (event) => { event.stopPropagation(); handlers.current.onSelect?.(point.id); });
      return new Marker({ element, anchor: "bottom" }).setLngLat([point.lng, point.lat]).addTo(view);
    });
    const bounds = list.reduce((all, point) => all.extend([point.lng, point.lat]), new LngLatBounds());
    view.fitBounds(bounds, { padding: 70, maxZoom: 15, animate: false });
    return () => markers.forEach((marker) => marker.remove());
  }, [ready, shown]);
  useEffect(() => {
    box.current?.querySelectorAll<HTMLElement>(`.${styles.pin}`).forEach((pin) => { pin.dataset.selected = String(pin.dataset.id === String(selected)); });
    const point = (JSON.parse(shown) as MapPoint[]).find((item) => item.id === selected);
    if (ready && point) map.current?.easeTo({ center: [point.lng, point.lat], zoom: Math.max(map.current.getZoom(), 14), duration: 500 });
  }, [ready, selected, shown]);

  const picking = Boolean(onPick), pickMarker = useRef<Marker | null>(null);
  useEffect(() => {
    if (!ready || !map.current || !picking) return;
    if (!pick) { pickMarker.current?.remove(); pickMarker.current = null; return; }
    if (!pickMarker.current) {
      const element = document.createElement("div");
      element.className = styles.pin; element.dataset.selected = "true"; element.innerHTML = "<i></i>";
      const marker = pickMarker.current = new Marker({ element, anchor: "bottom", draggable: true }).setLngLat([pick.lng, pick.lat]).addTo(map.current);
      marker.on("dragend", () => { const { lat, lng } = marker.getLngLat(); handlers.current.onPick?.({ lat, lng }); });
      map.current.jumpTo({ center: [pick.lng, pick.lat], zoom: 17.5 });
    } else pickMarker.current.setLngLat([pick.lng, pick.lat]);
  }, [ready, picking, pick]);

  useEffect(() => {
    if (!ready || !map.current || !me) return;
    const element = document.createElement("div");
    element.className = styles.me;
    const marker = new Marker({ element }).setLngLat([me.lng, me.lat]).addTo(map.current);
    if (!picking) map.current.easeTo({ center: [me.lng, me.lat], zoom: 13.5, duration: 500 });
    return () => { marker.remove(); };
  }, [ready, me, picking]);

  return (
    <div className={styles.map} role="region" aria-label={label} data-picking={picking}>
      <div ref={box} />
      {failed ? <p>{t("Карта не загрузилась. Адреса есть в списке.")}</p> : !ready && <p role="status">{t("Загружаем карту…")}</p>}
    </div>
  );
}
