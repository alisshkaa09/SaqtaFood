export type Place = { id: number; business_name: string; name: string; address: string; city: string; lat: number; lng: number; offers: number };
export type LatLng = { lat: number; lng: number };
/** The same limits as on the server, so a person learns about a problem before sending. */
export const MAX_DISTANCE_M = 200, MAX_ACCURACY_M = 200;

export function distanceM(a: LatLng, b: LatLng) {
  const rad = Math.PI / 180;
  const h = Math.sin((b.lat - a.lat) * rad / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin((b.lng - a.lng) * rad / 2) ** 2;
  return 2 * 6_371_000 * Math.asin(Math.sqrt(Math.min(1, h)));
}

/** Ordinary links: they open the app on a phone and need no key. 2GIS wants longitude first. */
export const routeLinks = ({ lat, lng }: LatLng) => ({
  gis: `https://2gis.kz/directions/points/${encodeURIComponent(`|${lng},${lat}`)}`,
  google: `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}`,
});
export const spotLinks = ({ lat, lng }: LatLng) => ({
  gis: `https://2gis.kz/geo/${encodeURIComponent(`${lng},${lat}`)}`,
  google: `https://www.google.com/maps/search/?api=1&query=${lat},${lng}`,
});

export type Position = LatLng & { accuracy: number };
/** Asks the browser once. The visitor's answer and position stay on this device unless a form sends them. */
export function askPosition(): Promise<Position> {
  return new Promise((resolve, reject) => {
    if (!("geolocation" in navigator)) { reject(new Error("Этот браузер не умеет определять место")); return; }
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => resolve({ lat: coords.latitude, lng: coords.longitude, accuracy: coords.accuracy }),
      (problem) => reject(new Error(problem.code === 1
        ? "Доступ к месту запрещён. Разрешите геопозицию для этого сайта в настройках браузера и нажмите ещё раз."
        : "Не получилось определить место. Включите геопозицию на телефоне и попробуйте снова.")),
      { enableHighAccuracy: true, timeout: 20_000, maximumAge: 0 },
    );
  });
}
