"use client";

import type { ReactNode } from "react";
import { useI18n } from "./language-provider";

export function ProductIntro({ title, description, action }: { title: string; description: string; action?: ReactNode }) {
  const { t } = useI18n();
  return <header className="product-head"><div><h1>{t(title)}</h1><p>{t(description)}</p></div>{action}</header>;
}
