"use client";

import { useI18n } from "@/components/language-provider";

import { productNavigation } from "@/lib/navigation";
import { Menu, X } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { AccountButton } from "@/features/account/account";
import { LanguageSwitcher } from "./language-switcher";
import { ThemeSwitcher } from "./theme-switcher";

/** The header takes the light or dark glass of the section passing under it. Sections opt in with data-ground="dark". */
function useGroundUnderHeader(pathname: string) {
  const [dark, setDark] = useState(false);
  useEffect(() => {
    let frame = 0;
    const read = () => {
      frame = 0;
      setDark([...document.querySelectorAll('[data-ground="dark"]')].some(section => { const box = section.getBoundingClientRect(); return box.top <= 36 && box.bottom >= 36; }));
    };
    const ask = () => { frame ||= requestAnimationFrame(read); };
    ask();
    addEventListener("scroll", ask, { passive: true }); addEventListener("saqta:ground", ask);
    return () => { cancelAnimationFrame(frame); removeEventListener("scroll", ask); removeEventListener("saqta:ground", ask); };
  }, [pathname]);
  return dark;
}

export function ProductHeader() {
  const { t } = useI18n();

  const [open, setOpen] = useState(false);
  const pathname = usePathname();
  const overDark = useGroundUnderHeader(pathname);
  return (
    <header className="public-header" data-tone={overDark ? "dark" : undefined}>
      <div className="public-header-inner">
        <Link href="/" aria-label={t("SaqtaFood — главная")}>
          {[["", "logo-day"], ["-dark", "logo-night"]].map(([file, tone]) => (
            <Image key={tone} src={`/brand/saqta-logo${file}.svg`} width={136} height={30} alt="" priority className={`${tone} w-[112px] sm:w-[136px]`} />
          ))}
        </Link>
        <nav
          id="public-navigation"
          aria-label={t("Основная навигация")}
          className={`${open ? "flex" : "hidden"} order-last w-full flex-col gap-1 rounded-2xl border border-line bg-surface p-2 lg:order-none lg:flex lg:w-auto lg:flex-row lg:items-center lg:gap-2 lg:border-0 lg:bg-transparent lg:p-0`}
        >
          {productNavigation.map((item) => (
            <Link
              key={item.href}
              href={item.href}
              aria-current={pathname === item.href ? "page" : undefined}
              onClick={() => setOpen(false)}
              className={`rounded-full px-4 py-2.5 text-[15px] font-medium transition-colors ${pathname === item.href ? "bg-tint text-accent" : "text-muted hover:bg-tint"}`}
            >
              {t(item.label)}
            </Link>
          ))}
          <div className="theme-row">{t("Тёмная тема")}<ThemeSwitcher /></div>
        </nav>
        <div className="header-actions">
          <ThemeSwitcher />
          <LanguageSwitcher />
          <AccountButton />
          <button
            type="button"
            className="rounded-full p-2 text-strong lg:hidden"
            aria-label={t(open ? "Закрыть меню" : "Открыть меню")}
            aria-controls="public-navigation"
            aria-expanded={open}
            onClick={() => setOpen((value) => !value)}
          >
            {open ? <X size={20} /> : <Menu size={20} />}
          </button>
        </div>
      </div>
    </header>
  );
}
