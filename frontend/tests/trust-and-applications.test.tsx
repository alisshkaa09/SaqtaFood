import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "../src/components/language-provider";
import { AccountButton, AccountProvider } from "../src/features/account/account";
import { AccountPage } from "../src/features/account/account-page";
import { OrderFeedback, SellerLine, type Complaint } from "../src/features/save/feedback";

vi.mock("next/navigation", () => ({ usePathname: () => "/account", useRouter: () => ({ push: vi.fn() }) }));
const tokenKey = () => Object.keys(localStorage).concat(Object.keys(sessionStorage)).find((key) => key.startsWith("saqta.session"));
type Call = { path: string; body: unknown };

function stub(answers: Record<string, unknown>) {
  const calls: Call[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const path = new URL(url).pathname.replace(/^\/api/, "");
    if (init?.method === "POST") calls.push({ path, body: init.body instanceof FormData ? init.body : JSON.parse(String(init.body)) });
    if (!(path in answers)) return new Response(JSON.stringify({ detail: "Войдите в организацию" }), { status: 401 });
    return new Response(JSON.stringify(answers[path]));
  }));
  return calls;
}

beforeEach(() => {
  localStorage.clear(); sessionStorage.clear();
  URL.createObjectURL = vi.fn(() => "blob:preview"); URL.revokeObjectURL = vi.fn();
});
afterEach(() => vi.unstubAllGlobals());

describe("sign in", () => {
  it.each([[false, 0, 1], [true, 1, 0]])("keeps the key only as long as asked (remember: %s)", async (remember, local, session) => {
    stub({ "/auth/login": { token: "test-session" } });
    const user = userEvent.setup();
    render(<LanguageProvider><AccountProvider><AccountButton /></AccountProvider></LanguageProvider>);
    await user.click(screen.getByRole("button", { name: "Войти" }));
    const form = within(screen.getByRole("dialog"));
    await user.type(form.getByRole("textbox", { name: "Email" }), "baker@example.test");
    await user.type(form.getByLabelText(/Пароль/), "test-safe-password");
    if (remember) await user.click(form.getByRole("checkbox", { name: "Запомнить меня на этом устройстве" }));
    const submit = form.getAllByRole("button", { name: "Войти" }).find((button) => button.getAttribute("type") === "submit")!;
    await user.click(submit);
    await waitFor(() => expect(tokenKey()).toBeDefined());
    const has = (storage: Storage) => Object.keys(storage).filter((key) => key.startsWith("saqta.session")).length;
    expect([has(localStorage), has(sessionStorage)]).toEqual([local, session]);
  });
});

describe("organization application", () => {
  it("explains what is missing, then sends the form and shows the status", async () => {
    const answers: Record<string, unknown> = {
      "/auth/me": { user: { id: 1, email: "baker@example.test", role: "consumer", requested_role: "business" }, organization: { id: 1, name: "Нан" } },
      "/application": { application: null },
      "/subscription": { plan: "free", status: "inactive", active: false, limits: {}, usage: {} },
    };
    const calls = stub(answers), user = userEvent.setup();
    render(<LanguageProvider><AccountProvider><AccountPage /></AccountProvider></LanguageProvider>);
    const form = within(await screen.findByRole("form", { name: "Заявка организации" }));
    const send = () => user.click(form.getByRole("button", { name: "Отправить на проверку" }));
    await send();
    expect(form.getByText("Подтвердите, что можете законно продавать или передавать еду")).toBeInTheDocument();
    for (const box of form.getAllByRole("checkbox")) await user.click(box);
    await user.type(form.getByRole("textbox", { name: "Название по документам" }), "ИП Ахметова");
    await user.type(form.getByRole("textbox", { name: "Контактное лицо" }), "Айгуль");
    await user.type(form.getByRole("textbox", { name: "Мобильный телефон" }), "+77011234567");
    await user.type(form.getByRole("textbox", { name: "ИИН" }), "12345");
    await send();
    expect(form.getByText("Проверьте БИН или ИИН: нужно 12 цифр без ошибок")).toBeInTheDocument();
    expect(calls).toHaveLength(0);
    await user.type(form.getByRole("textbox", { name: "ИИН" }), "6789012");
    await send();
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]).toMatchObject({ path: "/application", body: { role: "business", legal_form: "ip", legal_name: "ИП Ахметова", tax_id: "123456789012", consent: true, rules_accepted: true } });
  });
});

describe("reviews and complaints", () => {
  const order = { id: 7, seller: false, can_review: true, complaint_kinds: ["expired", "other"] as Complaint["kind"][] };

  it("does not accept a complaint about expired food without a photo", async () => {
    const calls = stub({ "/market/orders/7/complaint": {} }), user = userEvent.setup(), reload = vi.fn();
    render(<LanguageProvider><OrderFeedback order={order} reload={reload} /></LanguageProvider>);
    await user.click(screen.getByRole("button", { name: "Сообщить о проблеме" }));
    const form = within(screen.getByRole("dialog"));
    await user.click(form.getByRole("radio", { name: "Просрочено" }));
    expect(form.getByText(/звоните 103/)).toBeInTheDocument();
    await user.type(form.getByRole("textbox", { name: "Расскажите, что произошло" }), "На этикетке вчерашняя дата");
    await user.click(form.getByRole("button", { name: "Отправить жалобу" }));
    expect(form.getByText("Приложите хотя бы одно фото продукта или этикетки")).toBeInTheDocument();
    expect(calls).toHaveLength(0);
    const photo = new File(["x"], "label.png", { type: "image/png" });
    fireEvent.change(form.getByLabelText("Добавить фото"), { target: { files: [photo] } });
    await user.click(form.getByRole("button", { name: "Отправить жалобу" }));
    await waitFor(() => expect(reload).toHaveBeenCalled());
    const body = calls[0].body as FormData;
    expect(body.get("kind")).toBe("expired");
    expect(body.getAll("photos")).toHaveLength(1);
  });

  it("publishes a review with the chosen rating and offers nothing before pickup", async () => {
    const calls = stub({ "/market/orders/7/review": {} }), user = userEvent.setup();
    const view = render(<LanguageProvider><OrderFeedback order={{ id: 7, seller: false }} reload={vi.fn()} /></LanguageProvider>);
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    view.rerender(<LanguageProvider><OrderFeedback order={order} reload={vi.fn()} /></LanguageProvider>);
    await user.click(screen.getByRole("button", { name: "Оставить отзыв" }));
    const form = within(screen.getByRole("dialog"));
    await user.click(form.getByRole("button", { name: "Опубликовать отзыв" }));
    expect(form.getByText("Поставьте оценку от 1 до 5")).toBeInTheDocument();
    await user.click(form.getAllByRole("radio")[3]);
    await user.click(form.getByRole("button", { name: "Опубликовать отзыв" }));
    await waitFor(() => expect(calls[0]).toMatchObject({ path: "/market/orders/7/review", body: { rating: 4 } }));
  });

  it("says plainly when a seller has no reviews", () => {
    render(<LanguageProvider><SellerLine trust={{ id: 1, name: "Нан", reviews: 0, rating: null, confirmed_complaints: 0 } as never} /></LanguageProvider>);
    expect(screen.getByText("Отзывов пока нет")).toBeInTheDocument();
  });
});
