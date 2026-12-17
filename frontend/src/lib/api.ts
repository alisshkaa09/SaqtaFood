"use client";

import type { Location,Product } from "@/types/api";
import { useCallback,useEffect,useState } from "react";

export const API_URL = (process.env.NEXT_PUBLIC_API_URL || "http://127.0.0.1:8000/api").replace(/\/$/, "");
const SESSION_KEY = `saqta.session.v1:${API_URL}`;
export const SESSION_EVENT = "saqta:session-updated";
export function sessionToken(): string | null {
  if (typeof window === "undefined") return null;
  try { return window.sessionStorage.getItem(SESSION_KEY) ?? window.localStorage.getItem(SESSION_KEY); } catch { return null; }
}
/** By default the session lives until the tab closes; "remember" keeps it on this device until it expires on the server. */
export function setSessionToken(token: string | null, remember = false) {
  try {
    window.sessionStorage.removeItem(SESSION_KEY); window.localStorage.removeItem(SESSION_KEY);
    if (token) (remember ? window.localStorage : window.sessionStorage).setItem(SESSION_KEY, token);
  }
  catch { throw new Error("Браузер не разрешает хранить сеанс. Разрешите sessionStorage для входа."); }
  window.dispatchEvent(new Event(SESSION_EVENT));
}
function authenticatedHeaders(init: RequestInit): Headers {
  const headers = new Headers(init.headers);
  if (init.body && !(init.body instanceof FormData) && !headers.has("Content-Type")) headers.set("Content-Type", "application/json");
  const token = sessionToken();
  // The operator page signs its own requests.
  if (token && !headers.has("Authorization")) headers.set("Authorization", `Bearer ${token}`);
  return headers;
}
export class ApiError extends Error {
  status: number;
  rows: { row: number; message: string }[];
  constructor(message: string, status: number, rows: { row: number; message: string }[] = []) { super(message); this.name = "ApiError"; this.status = status; this.rows = rows; }
}

/*
 * The free API host sleeps when idle and answers 502/503/504 (an HTML "loading" page,
 * without CORS headers, so browsers often see a network error) for up to about a minute.
 * Safe GET requests are retried during that window and the UI is told the server is waking.
 * Non-GET requests are never retried automatically, so nothing is submitted twice.
 */
export const WAKE_EVENT = "saqta:server-waking";
let wakeWindowMs = 90_000;
// A free host often just holds the request while it starts: announce that after a short wait.
let slowNoticeMs = 3_000;
export function configureWakeRetry(ms: number, slowMs = ms ? 3_000 : 0) { wakeWindowMs = ms; slowNoticeMs = slowMs; }
let waking = false;
function setWaking(value: boolean) {
  if (waking === value || typeof window === "undefined") return;
  waking = value;
  window.dispatchEvent(new CustomEvent(WAKE_EVENT, { detail: value }));
}
const waitingRequests = new Set<symbol>();
function markWaiting(id: symbol, on: boolean) {
  if (on) waitingRequests.add(id); else waitingRequests.delete(id);
  setWaking(waitingRequests.size > 0);
}
let warmedUp = false;
/** Wake the free API host in the background as soon as any page opens. */
export function warmUpApi() {
  if (warmedUp || typeof window === "undefined") return;
  warmedUp = true;
  fetch(`${API_URL}/health/live`, { cache: "no-store" }).catch(() => { /* The next real request reports problems. */ });
}
const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
async function isSleepingHost(response: Response) {
  if (![502, 503, 504].includes(response.status)) return false;
  // Our API always answers JSON; a non-JSON gateway page means the host is still starting.
  return !(response.headers.get("content-type") || "").includes("application/json");
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const id = Symbol(path);
  const slowTimer = slowNoticeMs && typeof window !== "undefined" ? setTimeout(() => markWaiting(id, true), slowNoticeMs) : undefined;
  try { return await send<T>(path, init, id); }
  finally { clearTimeout(slowTimer); markWaiting(id, false); }
}

async function send<T>(path: string, init: RequestInit, id: symbol): Promise<T> {
  const retryable = (init.method || "GET").toUpperCase() === "GET";
  const deadline = Date.now() + (retryable ? wakeWindowMs : 0);
  let response: Response | null = null;
  for (let attempt = 0; ; attempt++) {
    try {
      response = await fetch(`${API_URL}${path}`, { ...init, headers: authenticatedHeaders(init), cache: "no-store" });
      if (!(await isSleepingHost(response)) || Date.now() >= deadline) break;
    } catch {
      // A caller's abort (for example the sign-in timeout) ends the request immediately.
      if (init.signal?.aborted) { markWaiting(id, false); throw new ApiError("Запрос отменён.", 0); }
      if (Date.now() >= deadline) { markWaiting(id, false); throw new ApiError("Нет связи с сервером SaqtaFood. Проверьте подключение и повторите запрос.", 0); }
    }
    markWaiting(id, true);
    await pause(Math.min(2000 * 1.5 ** attempt, 8000));
  }
  markWaiting(id, false);
  if (!response.ok) {
    let detail = `Ошибка запроса (${response.status})`; let rows: { row: number; message: string }[] = [];
    try { const body = await response.json(); detail = typeof body.detail === "string" ? body.detail : Array.isArray(body.detail) ? body.detail.map((item: { msg: string; loc?: string[] }) => `${item.loc?.slice(1).join(".") || "Данные"}: ${item.msg}`).join("; ") : body.detail?.message || detail; rows = body.errors || body.detail?.errors || []; } catch { /* Non-JSON server errors retain their safe status message. */ }
    throw new ApiError(detail, response.status, rows);
  }
  return response.json() as Promise<T>;
}
// Authentication must always release the form, including a stalled response body.
// A timed-out registration may have committed: offer sign-in rather than retrying it automatically.
export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  // Session checks (GET /auth/me) may wait for a sleeping host; sign-in forms keep the 20 s limit.
  if (!path.startsWith('/auth/') || (init.method || 'GET').toUpperCase() === 'GET') return request<T>(path, init);
  const controller = new AbortController();
  const onAbort = () => controller.abort();
  init.signal?.addEventListener('abort', onAbort, { once: true });
  if (init.signal?.aborted) controller.abort();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new ApiError(path === '/auth/register'
        ? 'Сервер не ответил вовремя. Если аккаунт уже создан, попробуйте войти с теми же данными.'
        : 'Сервер не ответил вовремя. Повторите попытку через несколько секунд.', 0));
    }, 20_000);
  });
  try { return await Promise.race([request<T>(path, { ...init, signal: controller.signal }), deadline]); }
  finally { clearTimeout(timer); init.signal?.removeEventListener('abort', onAbort); }
}
export function post<T>(path: string, body: unknown) { return api<T>(path, { method: "POST", body: JSON.stringify(body) }); }
export function patch<T>(path: string, body: unknown) { return api<T>(path, { method: "PATCH", body: JSON.stringify(body) }); }
export function query(params: Record<string, string | number | undefined>) { const value = new URLSearchParams(); Object.entries(params).forEach(([key, item]) => { if (item !== undefined && item !== "") value.set(key, String(item)); }); return value.size ? `?${value.toString()}` : ""; }
export const errorMessage = (error: unknown) => error instanceof Error ? error.message : "Не удалось выполнить действие. Попробуйте ещё раз.";

export function useApi<T>(path: string | null) {
  const [data, setData] = useState<T | null>(null), [loading, setLoading] = useState(true), [error, setError] = useState("");
  const [status, setStatus] = useState<number | null>(null);
  const [revision, setRevision] = useState(0);
  const reload = useCallback(() => setRevision(value => value + 1), []);
  useEffect(() => { const sessionChanged = () => { setData(null); setLoading(true); reload(); }; window.addEventListener(SESSION_EVENT, sessionChanged); return () => window.removeEventListener(SESSION_EVENT, sessionChanged); }, [reload]);
  useEffect(() => { let active = true; async function loadData() { await Promise.resolve(); if (!active) return; if (!path) { setLoading(false); return; } setLoading(true); setError(""); setStatus(null); try { const value = await api<T>(path); if (active) setData(value); } catch (reason) { if (active) { setData(null); setError(errorMessage(reason)); setStatus(reason instanceof ApiError ? reason.status : 0); } } finally { if (active) setLoading(false); } } void loadData(); return () => { active = false; }; }, [path, revision]);
  return { data, loading, error, status, reload };
}
export function useReference() {
  const products = useApi<Product[]>("/products"); const locations = useApi<Location[]>("/locations");
  return { products: products.data || [], locations: locations.data || [], loading: products.loading || locations.loading, error: products.error || locations.error, reload: () => { products.reload(); locations.reload(); } };
}
export function defaultPeriod(days = 30) { const end = new Date(); const start = new Date(); start.setDate(start.getDate() - days + 1); const fmt = (date: Date) => date.toLocaleDateString("en-CA", { timeZone: "Asia/Qyzylorda" }); return { start: fmt(start), end: fmt(end) }; }
export async function downloadCsv(params: Record<string, string | number | undefined> = {}) { const token = sessionToken(); const response = await fetch(`${API_URL}/export${query(params)}`, ...(token ? [{ headers: { Authorization: `Bearer ${token}` } }] as const : [])); if (!response.ok) throw new Error("Не удалось выгрузить CSV. Проверьте вход и права доступа."); const blob = await response.blob(); const url = URL.createObjectURL(blob); const anchor = document.createElement("a"); anchor.href = url; anchor.download = "SaqtaFood-records.csv"; anchor.click(); URL.revokeObjectURL(url); }

/** Private pictures need the session header, so a plain <img src> cannot load them. */
export async function fetchBlob(path: string, headers: HeadersInit = {}) {
  const response = await fetch(`${API_URL}${path}`, { headers: authenticatedHeaders({ headers }), cache: 'no-store' });
  if (!response.ok) throw new ApiError('Не удалось скачать файл. Проверьте вход и повторите.', response.status);
  return response.blob();
}
/** Only the error name and the page: no text that could hold someone's data. */
export function reportPageError(name: string) {
  const page = window.location.pathname.replace(/[^a-z/-]/g, '').slice(0, 120) || '/';
  fetch(`${API_URL}/client-errors`, { method: 'POST', keepalive: true, headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: name.replace(/[^A-Za-z0-9_.:-]/g, '').slice(0, 80) || 'Error', page }) }).catch(() => { /* Reporting must never add a second error. */ });
}

export async function downloadFile(path: string, filename: string) {
  const response = await fetch(`${API_URL}${path}`, { headers: authenticatedHeaders({}), cache: 'no-store' });
  if (!response.ok) throw new ApiError('Не удалось скачать файл. Проверьте вход и повторите.', response.status);
  const url = URL.createObjectURL(await response.blob());
  const anchor = document.createElement('a'); anchor.href = url; anchor.download = filename; anchor.click(); URL.revokeObjectURL(url);
}
