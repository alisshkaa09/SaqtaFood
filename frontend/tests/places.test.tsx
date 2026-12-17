import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AccountProvider } from "../src/features/account/account";
import { Addresses } from "../src/features/places/address-check";
import { Nearby, OfferRoute } from "../src/features/places/nearby";
import { LanguageProvider, LANGUAGE_STORAGE_KEY } from "../src/components/language-provider";
import { distanceM, routeLinks } from "../src/lib/places";

vi.mock("next/navigation", () => ({ usePathname: () => "/account" }));
// WebGL does not exist in jsdom; the map itself is checked in a browser.
vi.mock("next/dynamic", () => ({ default: () => function MapStub({ onPick }: { onPick?: (point: { lat: number; lng: number }) => void }) {
  return <div data-testid="map">{onPick && <button onClick={() => onPick({ lat: 51.1655, lng: 71.4278 })}>far away</button>}</div>;
} }));
const HERE = { lat: 51.12829, lng: 71.43054 };
const json = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } }));
const position = (accuracy = 20) => vi.fn((ok: PositionCallback) => ok({ coords: { latitude: HERE.lat, longitude: HERE.lng, accuracy } } as GeolocationPosition));
function locate(getCurrentPosition: unknown) { vi.stubGlobal("navigator", Object.assign(Object.create(navigator), { geolocation: { getCurrentPosition } })); }

beforeEach(() => localStorage.clear());
afterEach(() => { vi.unstubAllGlobals(); act(() => { localStorage.clear(); window.dispatchEvent(new StorageEvent("storage", { key: LANGUAGE_STORAGE_KEY })); }); });

describe("places", () => {
  it("measures distance and builds route links", () => {
    expect(Math.round(distanceM(HERE, { lat: 51.1655, lng: 71.4278 }) / 100)).toBe(41);
    expect(routeLinks(HERE)).toEqual({ gis: "https://2gis.kz/directions/points/%7C71.43054%2C51.12829", google: "https://www.google.com/maps/dir/?api=1&destination=51.12829,71.43054" });
  });

  it("gives a route only to a confirmed address", () => {
    const { rerender, container } = render(<OfferRoute offer={{ ...HERE, address_confirmed: false }} />);
    expect(container).toBeEmptyDOMElement();
    rerender(<OfferRoute offer={{ ...HERE, address_confirmed: true }} />);
    expect(screen.getByRole("link", { name: "Маршрут в 2ГИС" })).toHaveAttribute("href", routeLinks(HERE).gis);
  });

  it("sorts bakeries by distance without sending the visitor's place", async () => {
    const user = userEvent.setup(), fetchMock = vi.fn((url: string) => { void url; return json({ places: [
      { id: 1, business_name: "Дальняя", name: "x", address: "ул. Кенесары, 40", city: "Астана", lat: 51.1655, lng: 71.4278, offers: 0 },
      { id: 2, business_name: "Ближняя", name: "x", address: "пр. Нуржол, 14", city: "Астана", ...HERE, offers: 3 }] }); });
    vi.stubGlobal("fetch", fetchMock); locate(position());
    const showOffers = vi.fn();
    render(<Nearby showOffers={showOffers} />);
    await screen.findByText("Дальняя");
    const names = () => screen.getAllByRole("heading", { level: 2 }).map((item) => item.textContent);
    expect(names()).toEqual(["Дальняя", "Ближняя"]);
    await user.click(screen.getByRole("button", { name: "Рядом со мной" }));
    await waitFor(() => expect(names()).toEqual(["Ближняя", "Дальняя"]));
    expect(screen.getByText(/4,1 км от вас/)).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await user.click(screen.getByRole("button", { name: "Предложения: 3" }));
    expect(showOffers).toHaveBeenCalledWith(expect.objectContaining({ id: 2 }));
  });

  it("keeps the list when the visitor refuses to share the place", async () => {
    vi.stubGlobal("fetch", vi.fn(() => json({ places: [{ id: 1, business_name: "Наша", name: "x", address: "y", city: "Астана", ...HERE, offers: 0 }] })));
    locate(vi.fn((_: unknown, fail: PositionErrorCallback) => fail({ code: 1 } as GeolocationPositionError)));
    render(<Nearby showOffers={vi.fn()} />);
    await userEvent.click(await screen.findByRole("button", { name: "Рядом со мной" }));
    expect(await screen.findByText(/Доступ к месту запрещён/)).toBeInTheDocument();
    expect(screen.getByText("Наша")).toBeInTheDocument();
  });

  it("sends the address from the bakery itself and refuses a far pin", async () => {
    const user = userEvent.setup(); let sent: FormData | null = null, pending = false;
    vi.stubGlobal("fetch", vi.fn((url: string, init?: RequestInit) => {
      if (String(url).endsWith("/places/7/check")) { sent = init!.body as FormData; pending = true; return json({}, 201); }
      if (String(url).endsWith("/places")) return json({ places: [{ id: 7, name: "Основная точка", address: "Нуржол 14", city: "Астана", confirmed: false, check: pending ? { status: "pending", note: "", address: "Нуржол 14" } : null }] });
      return json({ detail: "x" }, 401);
    }));
    locate(position());
    render(<LanguageProvider><AccountProvider><Addresses /></AccountProvider></LanguageProvider>);
    await user.click(await screen.findByRole("button", { name: "Подтвердить адрес" }));
    const form = screen.getByRole("form", { name: "Проверка адреса" }), submit = within(form).getByRole("button", { name: "Отправить на проверку" });
    await user.click(submit);
    expect(await within(form).findByText(/Сначала определите место/)).toBeInTheDocument();
    await user.click(within(form).getByRole("button", { name: "Я сейчас в пекарне" }));
    expect(await within(form).findByText(/с точностью 20 м/)).toBeInTheDocument();
    await user.click(within(form).getByRole("button", { name: "far away" }));
    await user.click(submit);
    expect((await within(form).findAllByText(/Метка слишком далеко/)).length).toBe(2);
    expect(sent).toBeNull();
    await user.click(within(form).getByRole("button", { name: "Я сейчас в пекарне" }));
    await user.click(submit);
    expect(await within(form).findByText("Приложите фото вывески")).toBeInTheDocument();
    fireEvent.change(within(form).getByLabelText(/Фото вывески/), { target: { files: [new File(["x"], "sign.jpg", { type: "image/jpeg" })] } });
    await user.click(submit);
    expect(await screen.findByText("На проверке")).toBeInTheDocument();
    expect(Object.fromEntries(sent!)).toMatchObject({ lat: String(HERE.lat), lng: String(HERE.lng), device_lat: String(HERE.lat), accuracy: "20", address: "Нуржол 14", city: "Астана" });
  });

  it("asks for a phone when a computer knows only the city", async () => {
    vi.stubGlobal("fetch", vi.fn(() => json({ places: [{ id: 7, name: "Основная точка", address: "Нуржол 14", city: "Астана", confirmed: false, check: { status: "rejected", note: "На фото другая вывеска", address: "x" } }] })));
    locate(position(4000));
    render(<Addresses />);
    expect(await screen.findByText(/На фото другая вывеска/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Подтвердить адрес" }));
    await userEvent.click(screen.getByRole("button", { name: "Я сейчас в пекарне" }));
    expect(await screen.findByText(/попробуйте с телефона/)).toBeInTheDocument();
    expect(screen.queryByTestId("map")).toBeNull();
  });
});
