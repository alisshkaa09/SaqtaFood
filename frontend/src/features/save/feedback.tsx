"use client";
import { useEffect, useId, useState, type FormEvent } from "react";
import { Camera, LoaderCircle, ShieldAlert, Star, X } from "lucide-react";
import { useI18n } from "@/components/language-provider";
import { Field, Modal, Notice } from "@/components/ui";
import { api, errorMessage, fetchBlob, post, useApi } from "@/lib/api";
import styles from "./feedback.module.css";

export type SellerTrust = { id: number; reviews: number; rating: number | null; confirmed_complaints: number };
export type Review = { id: number; rating: number; text: string; reply: string; created_at: string; hidden: boolean; hidden_reason: string };
export type ComplaintKind = "expired" | "spoiled" | "allergen" | "wrong" | "not_given" | "other";
export type Complaint = {
  id: number; order_id: number; kind: ComplaintKind; text: string; status: "open" | "confirmed" | "rejected"; seller_reply: string; note: string; photos: number[];
  created_at: string; seller_replied_at: string | null; decided_at: string | null;
  facts: {
    product: string; quantity: number; unit_price_kzt: number; booked_at: string; collected_at: string | null; pickup_code_confirmed: boolean; filed_at: string; declared_at_booking: boolean;
    declared: { expires_at: string | null; pickup_start: string; pickup_deadline: string; description: string; ingredients: string; allergens: string[] | null };
  };
};
export type OrderFeedbackData = { id: number; seller: boolean; review?: Review | null; complaint?: Complaint | null; can_review?: boolean; complaint_kinds?: ComplaintKind[] };

export const KIND_LABEL: Record<ComplaintKind, string> = {
  expired: "Просрочено", spoiled: "Испорчено или посторонний предмет", allergen: "Не указан аллерген или состав",
  wrong: "Выдали не то или меньше", not_given: "Заказ не выдали", other: "Другое",
};
const STATUS_LABEL = { open: "Ждёт решения", confirmed: "Жалоба подтверждена", rejected: "Жалоба отклонена" };
const PHOTO_KINDS: ComplaintKind[] = ["expired", "spoiled", "allergen", "wrong"];
const DANGEROUS: ComplaintKind[] = ["expired", "spoiled", "allergen"];
const MAX_PHOTOS = 4;

export function Stars({ value, size = 18 }: { value: number; size?: number }) {
  return <span className={styles.stars} aria-hidden="true">{[1, 2, 3, 4, 5].map((n) => <Star key={n} size={size} data-on={n <= Math.round(value)} />)}</span>;
}

/** One line about the seller. A number appears only from three reviews, so one opinion never looks like a rating. */
export function SellerLine({ trust }: { trust?: SellerTrust }) {
  const { t, number } = useI18n();
  if (!trust) return null;
  return (
    <p className={styles.line}>
      {trust.rating !== null
        ? <><Star size={17} data-on="true" aria-hidden="true" /><b>{number(trust.rating, 1)}</b><span>{t("Отзывов")}: {number(trust.reviews)}</span></>
        : <span>{trust.reviews ? <>{t("Отзывов")}: {number(trust.reviews)}</> : t("Отзывов пока нет")}</span>}
      {trust.confirmed_complaints > 0 && <span className={styles.warn}><ShieldAlert size={16} aria-hidden="true" />{t("Подтверждённых жалоб")}: {number(trust.confirmed_complaints)}</span>}
    </p>
  );
}

type SellerReviews = SellerTrust & { items: (Omit<Review, "hidden" | "hidden_reason"> & { products: string[] })[] };
export function SellerReviews({ trust }: { trust?: SellerTrust }) {
  const { t, dateLabel } = useI18n();
  const [open, setOpen] = useState(false);
  const reviews = useApi<SellerReviews>(open && trust ? `/market/sellers/${trust.id}/reviews` : null);
  if (!trust) return null;
  return (
    <div className={styles.seller}>
      <SellerLine trust={trust} />
      {trust.reviews > 0 && <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}>{t(open ? "Скрыть отзывы" : "Читать отзывы")}</button>}
      {open && <>
        <p className={styles.hint}>{t("Отзыв может оставить только тот, кто забрал заказ по коду.")}</p>
        {reviews.error && <Notice kind="error">{t(reviews.error)}</Notice>}
        <ul className={styles.reviews}>{reviews.data?.items.map((item) => (
          <li key={item.id}>
            <p><Stars value={item.rating} /><span className="sr-only">{t("Оценка")}: {item.rating}</span><span>{dateLabel(item.created_at)} · {item.products.join(", ")}</span></p>
            {item.text && <p>{item.text}</p>}
            {item.reply && <blockquote><b>{t("Ответ продавца")}</b>{item.reply}</blockquote>}
          </li>
        ))}</ul>
      </>}
    </div>
  );
}

export function OrderFeedback({ order, reload }: { order: OrderFeedbackData; reload: () => void }) {
  const { t } = useI18n();
  const [form, setForm] = useState<"review" | "complaint" | null>(null);
  const { review, complaint } = order, kinds = order.complaint_kinds ?? [];
  if (!review && !complaint && !order.can_review && !kinds.length) return null;
  const done = () => { setForm(null); reload(); };
  return (
    <div className={styles.feedback}>
      {review && <ReviewView review={review} seller={order.seller} reload={reload} />}
      {complaint && <ComplaintView complaint={complaint} seller={order.seller} reload={reload} />}
      {(order.can_review || kinds.length > 0) && (
        <div className={styles.ask}>
          <p>{t(order.can_review ? "Как вам еда?" : kinds.includes("not_given") ? "Не получилось забрать заказ?" : "Что-то не так с заказом?")}</p>
          <div>
            {order.can_review && <button className="btn-primary" onClick={() => setForm("review")}><Star size={17} />{t("Оставить отзыв")}</button>}
            {kinds.length > 0 && <button className="btn-secondary" onClick={() => setForm("complaint")}>{t("Сообщить о проблеме")}</button>}
          </div>
        </div>
      )}
      {form === "review" && <Modal title={t("Ваш отзыв")} onClose={() => setForm(null)}><ReviewForm orderId={order.id} done={done} /></Modal>}
      {form === "complaint" && <Modal title={t("Что случилось?")} onClose={() => setForm(null)}><ComplaintForm orderId={order.id} kinds={kinds} done={done} /></Modal>}
    </div>
  );
}

const RATING_WORDS = ["", "Плохо", "Так себе", "Нормально", "Хорошо", "Отлично"];
function ReviewForm({ orderId, done }: { orderId: number; done: () => void }) {
  const { t } = useI18n();
  const [rating, setRating] = useState(0), [hover, setHover] = useState(0), [pending, setPending] = useState(false), [error, setError] = useState("");
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!rating) { setError("Поставьте оценку от 1 до 5"); return; }
    const text = String(new FormData(event.currentTarget).get("text") || "").trim();
    setPending(true); setError("");
    try { await post(`/market/orders/${orderId}/review`, { rating, text }); done(); } catch (reason) { setError(errorMessage(reason)); } finally { setPending(false); }
  }
  return (
    <form noValidate className="space-y-6" onSubmit={(event) => void submit(event)}>
      <fieldset className={styles.rate} onPointerLeave={() => setHover(0)}>
        <legend className="sr-only">{t("Оценка")}</legend>
        {[1, 2, 3, 4, 5].map((n) => (
          <label key={n} data-on={n <= (hover || rating)} onPointerEnter={(event) => { if (event.pointerType === "mouse") setHover(n); }}>
            <input type="radio" name="rating" value={n} checked={rating === n} onChange={() => { setRating(n); setError(""); }} /><Star size={44} /><span className="sr-only">{t(RATING_WORDS[n])}</span>
          </label>
        ))}
        <p aria-hidden="true">{t(RATING_WORDS[hover || rating] || "Нажмите на звезду")}</p>
      </fieldset>
      <Field label={t("Что понравилось или нет")}><textarea className="field" name="text" rows={4} maxLength={500} /></Field>
      <p className="text-sm leading-relaxed text-muted">{t("Отзыв увидят все, без вашего имени и телефона.")}</p>
      {error && <Notice kind="error">{t(error)}</Notice>}
      <button className="btn-primary w-full !min-h-[54px] !text-base" disabled={pending} type="submit">{pending && <LoaderCircle size={18} className="animate-spin" />}{t(pending ? "Отправляем…" : "Опубликовать отзыв")}</button>
    </form>
  );
}

function ComplaintForm({ orderId, kinds, done }: { orderId: number; kinds: ComplaintKind[]; done: () => void }) {
  const { t } = useI18n();
  const inputId = useId();
  const [kind, setKind] = useState<ComplaintKind | null>(kinds.length === 1 ? kinds[0] : null);
  const [photos, setPhotos] = useState<{ file: File; url: string }[]>([]), [pending, setPending] = useState(false), [error, setError] = useState("");
  // Previews are freed when the window closes; the list itself is read through the latest state.
  useEffect(() => () => { setPhotos((current) => { current.forEach((photo) => URL.revokeObjectURL(photo.url)); return current; }); }, []);
  const needsPhoto = kind !== null && PHOTO_KINDS.includes(kind);
  function add(files: FileList | null) {
    const next = [...(files ?? [])].filter((file) => file.type.startsWith("image/"));
    const tooBig = next.some((file) => file.size > 10 * 1024 * 1024);
    setError(tooBig ? "Фото должно быть не больше 10 МБ" : photos.length + next.length > MAX_PHOTOS ? "Можно приложить не больше 4 фото" : "");
    if (!tooBig) setPhotos([...photos, ...next.slice(0, MAX_PHOTOS - photos.length).map((file) => ({ file, url: URL.createObjectURL(file) }))]);
  }
  function remove(index: number) { URL.revokeObjectURL(photos[index].url); setPhotos(photos.filter((_, i) => i !== index)); }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const text = String(new FormData(event.currentTarget).get("text") || "").trim();
    if (!kind) { setError("Выберите, что случилось"); return; }
    if (needsPhoto && !photos.length) { setError("Приложите хотя бы одно фото продукта или этикетки"); return; }
    if (text.length < 10) { setError("Опишите проблему хотя бы в нескольких словах"); return; }
    const body = new FormData();
    body.set("kind", kind); body.set("text", text);
    photos.forEach((photo) => body.append("photos", photo.file));
    setPending(true); setError("");
    try { await api(`/market/orders/${orderId}/complaint`, { method: "POST", body }); done(); } catch (reason) { setError(errorMessage(reason)); } finally { setPending(false); }
  }
  return (
    <form noValidate className="space-y-6" onSubmit={(event) => void submit(event)}>
      <fieldset className={styles.kinds}>
        <legend className="sr-only">{t("Что случилось?")}</legend>
        {kinds.map((value) => <label key={value}><input type="radio" name="kind" checked={kind === value} onChange={() => { setKind(value); setError(""); }} />{t(KIND_LABEL[value])}</label>)}
      </fieldset>
      {kind && DANGEROUS.includes(kind) && <p className={styles.danger}><ShieldAlert size={22} aria-hidden="true" /><span>{t("Не ешьте этот продукт, но сохраните его и упаковку. Если вам плохо, звоните 103.")}</span></p>}
      <Field label={t("Расскажите, что произошло")}><textarea className="field" name="text" rows={4} maxLength={1000} /></Field>
      {kind !== "not_given" && (
        <div className={styles.photos}>
          <p><b>{t(needsPhoto ? "Фото нужны обязательно" : "Фото, если есть")}</b>{t(kind === "expired" ? "Снимите продукт и этикетку, чтобы читалась дата." : "Снимите продукт целиком и проблему вблизи.")}</p>
          <div>
            {photos.map((photo, index) => (
              // eslint-disable-next-line @next/next/no-img-element -- a local preview of the chosen file
              <span key={photo.url}><img src={photo.url} alt={`${t("Фото")} ${index + 1}`} /><button type="button" aria-label={t("Удалить фото")} onClick={() => remove(index)}><X size={16} /></button></span>
            ))}
            {photos.length < MAX_PHOTOS && <label htmlFor={inputId}><Camera size={26} aria-hidden="true" />{t("Добавить фото")}<input id={inputId} type="file" accept="image/jpeg,image/png,image/webp" multiple onChange={(event) => { add(event.target.files); event.target.value = ""; }} /></label>}
          </div>
        </div>
      )}
      <p className="text-sm leading-relaxed text-muted">{t("Мы сами приложим данные заказа: срок годности, состав и время выдачи, которые указал продавец. Фото увидят только вы, продавец и наша команда.")}</p>
      {error && <Notice kind="error">{t(error)}</Notice>}
      <button className="btn-primary w-full !min-h-[54px] !text-base" disabled={pending} type="submit">{pending && <LoaderCircle size={18} className="animate-spin" />}{t(pending ? "Отправляем…" : "Отправить жалобу")}</button>
    </form>
  );
}

function ReviewView({ review, seller, reload }: { review: Review; seller: boolean; reload: () => void }) {
  const { t } = useI18n();
  return (
    <div className={styles.entry}>
      <p className={styles.entryHead}><Stars value={review.rating} size={20} /><span className="sr-only">{t("Оценка")}: {review.rating}</span><b>{t(seller ? "Отзыв покупателя" : "Ваш отзыв")}</b></p>
      {review.text && <p>{review.text}</p>}
      {review.hidden && <p className={styles.hint}>{t("Отзыв скрыт администратором")}: {review.hidden_reason}</p>}
      {review.reply ? <blockquote><b>{t("Ответ продавца")}</b>{review.reply}</blockquote> : seller && <ReplyForm path={`/market/reviews/${review.id}/reply`} max={500} done={reload} />}
    </div>
  );
}

/** The case as both sides see it: what was declared, what the photos show, what each side says, what was decided. */
export function ComplaintView({ complaint, seller, reload }: { complaint: Complaint; seller: boolean; reload: () => void }) {
  const { t } = useI18n();
  return (
    <div className={styles.entry} data-status={complaint.status}>
      <p className={styles.entryHead}><ShieldAlert size={20} aria-hidden="true" /><b>{t(KIND_LABEL[complaint.kind])}</b><span className={styles.status}>{t(STATUS_LABEL[complaint.status])}</span></p>
      <p>{complaint.text}</p>
      <ComplaintPhotos ids={complaint.photos} path="/market/complaint-photos/" />
      <ComplaintFacts facts={complaint.facts} />
      {complaint.seller_reply ? <blockquote><b>{t("Ответ продавца")}</b>{complaint.seller_reply}</blockquote> : complaint.status === "open" && (seller
        ? <><p className={styles.hint}>{t(DANGEROUS.includes(complaint.kind) ? "Предложение остановлено до решения. Проверьте остальную партию и ответьте покупателю." : "Ответьте покупателю: ваш ответ учтут при решении.")}</p><ReplyForm path={`/market/complaints/${complaint.id}/reply`} max={1000} done={reload} /></>
        : <p className={styles.hint}>{t("Продавец может ответить. После этого решение примет команда SaqtaFood.")}</p>)}
      {complaint.note && <blockquote><b>{t("Решение SaqtaFood")}</b>{complaint.note}</blockquote>}
    </div>
  );
}

export function ComplaintFacts({ facts }: { facts: Complaint["facts"] }) {
  const { t, pickupTime, money } = useI18n();
  const rows: [string, string][] = [
    ["Продукт", `${facts.product} × ${facts.quantity} · ${money(facts.unit_price_kzt)}`],
    ["Срок годности по словам продавца", facts.declared.expires_at ? pickupTime(facts.declared.expires_at) : t("Не указан")],
    ["Состав по словам продавца", facts.declared.ingredients || t("Не указан")],
    ["Выдан по коду", facts.collected_at ? pickupTime(facts.collected_at) : t("Нет")],
    ["Жалоба отправлена", pickupTime(facts.filed_at)],
  ];
  return (
    <details className={`smooth-details ${styles.facts}`}>
      <summary>{t("Данные заказа")}</summary>
      <dl>{rows.map(([name, value]) => <div key={name}><dt>{t(name)}</dt><dd>{value}</dd></div>)}</dl>
      <p className={styles.hint}>{t(facts.declared_at_booking ? "Сохранено в момент бронирования. Продавец не может это изменить." : "Заказ сделан до того, как мы начали сохранять данные. Показано текущее предложение.")}</p>
    </details>
  );
}

export function ComplaintPhotos({ ids, path, headers }: { ids: number[]; path: string; headers?: HeadersInit }) {
  if (!ids.length) return null;
  return <div className={styles.gallery}>{ids.map((id, index) => <PrivatePhoto key={id} path={path + id} headers={headers} number={index + 1} />)}</div>;
}
function PrivatePhoto({ path, headers, number }: { path: string; headers?: HeadersInit; number: number }) {
  const { t } = useI18n();
  const [url, setUrl] = useState<string | null>(null), [failed, setFailed] = useState(false);
  useEffect(() => {
    let active = true, created: string | null = null;
    fetchBlob(path, headers).then((blob) => { if (active) { created = URL.createObjectURL(blob); setUrl(created); } }).catch(() => { if (active) setFailed(true); });
    return () => { active = false; if (created) URL.revokeObjectURL(created); };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- headers is a new object on every render; the path identifies the photo
  }, [path]);
  if (failed) return <span>{t("Фото не загрузилось")}</span>;
  // eslint-disable-next-line @next/next/no-img-element -- an object URL of a private photo
  return url ? <a href={url} target="_blank" rel="noreferrer"><img src={url} alt={`${t("Фото")} ${number}`} /></a> : <span aria-busy="true" />;
}

function ReplyForm({ path, max, done }: { path: string; max: number; done: () => void }) {
  const { t } = useI18n();
  const [pending, setPending] = useState(false), [error, setError] = useState("");
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const text = String(new FormData(event.currentTarget).get("reply") || "").trim();
    if (text.length < 2) { setError("Напишите ответ"); return; }
    setPending(true); setError("");
    try { await post(path, { text }); done(); } catch (reason) { setError(errorMessage(reason)); } finally { setPending(false); }
  }
  return (
    <form noValidate className={styles.reply} onSubmit={(event) => void submit(event)}>
      <Field label={t("Ваш ответ")}><textarea className="field" name="reply" rows={2} maxLength={max} /></Field>
      {error && <Notice kind="error">{t(error)}</Notice>}
      <button className="btn-secondary" disabled={pending} type="submit">{t(pending ? "Отправляем…" : "Ответить")}</button>
    </form>
  );
}
