"use client";
import { useId, useState, type FormEvent } from "react";
import Image from "next/image";
import Link from "next/link";
import { ArrowUpRight, ChevronDown, Clock3, HeartHandshake, MapPin, Plus, Search, SlidersHorizontal, X } from "lucide-react";
import { PastryImage } from "@/components/pastry-image";
import { pastryKindFor } from "@/lib/pastry-kind";
import { ProductIntro } from "@/components/product-intro";
import { LegalConsent } from "@/components/legal-consent";
import { useI18n } from "@/components/language-provider";
import {
  Card,
  Empty,
  ErrorState,
  Field,
  Loading,
  Modal,
  Notice,
} from "@/components/ui";
import {
  API_URL,
  api,
  errorMessage,
  patch,
  post,
  query,
  useApi,
} from "@/lib/api";
import { formValidationMessage } from "@/lib/validation";
import { useAccount } from "@/features/account/account";
import { OrderFeedback, SellerLine, SellerReviews, type OrderFeedbackData, type SellerTrust } from "./feedback";
import type { Location } from "@/types/api";
import { Nearby, OfferRoute } from "@/features/places/nearby";
import { ALLERGENS, AllergenPicker, AllergenSummary } from "@/features/save/allergens";
const ALLERGEN_LABELS = Object.fromEntries(ALLERGENS) as Record<string, string>;

const CATEGORIES = ["Хлеб", "Выпечка", "Торты и десерты", "Готовая еда", "Молочные продукты", "Овощи и фрукты", "Другое"];
const UNITS = ["шт.", "кг", "г", "порция", "упаковка"];
/** Value for <input type="datetime-local"> in the visitor's local time. */
function localInput(date: Date) {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}
function at(base: Date, days: number, hours: number, minutes = 0) {
  const d = new Date(base);
  d.setDate(d.getDate() + days);
  d.setHours(hours, minutes, 0, 0);
  return d;
}
/** Quick pickup windows. Expiry defaults to the end of the pickup day. */
export function pickupPreset(kind: "tonight" | "soon" | "morning", now = new Date()) {
  const roundUp = new Date(now);
  roundUp.setMinutes(Math.ceil((now.getMinutes() + 1) / 15) * 15, 0, 0);
  if (kind === "morning") return { start: at(now, 1, 8), end: at(now, 1, 11), expiry: at(now, 1, 23, 59) };
  const closing = at(now, 0, 21);
  const end = kind === "tonight" && closing.getTime() - roundUp.getTime() >= 3600_000
    ? closing
    : new Date(roundUp.getTime() + 2 * 3600_000);
  const sameDay = end.toDateString() === now.toDateString();
  return { start: roundUp, end, expiry: sameDay ? at(now, 0, 23, 59) : at(end, 0, 23, 59) };
}

type Offer = {
  id: number;
  product_name: string;
  business_name: string;
  category: string;
  unit: string;
  available_quantity: number;
  quantity: number;
  original_price_kzt: number | null;
  discounted_price_kzt: number;
  description: string;
  ingredients?: string;
  allergens?: string[] | null;
  pickup_start: string;
  pickup_deadline: string;
  expires_at: string | null;
  address: string;
  city: string;
  bulk_available: boolean;
  terms: "discounted" | "free" | "negotiated";
  photo_url: string | null;
  status: string;
  seller?: SellerTrust;
  location_id?: number;
  lat?: number | null;
  lng?: number | null;
  address_confirmed?: boolean;
};
type Order = OrderFeedbackData & {
  id: number;
  status: string;
  kind: string;
  customer_name: string;
  customer_phone: string | null;
  consent_given_at: string | null;
  pickup_code?: string | null;
  total_kzt: number;
  beneficiaries: number | null;
  logistics: string;
  items: {
    id: number;
    product_name: string;
    quantity: number;
    pickup_deadline: string;
    location_name: string;
    terms?: string;
    price_agreed?: boolean;
  }[];
  events: { status: string; created_at: string }[];
};
const statusLabel: Record<string, string> = {
  pending: "Ожидает подтверждения",
  reserved: "Зарезервирован",
  collected: "Выдан",
  cancelled: "Отменён",
  active: "Активно",
  inactive: "Неактивно",
  expired: "Время истекло",
};
type OfferSort = "default" | "price" | "discount" | "pickup";
type OrderFilter = "all" | "active" | "collected" | "cancelled";
const orderFilters: { value: OrderFilter; label: string }[] = [
  { value: "all", label: "Все заявки" },
  { value: "active", label: "В работе" },
  { value: "collected", label: "Выданные" },
  { value: "cancelled", label: "Отменённые" },
];
function discountPercent(offer: Offer) {
  return offer.terms !== "negotiated" && offer.original_price_kzt && offer.original_price_kzt > 0
    ? (1 - offer.discounted_price_kzt / offer.original_price_kzt) * 100
    : -1;
}
function matchesOrderFilter(order: Order, filter: OrderFilter) {
  return filter === "all" || (filter === "active" ? ["pending", "reserved"].includes(order.status) : order.status === filter);
}
export default function Marketplace() {
  const { account } = useAccount();
  return <MarketplaceContent key={account?.user.id ?? "anonymous"} />;
}

function MarketplaceContent() {
  const { t, money, pickupTime, number } = useI18n();
  const { account, open } = useAccount();
  const [view, setView] = useState<"offers" | "map" | "orders" | "manage">("offers");
  const [place, setPlace] = useState<{ id: number; name: string } | null>(null);
  const [search, setSearch] = useState(""),
    [category, setCategory] = useState(""),
    [city, setCity] = useState(""),
    [price, setPrice] = useState(""),
    [discount, setDiscount] = useState(""),
    [charity, setCharity] = useState(false);
  const [sort, setSort] = useState<OfferSort>("default");
  const [onlyFree, setOnlyFree] = useState(false);
  const [pickupNow, setPickupNow] = useState<number | null>(null);
  const [orderFilter, setOrderFilter] = useState<OrderFilter>("all");
  const [agreedPrices, setAgreedPrices] = useState<Record<number, string>>({});
  const [pickupCodes, setPickupCodes] = useState<Record<number, string>>({});
  const [selected, setSelected] = useState<Offer | null>(null),
    [publish, setPublish] = useState(false),
    [editing, setEditing] = useState<Offer | null>(null),
    [pending, setPending] = useState(false),
    [error, setError] = useState(""),
    [notice, setNotice] = useState("");
  const offers = useApi<Offer[]>(
    view === "manage"
      ? "/market/my-listings"
      : "/market/listings" +
          query({
            search,
            category,
            city,
            max_price: price ? Number(price) : undefined,
            min_discount: discount ? Number(discount) : undefined,
            charity: charity ? "true" : undefined,
          }),
  );
  const orders = useApi<Order[]>(
    view === "orders" && account ? "/market/orders" : null,
  );
  const catalog = useApi<Offer[]>("/market/listings");
  const market = useApi<{ open: boolean }>("/market/status");
  const visibleOffers = (offers.data ?? []).filter((offer) => view !== "offers" || (
    (!place || offer.location_id === place.id) &&
    (!onlyFree || offer.terms === "free") &&
    (pickupNow === null || (new Date(offer.pickup_start).getTime() <= pickupNow && new Date(offer.pickup_deadline).getTime() > pickupNow))
  )).sort((left, right) => {
    if (sort === "price") {
      if (left.terms === "negotiated") return right.terms === "negotiated" ? 0 : 1;
      if (right.terms === "negotiated") return -1;
      return left.discounted_price_kzt - right.discounted_price_kzt;
    }
    if (sort === "discount") return discountPercent(right) - discountPercent(left);
    if (sort === "pickup") return new Date(left.pickup_deadline).getTime() - new Date(right.pickup_deadline).getTime();
    return 0;
  });
  const visibleOrders = (orders.data ?? []).filter((order) => matchesOrderFilter(order, orderFilter));
  function reload() {
    offers.reload();
    orders.reload();
    catalog.reload();
  }
  function protectedView(next: "orders" | "manage") {
    if (!account) {
      open();
      return;
    }
    setView(next);
    setError("");
  }
  async function action(id: number, kind: string) {
    if (kind === "collect" && !/^[0-9]{6}$/.test(pickupCodes[id] ?? "")) {
      setError("Укажите шестизначный код получения");
      return;
    }
    setPending(true);
    setError("");
    try {
      await post(
        `/market/orders/${id}/${kind}`,
        kind === "collect"
          ? { pickup_code: pickupCodes[id] }
          : kind === "approve" &&
          agreedPrices[id] !== undefined &&
          agreedPrices[id] !== ""
          ? { agreed_price_kzt: Number(agreedPrices[id]) }
          : {},
      );
      setPickupCodes((current) => {
        const next = { ...current };
        delete next[id];
        return next;
      });
      reload();
    } catch (reason) {
      setError(errorMessage(reason));
    } finally {
      setPending(false);
    }
  }
  async function toggle(offer: Offer) {
    setPending(true);
    setError("");
    try {
      await patch(`/market/listings/${offer.id}`, {
        status: offer.status === "active" ? "inactive" : "active",
      });
      reload();
    } catch (reason) {
      setError(errorMessage(reason));
    } finally {
      setPending(false);
    }
  }
  return (
    <div className="space-y-7">
      <ProductIntro
        title={t("Хорошая еда. Новая возможность.")}
        description={t(
          "Выбирайте продукты поблизости и забирайте в удобное время.",
        )}
        action={
          <button
            className="btn-primary"
            onClick={() => {
              if (!account) {
                open();
                return;
              }
              setPublish(true);
            }}
          >
            <Plus size={17} />
            {t("Разместить продукты")}
          </button>
        }
      />
      <div className="workspace-toolbar">
        <div className="workspace-segments">
          {(
            [
              "offers",
              "map",
              "orders",
              ...(account?.user.role === "business" ? ["manage"] : []),
            ] as const
          ).map((item) => (
            <button
              key={item}
              aria-pressed={view === item}
              className={view === item ? "btn-primary" : "btn-secondary"}
              onClick={() =>
                item === "offers" || item === "map"
                  ? setView(item)
                  : protectedView(item as "orders" | "manage")
              }
            >
              {t(
                item === "offers"
                  ? "Предложения"
                  : item === "map"
                    ? "На карте"
                  : item === "orders"
                    ? "Мои заявки"
                    : "Мои предложения",
              )}
            </button>
          ))}
        </div>
        <button
          className="workspace-charity"
          aria-pressed={charity}
          onClick={() => {
            setCharity(!charity);
            setView("offers");
          }}
        >
          <HeartHandshake size={20} />
          {t("Для благотворительности")}
        </button>
      </div>
      {market.data && !market.data.open && view === "offers" && <p className="save-soon"><b>{t("Save скоро откроется")}</b>{t("Мы подключаем первые пекарни. Пока здесь можно посмотреть, как всё будет работать.")}</p>}
      {notice && <Notice kind="success">{t(notice)}</Notice>}
      {error && <Notice kind="error">{t(error)}</Notice>}
      {view === "offers" && (
        <div className="save-filters">
          <Field label={t("Поиск")}>
            <div className="relative">
              <Search
                size={20}
                className="absolute left-5 top-[19px] text-muted"
              />
              <input
                className="field !min-h-[58px] !rounded-full !pl-13 !text-[17px]"
                value={search}
                maxLength={120}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={t("Название продукта")}
              />
            </div>
          </Field>
          <details className="smooth-details">
            <summary><SlidersHorizontal size={18} aria-hidden="true" />{t("Фильтры")}<ChevronDown size={18} className="turn" aria-hidden="true" /></summary>
            <div className="save-filter-grid">
          <Field label={t("Категория")}>
            <select
              className="field"
              value={category}
              onChange={(e) => setCategory(e.target.value)}
            >
              <option value="">{t("Все категории")}</option>
              {Array.from(new Set(catalog.data?.map((o) => o.category))).map(
                (value) => (
                  <option key={value}>{t(value)}</option>
                ),
              )}
            </select>
          </Field>
          <Field label={t("Город")}>
            <input
              value={city}
              onChange={(e) => setCity(e.target.value)}
              className="field"
              maxLength={100}
              placeholder={t("Любой город")}
            />
          </Field>
          <Field label={t("Цена до, ₸")}>
            <input
              type="number"
              min="0"
              value={price}
              onChange={(e) => setPrice(e.target.value)}
              className="field"
            />
          </Field>
          <Field label={t("Скидка от")}>
            <select
              className="field"
              value={discount}
              onChange={(e) => setDiscount(e.target.value)}
            >
              <option value="">{t("Любая")}</option>
              {[10, 25, 50, 75].map((n) => (
                <option key={n} value={n}>
                  {n}%
                </option>
              ))}
            </select>
          </Field>
          <button
            className="btn-secondary"
            onClick={() => {
              setSearch("");
              setCategory("");
              setCity("");
              setPrice("");
              setDiscount("");
              setCharity(false);
              setOnlyFree(false);
              setPickupNow(null);
              setPlace(null);
            }}
          >
            {t("Сбросить фильтры")}
          </button>
            </div>
          </details>
        </div>
      )}
      {view === "map" && <Nearby showOffers={(next) => { setPlace({ id: next.id, name: next.business_name }); setView("offers"); }} />}
      {view !== "orders" && view !== "map" && (
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="space-y-3">
            {view === "offers" && <div role="group" aria-label={t("Быстрые фильтры предложений")} className="flex flex-wrap gap-2">
              {[
                { label: "Бесплатно", active: onlyFree, toggle: () => setOnlyFree((current) => !current) },
                { label: "Скидка от 50%", active: discount === "50", toggle: () => setDiscount((current) => current === "50" ? "" : "50") },
                { label: "Можно забрать сейчас", active: pickupNow !== null, toggle: () => setPickupNow((current) => current === null ? Date.now() : null) },
              ].map((filter) => <button key={filter.label} type="button" aria-pressed={filter.active} onClick={filter.toggle} className={filter.active ? "btn-primary !px-3 !py-2 !text-sm" : "btn-secondary !px-3 !py-2 !text-sm"}>{t(filter.label)}</button>)}
              {place && <button type="button" className="btn-primary !px-3 !py-2 !text-sm" aria-label={`${place.name}: ${t("убрать фильтр")}`} onClick={() => setPlace(null)}>{place.name} <X size={15} aria-hidden="true" /></button>}
            </div>}
            {!offers.loading && !offers.error && <p role="status" className="text-sm text-muted">{t("Найдено предложений")}: {number(visibleOffers.length)}</p>}
          </div>
          <div className="flex flex-wrap items-end gap-3">
            <Field label={t("Сортировка предложений")}>
              <select className="field" value={sort} onChange={(event) => setSort(event.target.value as OfferSort)}>
                <option value="default">{t("По умолчанию")}</option>
                <option value="price">{t("Сначала дешевле")}</option>
                <option value="discount">{t("Сначала большая скидка")}</option>
                <option value="pickup">{t("Скоро закончится выдача")}</option>
              </select>
            </Field>
            <button type="button" className="btn-secondary" disabled={offers.loading} onClick={() => { if (pickupNow !== null) setPickupNow(Date.now()); offers.reload(); catalog.reload(); }}>{t("Обновить предложения")}</button>
          </div>
        </div>
      )}
      {view === "orders" && !orders.loading && !orders.error && orders.data && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div role="group" aria-label={t("Фильтр статуса заявок")} className="flex flex-wrap gap-2">
            {orderFilters.map((filter) => <button key={filter.value} type="button" aria-label={t(filter.label)} aria-pressed={orderFilter === filter.value} className={orderFilter === filter.value ? "btn-primary" : "btn-secondary"} onClick={() => setOrderFilter(filter.value)}>
              {t(filter.label)} <span className="rounded-full bg-black/5 px-2 py-0.5 text-sm">{number(orders.data!.filter((order) => matchesOrderFilter(order, filter.value)).length)}</span>
            </button>)}
          </div>
          <button type="button" className="btn-secondary" onClick={orders.reload}>{t("Обновить заявки")}</button>
        </div>
      )}
      {view === "map" ? null : view !== "orders" ? (
        offers.error ? (
          <ErrorState error={offers.error} retry={offers.reload} />
        ) : offers.loading ? (
          <Loading label={t("Загружаем предложения…")} />
        ) : visibleOffers.length ? (
          <div className="save-shelf">
            {visibleOffers.map((offer) => (
              <article key={offer.id} className="save-offer" data-kind={pastryKindFor(offer.product_name) ?? "other"}>
                <div className="save-offer-photo">
                  {offer.photo_url
                    ? <Image unoptimized src={API_URL + offer.photo_url} alt={offer.product_name} fill className="object-cover" />
                    : <PastryImage name={offer.product_name} size={210} />}
                  <span className="save-offer-deal">
                    {view === "manage" && offer.status !== "active"
                      ? t(statusLabel[offer.status])
                      : offer.terms === "discounted" && offer.original_price_kzt !== null && offer.original_price_kzt > offer.discounted_price_kzt
                        ? `−${Math.round((1 - offer.discounted_price_kzt / offer.original_price_kzt) * 100)}%`
                        : t(offer.terms === "free" ? "Бесплатно" : offer.terms === "negotiated" ? "По согласованию" : "Доступно")}
                  </span>
                  {offer.bulk_available && <HeartHandshake size={26} className="save-offer-charity" aria-label={t("Можно для благотворительности")} />}
                </div>
                <div className="save-offer-body">
                  <h2>{offer.product_name}</h2>
                  <p>{offer.business_name} · {t(offer.category)}</p>
                  {offer.seller && (offer.seller.reviews > 0 || offer.seller.confirmed_complaints > 0) && <SellerLine trust={offer.seller} />}
                  <ul>
                    <li><Clock3 size={17} aria-hidden="true" />{t("Забрать до")} {pickupTime(offer.pickup_deadline)}</li>
                    <li><MapPin size={17} aria-hidden="true" />{offer.city}, {offer.address}</li>
                  </ul>
                  {offer.allergens && offer.allergens.length > 0 && (
                    <p className="flex flex-wrap gap-1.5">
                      {offer.allergens.slice(0, 4).map((code) => <span key={code} className="allergen-tag">{t(ALLERGEN_LABELS[code] ?? code)}</span>)}
                    </p>
                  )}
                  <div className="save-offer-foot">
                    <p className="save-offer-price">
                      {t(offer.terms === "free" ? "Бесплатно" : offer.terms === "negotiated" ? "По согласованию" : money(offer.discounted_price_kzt))}
                      {offer.terms !== "negotiated" && offer.original_price_kzt !== null && offer.original_price_kzt > offer.discounted_price_kzt && <s>{money(offer.original_price_kzt)}</s>}
                    </p>
                    <p>{offer.available_quantity} {t(offer.unit)} · {t(view === "manage" ? statusLabel[offer.status] : "В наличии")}</p>
                    {/* The button covers the whole card, so any place on it opens the offer. */}
                    <button className="save-offer-open" aria-label={t("Открыть предложение")} onClick={() => setSelected(offer)}><ArrowUpRight size={22} aria-hidden="true" /></button>
                  </div>
                  {view === "manage" && (
                    <div className="save-offer-manage">
                      <button onClick={() => setEditing(offer)}>{t("Изменить")}</button>
                      {offer.status !== "expired" && <button disabled={pending} onClick={() => void toggle(offer)}>{t(offer.status === "active" ? "Снять с публикации" : "Опубликовать")}</button>}
                    </div>
                  )}
                </div>
              </article>
            ))}
          </div>
        ) : (
          <Card>
            <Empty
              title={t("Пока нет подходящих предложений")}
              description={t(
                "Попробуйте другие фильтры или разместите продукты своего бизнеса.",
              )}
            />
          </Card>
        )
      ) : orders.error ? (
        <ErrorState error={orders.error} retry={orders.reload} />
      ) : orders.loading ? (
        <Loading />
      ) : visibleOrders.length ? (
        <div className="space-y-4">
          {visibleOrders.map((order) => (
            <article key={order.id} className="save-order" data-status={order.status}>
              <div className="save-order-top">
                <PastryImage name={order.items[0]?.product_name ?? ""} size={104} />
                <div>
                  <p className="save-order-meta">{t("Заявка")} №{order.id}<span data-tone={order.status}>{t(statusLabel[order.status])}</span></p>
                  {/* The seller looks for a person, the buyer for the food. */}
                  <h2>{order.seller || !order.items.length ? order.customer_name : order.items.map((item) => `${item.product_name} × ${item.quantity}`).join(", ")}</h2>
                  {order.items.map((item) => (
                    <p key={item.id}>{order.seller && <>{item.product_name} × {item.quantity} · </>}{item.location_name} · {t("до")} {pickupTime(item.pickup_deadline)}</p>
                  ))}
                  {order.customer_phone && <p>{t("Телефон покупателя")}: {order.customer_phone}</p>}
                  {order.kind === "bulk" && <p>{t("Получателей")}: {order.beneficiaries ?? "—"}{order.logistics && <> · {order.logistics}</>}</p>}
                </div>
                {!order.seller && order.pickup_code && ["pending", "reserved"].includes(order.status) && (
                  <p className="save-order-code"><span>{t("Код получения")}</span><strong>{order.pickup_code}</strong></p>
                )}
              </div>
              {order.seller &&
                order.status === "pending" &&
                order.items.some((item) => item.terms === "negotiated") && (
                  <Field label={t("Согласованная цена за единицу, ₸")}>
                    <input
                      className="field"
                      type="number"
                      min={0}
                      max={10000000}
                      value={agreedPrices[order.id] ?? ""}
                      onChange={(event) =>
                        setAgreedPrices((current) => ({
                          ...current,
                          [order.id]: event.target.value,
                        }))
                      }
                    />
                  </Field>
                )}
              {order.seller && order.status === "reserved" && (
                <div className="max-w-xs">
                  <Field label={t("Код получения покупателя")} hint={t("6 цифр, которые сообщил покупатель.")}>
                    <input
                      type="text"
                      inputMode="numeric"
                      autoComplete="off"
                      pattern="[0-9]{6}"
                      maxLength={6}
                      required
                      className="field font-mono tracking-widest"
                      disabled={pending}
                      value={pickupCodes[order.id] ?? ""}
                      onChange={(event) => setPickupCodes((current) => ({ ...current, [order.id]: event.target.value }))}
                    />
                  </Field>
                </div>
              )}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <strong className="save-offer-price">
                  {order.items.some(
                    (item) => item.terms === "negotiated" && !item.price_agreed,
                  )
                    ? t("По согласованию")
                    : money(order.total_kzt)}
                </strong>
                {["pending", "reserved"].includes(order.status) && (
                  <div className="flex flex-wrap gap-2">
                    <button
                      className="btn-secondary"
                      disabled={pending}
                      onClick={() => void action(order.id, "cancel")}
                    >
                      {t("Отменить")}
                    </button>
                    {order.seller && (
                      <button
                        className="btn-primary"
                        disabled={pending}
                        onClick={() =>
                          void action(
                            order.id,
                            order.status === "pending" ? "approve" : "collect",
                          )
                        }
                      >
                        {t(
                          order.status === "pending"
                            ? "Подтвердить заявку"
                            : "Подтвердить выдачу",
                        )}
                      </button>
                    )}
                  </div>
                )}
              </div>
              <OrderFeedback order={order} reload={reload} />
              <details className="smooth-details save-order-history">
                <summary>{t("История заявки")}<ChevronDown size={17} className="turn" aria-hidden="true" /></summary>
                {order.events.map((event, i) => (
                  <p key={i} className="mt-2">
                    {pickupTime(event.created_at)} ·{" "}
                    {t(statusLabel[event.status] || event.status)}
                  </p>
                ))}
              </details>
            </article>
          ))}
        </div>
      ) : (
        <Card>
          <Empty
            title={t(orderFilter === "all" ? "Заявок пока нет" : "В этом статусе заявок нет")}
            description={t(
              orderFilter === "all" ? "Выберите продукты на витрине, чтобы оформить первую заявку." : "Выберите другой статус, чтобы увидеть остальные заявки.",
            )}
          />
        </Card>
      )}
      {selected && (
        <Reservation
          offer={selected}
          close={() => setSelected(null)}
          done={() => {
            setSelected(null);
            setNotice(
              "Заявка сохранена. Статус доступен в разделе «Мои заявки».",
            );
            reload();
          }}
        />
      )}
      {publish && (
        <Modal
          title={t("Разместить продукты")}
          onClose={() => setPublish(false)}
        >
          {account?.user.role === "business" ? (
            <Publish
              close={() => {
                setPublish(false);
                setView("manage");
                reload();
              }}
            />
          ) : (
            <div className="space-y-5">
              <p className="text-base leading-relaxed">{t("Продавать в Save могут проверенные организации. Отправьте заявку: нужны название, БИН или ИИН и телефон.")}</p>
              <Link href="/account" className="btn-primary">{t("Перейти к заявке")}</Link>
            </div>
          )}
        </Modal>
      )}
      {editing && (
        <EditOffer
          offer={editing}
          close={() => setEditing(null)}
          done={() => {
            setEditing(null);
            reload();
          }}
        />
      )}
    </div>
  );
}
function Reservation({
  offer,
  close,
  done,
}: {
  offer: Offer;
  close: () => void;
  done: () => void;
}) {
  const { t, money, pickupTime, number } = useI18n();
  const quantityId = useId();
  const { account, open } = useAccount();
  const [bulk, setBulk] = useState(offer.terms === "negotiated"),
    [quantity, setQuantity] = useState(1),
    [error, setError] = useState(""),
    [pending, setPending] = useState(false);
  const [requestKey] = useState(() => crypto.randomUUID());
  // The server accepts at most 20 pieces in an ordinary order; organizations ask for more through a request.
  const most = bulk ? offer.available_quantity : Math.min(20, offer.available_quantity);
  const validQuantity = Number.isInteger(quantity) && quantity >= 1 && quantity <= most;
  const savings = validQuantity && offer.terms !== "negotiated" && offer.original_price_kzt !== null
    ? Math.max(0, offer.original_price_kzt - offer.discounted_price_kzt) * quantity
    : 0;
  function changeQuantity(amount: number) {
    setQuantity((current) => Math.min(most, Math.max(1, (Number.isFinite(current) ? Math.trunc(current) : 1) + amount)));
  }
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    if (!String(data.get("customer_phone") || "").trim()) {
      setError("Укажите телефон Казахстана в формате +7XXXXXXXXXX");
      return;
    }
    if (data.get("consent") !== "on") {
      setError("Подтвердите согласие на обработку персональных данных");
      return;
    }
    const problem = formValidationMessage(e.currentTarget);
    if (problem) {
      setError(problem);
      return;
    }
    if (!account) {
      open();
      return;
    }
    setPending(true);
    setError("");
    try {
      await post("/market/orders", {
        listing_id: offer.id,
        quantity,
        customer_name: String(data.get("name")),
        customer_phone: String(data.get("customer_phone")).trim(),
        consent: data.get("consent") === "on",
        kind: bulk ? "bulk" : "individual",
        beneficiaries:
          bulk && data.get("beneficiaries")
            ? Number(data.get("beneficiaries"))
            : null,
        logistics: bulk ? String(data.get("logistics") || "") : "",
        idempotency_key: requestKey,
        seen_price_kzt: offer.discounted_price_kzt,
        seen_allergens: offer.allergens ?? null,
      });
      done();
    } catch (reason) {
      setError(errorMessage(reason));
    } finally {
      setPending(false);
    }
  }
  return (
    <Modal title={offer.product_name} onClose={close}>
      <div className="space-y-4">
        <p className="muted text-sm">
          {offer.business_name} · {offer.address}
        </p>
        <OfferRoute offer={offer} />
        <SellerReviews trust={offer.seller} />
        {offer.description && (
          <p className="text-sm leading-7">{offer.description}</p>
        )}
        <AllergenSummary allergens={offer.allergens} ingredients={offer.ingredients} />
        <div className="rounded-xl bg-tint p-4 text-sm">
          <p>
            {t("Самовывоз")}: {pickupTime(offer.pickup_start)} —{" "}
            {pickupTime(offer.pickup_deadline)}
          </p>
          {offer.expires_at && (
            <p className="mt-2">
              {t("Срок годности")}: {pickupTime(offer.expires_at)}
            </p>
          )}
        </div>
        <p className="text-sm muted">
          {t(
            "Оплата при получении, если она предусмотрена условиями. Онлайн-оплата не проводится.",
          )}
        </p>
        {account ? (
          <form
            noValidate
            onSubmit={(e) => void submit(e)}
            className="space-y-4"
          >
            <Field label={t("Имя получателя")}>
              <input
                name="name"
                className="field"
                required
                maxLength={100}
                defaultValue={account.organization.name}
              />
            </Field>
            <Field label={t("Телефон покупателя")} hint={t("Номер Казахстана, например +7 701 123 45 67")}>
              <input
                type="tel"
                name="customer_phone"
                autoComplete="tel"
                inputMode="tel"
                required
                maxLength={32}
                placeholder="+7 701 123 45 67"
                className="field"
              />
            </Field>
            <div className="space-y-2">
              <label htmlFor={quantityId} className="text-sm font-medium text-muted">{t("Количество")}</label>
              <div className="flex items-center gap-2">
                <button type="button" className="btn-secondary !px-4" aria-label={t("Уменьшить количество")} disabled={pending || offer.available_quantity < 1 || (validQuantity && quantity <= 1)} onClick={() => changeQuantity(-1)}><span aria-hidden="true">−</span></button>
                <input
                  id={quantityId}
                  aria-describedby={`${quantityId}-stock`}
                  type="number"
                  min={1}
                  max={most}
                  step={1}
                  required
                  value={Number.isNaN(quantity) ? "" : quantity}
                  onChange={(event) => setQuantity(event.currentTarget.valueAsNumber)}
                  className="field text-center"
                />
                <button type="button" className="btn-secondary !px-4" aria-label={t("Увеличить количество")} disabled={pending || offer.available_quantity < 1 || (validQuantity && quantity >= most)} onClick={() => changeQuantity(1)}><span aria-hidden="true">+</span></button>
              </div>
              <p id={`${quantityId}-stock`} className="text-sm text-muted">{t("Доступно")}: {number(offer.available_quantity)} {t(offer.unit)}{most < offer.available_quantity && <>. {t(`В одном заказе может быть не больше ${most}`)}</>}</p>
            </div>
            <div role="status" aria-label={t("Расчёт бронирования")} className="space-y-2 rounded-xl border border-line bg-tint p-4">
              <div className="flex items-center justify-between gap-3 text-sm">
                <span>{t("Итого при получении")}</span>
                <strong>{!validQuantity ? t("Укажите корректное количество") : offer.terms === "negotiated" ? t("По согласованию") : money(quantity * offer.discounted_price_kzt)}</strong>
              </div>
              {validQuantity && offer.terms !== "negotiated" && <p className="text-sm text-muted">{number(quantity)} {t(offer.unit)} × {money(offer.discounted_price_kzt)}</p>}
              {savings > 0 && <p className="text-sm text-accent">{t("Экономия относительно обычной цены")}: {money(savings)}</p>}
            </div>
            {offer.bulk_available && account.user.role === "charity" && (
              <label className="flex gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={bulk}
                  onChange={(e) => setBulk(e.target.checked)}
                />
                {t("Заявка от организации")}
              </label>
            )}
            {bulk && (
              <>
                <Field label={t("Примерное число получателей")}>
                  <input
                    type="number"
                    name="beneficiaries"
                    min={1}
                    max={1000000}
                    className="field"
                    required
                  />
                </Field>
                <Field label={t("Потребности в доставке и условия передачи")}>
                  <textarea
                    name="logistics"
                    maxLength={1000}
                    className="field"
                  />
                </Field>
                <Notice>
                  {t(
                    "Количество будет зарезервировано до решения продавца. Передачу нужно согласовать.",
                  )}
                </Notice>
              </>
            )}
            <LegalConsent />
            {/* Next to the button, so it is seen on a phone without scrolling. */}
            {error && <Notice kind="error">{t(error)}</Notice>}
            <button
              className="btn-primary w-full"
              disabled={
                pending ||
                !validQuantity ||
                offer.available_quantity < 1 ||
                offer.status !== "active" ||
                new Date(offer.pickup_deadline) <= new Date()
              }
            >
              {t(
                pending
                  ? "Сохраняем…"
                  : bulk
                    ? "Отправить заявку"
                    : "Забронировать",
              )}{" "}
              ·{" "}
              {!validQuantity ? t("Укажите корректное количество") : offer.terms === "negotiated"
                ? t("По согласованию")
                : money(quantity * offer.discounted_price_kzt)}
            </button>
          </form>
        ) : (
          <button className="btn-primary w-full" onClick={open}>
            {t("Войдите, чтобы забронировать")}
          </button>
        )}
      </div>
    </Modal>
  );
}
function Publish({ close }: { close: () => void }) {
  const { t } = useI18n();
  const { account } = useAccount();
  const locations = useApi<Location[]>("/locations");
  const [terms, setTerms] = useState("discounted"),
    [pending, setPending] = useState(false),
    [error, setError] = useState(""),
    [published, setPublished] = useState(false),
    [allergens, setAllergens] = useState<string[] | null>(null),
    [times, setTimes] = useState({ start: "", end: "", expiry: "" });
  function applyPreset(kind: "tonight" | "soon" | "morning") {
    const preset = pickupPreset(kind);
    setTimes({ start: localInput(preset.start), end: localInput(preset.end), expiry: localInput(preset.expiry) });
  }
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (published) return;
    const problem = formValidationMessage(e.currentTarget);
    if (problem) {
      setError(problem);
      return;
    }
    if (allergens === null) {
      setError("Отметьте аллергены или подтвердите, что их нет.");
      return;
    }
    const data = new FormData(e.currentTarget);
    const str = (k: string) => String(data.get(k) || "");
    setPending(true);
    setError("");
    try {
      const result = await post<Offer>("/market/listings", {
        name: str("name"),
        category: str("category"),
        unit: str("unit"),
        quantity: Number(data.get("quantity")),
        original_price: str("original") ? Number(data.get("original")) : null,
        price: terms === "discounted" ? Number(data.get("price")) : 0,
        terms,
        description: str("description"),
        ingredients: str("ingredients"),
        allergens,
        location_id: Number(data.get("location")),
        pickup_start: new Date(str("start")).toISOString(),
        pickup_deadline: new Date(str("end")).toISOString(),
        expires_at: new Date(str("expiry")).toISOString(),
        bulk_available: terms === "negotiated" || data.get("bulk") === "on",
        stock_confirmed: data.get("stock") === "on",
      });
      setPublished(true);
      const file = data.get("photo");
      if (file instanceof File && file.size) {
        const body = new FormData();
        body.set("file", file);
        try {
          await api(`/market/listings/${result.id}/photo`, {
            method: "POST",
            body,
          });
        } catch {
          setError(
            "Предложение опубликовано, но фото не загрузилось. Его можно добавить при редактировании.",
          );
          return;
        }
      }
      close();
    } catch (reason) {
      setError(errorMessage(reason));
    } finally {
      setPending(false);
    }
  }
  return (
    <form noValidate onSubmit={(e) => void submit(e)} className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2">
        {[
          ["name", "Название продукта"],
          ["category", "Категория"],
          ["unit", "Единица измерения"],
        ].map(([key, label]) => (
          <Field key={key} label={t(label)}>
            <input
              name={key}
              required
              maxLength={key === "unit" ? 20 : key === "category" ? 60 : 120}
              className="field"
              list={key === "name" ? undefined : `publish-${key}-options`}
              defaultValue={key === "unit" ? t("шт.") : undefined}
              placeholder={
                key === "unit" ? t("Например: шт., кг, г") : key === "category" ? t("Хлеб") : undefined
              }
            />
          </Field>
        ))}
        <datalist id="publish-category-options">{CATEGORIES.map((c) => <option key={c} value={t(c)} />)}</datalist>
        <datalist id="publish-unit-options">{UNITS.map((u) => <option key={u} value={t(u)} />)}</datalist>
        <Field label={t("Фактически доступное количество")}>
          <input
            name="quantity"
            type="number"
            min={1}
            max={100000}
            required
            className="field"
          />
        </Field>
      </div>
      <Field label={t("Описание")}>
        <textarea name="description" maxLength={1000} className="field" />
      </Field>
      <Field label={t("Состав · необязательно")}>
        <textarea name="ingredients" maxLength={500} rows={2} className="field" placeholder={t("Например: мука пшеничная, молоко, яйца, сахар")} />
      </Field>
      <AllergenPicker value={allergens} onChange={setAllergens} />
      <Field label={t("Условия передачи")}>
        <select
          className="field"
          value={terms}
          onChange={(e) => setTerms(e.target.value)}
        >
          <option value="discounted">{t("Со скидкой")}</option>
          <option value="free">{t("Бесплатно")}</option>
          <option value="negotiated">{t("По согласованию")}</option>
        </select>
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t("Обычная цена, ₸ · необязательно")}>
          <input
            type="number"
            name="original"
            min={0}
            max={10000000}
            className="field"
          />
        </Field>
        {terms === "discounted" && (
          <Field label={t("Цена предложения, ₸")}>
            <input
              type="number"
              name="price"
              min={0}
              max={10000000}
              required
              className="field"
            />
          </Field>
        )}
      </div>
      <Field label={t("Место получения")}>
        <select className="field" name="location" required defaultValue="">
          <option value="">{t("Выберите точку")}</option>
          {locations.data?.map((l) => (
            <option key={l.id} value={l.id}>
              {l.name} · {l.address}
            </option>
          ))}
        </select>
      </Field>
      {locations.data?.some((l) => l.confirmed === false) && !account?.user.email.endsWith("@demo.saqta.test") && (
        <p className="text-sm leading-relaxed text-muted">{t("Продавать можно только с подтверждённым адресом.")} <Link href="/account#address" className="font-semibold text-accent underline underline-offset-4">{t("Подтвердить адрес")}</Link></p>
      )}
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-2 sm:col-span-2">
          <p className="label">{t("Быстро заполнить время выдачи")}</p>
          <div className="flex flex-wrap gap-2">
            {([
              ["tonight", "Сегодня до закрытия"],
              ["soon", "Через 15 минут, на 2 часа"],
              ["morning", "Завтра 08:00–11:00"],
            ] as const).map(([kind, label]) => (
              <button key={kind} type="button" className="preset-chip" onClick={() => applyPreset(kind)}>
                {t(label)}
              </button>
            ))}
          </div>
        </div>
        {([
          ["start", "Начало выдачи"],
          ["end", "Конец выдачи"],
          ["expiry", "Срок годности"],
        ] as const).map(([key, label]) => (
          <Field key={key} label={t(label)}>
            <input
              type="datetime-local"
              name={key}
              required
              className="field"
              value={times[key]}
              onChange={(e) => setTimes((current) => ({ ...current, [key]: e.target.value }))}
            />
          </Field>
        ))}
        <Field label={t("Фото продукта · до 10 МБ")}>
          <input
            type="file"
            name="photo"
            accept="image/jpeg,image/png,image/webp"
            className="field"
          />
        </Field>
      </div>
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" name="bulk" />
        {t("Доступно для благотворительных организаций")}
      </label>
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" name="stock" required />
        {t("Подтверждаю фактический запас и пригодность продуктов к передаче.")}
      </label>
      {error && <Notice kind="error">{t(error)}</Notice>}
      {published ? (
        <button type="button" className="btn-primary w-full" onClick={close}>
          {t("К моим предложениям")}
        </button>
      ) : (
        <button
          className="btn-primary w-full"
          disabled={pending || locations.loading}
        >
          {t(pending ? "Сохраняем…" : "Опубликовать")}
        </button>
      )}
    </form>
  );
}
function EditOffer({
  offer,
  close,
  done,
}: {
  offer: Offer;
  close: () => void;
  done: () => void;
}) {
  const { t } = useI18n();
  const [error, setError] = useState(""),
    [pending, setPending] = useState(false);
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const invalid = formValidationMessage(e.currentTarget);
    if (invalid) {
      setError(invalid);
      return;
    }
    const data = new FormData(e.currentTarget);
    setPending(true);
    try {
      await patch(`/market/listings/${offer.id}`, {
        description: String(data.get("description")),
        discounted_price_kzt: Number(data.get("price")),
        quantity: Number(data.get("quantity")),
        pickup_start: new Date(String(data.get("start"))).toISOString(),
        pickup_deadline: new Date(String(data.get("end"))).toISOString(),
      });
      const file = data.get("photo");
      if (file instanceof File && file.size) {
        const body = new FormData();
        body.set("file", file);
        await api(`/market/listings/${offer.id}/photo`, {
          method: "POST",
          body,
        });
      }
      done();
    } catch (reason) {
      setError(errorMessage(reason));
    } finally {
      setPending(false);
    }
  }
  return (
    <Modal title={t("Изменить предложение")} onClose={close}>
      <form noValidate onSubmit={(e) => void submit(e)} className="space-y-4">
        <Field label={t("Описание")}>
          <textarea
            name="description"
            defaultValue={offer.description}
            maxLength={1000}
            className="field"
          />
        </Field>
        <Field label={t("Цена предложения, ₸")}>
          <input
            type="number"
            name="price"
            required
            min={0}
            max={
              offer.terms === "discounted"
                ? (offer.original_price_kzt ?? 10000000)
                : 0
            }
            defaultValue={offer.discounted_price_kzt}
            className="field"
          />
        </Field>
        <Field label={t("Общее количество")}>
          <input
            type="number"
            name="quantity"
            min={1}
            max={offer.quantity}
            defaultValue={offer.quantity}
            required
            className="field"
          />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          {[
            ["start", "Начало выдачи", offer.pickup_start],
            ["end", "Конец выдачи", offer.pickup_deadline],
          ].map(([key, label, value]) => (
            <Field key={key} label={t(label)}>
              <input
                name={key}
                type="datetime-local"
                defaultValue={new Date(
                  new Date(value).getTime() -
                    new Date(value).getTimezoneOffset() * 60000,
                )
                  .toISOString()
                  .slice(0, 16)}
                required
                className="field"
              />
            </Field>
          ))}
        </div>
        <Field label={t("Фото продукта · до 10 МБ")}>
          <input
            name="photo"
            type="file"
            accept="image/jpeg,image/png,image/webp"
            className="field"
          />
        </Field>
        {error && <Notice kind="error">{t(error)}</Notice>}
        <button className="btn-primary" disabled={pending}>
          {t("Сохранить")}
        </button>
      </form>
    </Modal>
  );
}
