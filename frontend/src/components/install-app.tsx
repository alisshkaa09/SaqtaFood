"use client";

import { Smartphone } from "lucide-react";
import { useEffect, useState, useSyncExternalStore } from "react";
import { useI18n } from "./language-provider";

type InstallEvent = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> };
const noop = () => () => {};
const installed = () => matchMedia("(display-mode: standalone)").matches;
const apple = () => /iPhone|iPad/.test(navigator.userAgent);

/** Offers to put SaqtaFood on the home screen. Shown only where the browser can do it and it is not done yet. */
export function InstallApp() {
  const { t } = useI18n();
  const [offer, setOffer] = useState<InstallEvent | null>(null);
  const [steps, setSteps] = useState(false);
  const isInstalled = useSyncExternalStore(noop, () => typeof matchMedia === "function" && installed(), () => true);
  const isApple = useSyncExternalStore(noop, apple, () => false);
  useEffect(() => {
    const keep = (event: Event) => { event.preventDefault(); setOffer(event as InstallEvent); };
    const done = () => setOffer(null);
    window.addEventListener("beforeinstallprompt", keep);
    window.addEventListener("appinstalled", done);
    return () => { window.removeEventListener("beforeinstallprompt", keep); window.removeEventListener("appinstalled", done); };
  }, []);
  if (isInstalled || (!offer && !isApple)) return null;
  async function install() {
    if (!offer) { setSteps(true); return; }
    await offer.prompt();
    await offer.userChoice;
    setOffer(null);
  }
  return (
    <aside className="install-app">
      <Smartphone size={34} strokeWidth={1.6} aria-hidden="true" />
      <div><b>{t("SaqtaFood на экране телефона")}</b><p aria-live="polite">{steps ? t("Нажмите «Поделиться» внизу Safari, затем «На экран Домой».") : t("Открывается одним нажатием, как обычное приложение.")}</p></div>
      {!steps && <button type="button" className="btn-primary" onClick={() => void install()}>{t("Установить")}</button>}
    </aside>
  );
}
