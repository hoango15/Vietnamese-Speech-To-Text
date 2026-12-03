// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { api } from "../../shared/api/client";
import { NoticeProvider } from "../../shared/ui/NoticeProvider";
import { LoginPage } from "./LoginPage";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

const challenge = {
  challenge_id: "challenge-1", expires_in: 600, resend_after: 60,
  message: "Yêu cầu mã đã được tiếp nhận.",
};
const user = {
  user_id: "user-1", full_name: "Nguyễn Văn An", email: "an@example.test",
  user_role_code: "MEMBER", is_active: true, created_at: "2026-11-20T00:00:00Z",
};
let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  api.setSession(null);
  localStorage.clear();
  sessionStorage.clear();
  host = document.createElement("div");
  document.body.append(host);
  fetchMock = vi.fn(async () => { throw new Error("Unexpected API request"); });
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(async () => {
  if (root) await act(() => root.unmount());
  api.setSession(null);
  vi.useRealTimers();
  vi.unstubAllGlobals();
  document.body.innerHTML = "";
});

async function mount() {
  root = createRoot(host);
  await act(() => root.render(
    <MemoryRouter initialEntries={[{ pathname: "/login", state: { from: "/projects?view=mine#latest" } }]}>
      <NoticeProvider>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route path="/projects" element={<p>Protected destination</p>} />
        </Routes>
      </NoticeProvider>
    </MemoryRouter>,
  ));
}

function button(text: string) {
  const control = Array.from(host.querySelectorAll("button")).find(item => item.textContent?.includes(text));
  expect(control, `Button ${text}`).toBeDefined();
  return control!;
}

async function click(text: string) {
  await act(async () => button(text).click());
}

async function fill(selector: string, value: string) {
  const input = host.querySelector<HTMLInputElement>(selector);
  expect(input, selector).not.toBeNull();
  await act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input!.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

async function submit() {
  await act(async () => host.querySelector<HTMLFormElement>("form")!.requestSubmit());
}

function request(index: number) {
  const [path, options] = fetchMock.mock.calls[index] as [string, RequestInit];
  return { path, method: options.method, body: JSON.parse(options.body as string) };
}

async function register() {
  await click("Đăng ký");
  await fill('[name="full_name"]', user.full_name);
  await fill('[name="email"]', user.email);
  await fill('input[type="password"]', "TestPassword123");
  await fill('label:last-of-type input', "TestPassword123");
  fetchMock.mockResolvedValueOnce(Response.json(challenge, { status: 202 }));
  await submit();
}

async function forgot() {
  await click("Quên mật khẩu?");
  await fill('[name="email"]', user.email);
  fetchMock.mockResolvedValueOnce(Response.json(challenge, { status: 202 }));
  await submit();
}

it("requires registration OTP, preserves leading zeros and returns to login only after verification", async () => {
  await mount();
  await register();
  expect(request(0)).toEqual({ path: "/api/auth/register", method: "POST", body: {
    full_name: user.full_name, email: user.email, password: "TestPassword123",
  } });
  const otp = host.querySelector<HTMLInputElement>('input[autocomplete="one-time-code"]');
  expect(otp).not.toBeNull();
  expect(otp?.type).toBe("text");
  expect(otp?.inputMode).toBe("numeric");
  expect(host.querySelector('input[type="password"]')).toBeNull();
  expect(host.textContent).toContain(user.email);
  expect(host.querySelector(".success-box")).toBeNull();
  await fill('input[autocomplete="one-time-code"]', "012345");
  fetchMock.mockResolvedValueOnce(Response.json(user, { status: 201 }));
  await submit();
  expect(request(1)).toEqual({ path: "/api/auth/register/verify", method: "POST",
    body: { challenge_id: "challenge-1", code: "012345" } });
  expect(host.querySelector('input[autocomplete="current-password"]')).not.toBeNull();
  expect(host.querySelector(".success-box")?.textContent).toContain("Đăng ký thành công");
  expect(host.textContent).not.toContain("Protected destination");
});

it("keeps registration and password values when SMTP is unavailable", async () => {
  await mount();
  await click("Đăng ký");
  await fill('[name="full_name"]', user.full_name);
  await fill('[name="email"]', user.email);
  await fill('input[type="password"]', "TestPassword123");
  await fill('label:last-of-type input', "TestPassword123");
  fetchMock.mockResolvedValueOnce(Response.json({ detail: "SMTP chưa được cấu hình." }, { status: 503 }));
  await submit();
  expect(host.querySelector('[name="full_name"]')).not.toBeNull();
  expect(host.querySelector<HTMLInputElement>('input[type="password"]')?.value).toBe("TestPassword123");
  expect(host.querySelector('[autocomplete="one-time-code"]')).toBeNull();
  expect(host.querySelector('[role="alert"]')?.textContent).toContain("SMTP");
});

it.each(["register", "forgot"])("keeps %s OTP editable after invalid verification", async (flow) => {
  await mount();
  await (flow === "register" ? register() : forgot());
  await fill('[autocomplete="one-time-code"]', "000001");
  fetchMock.mockResolvedValueOnce(Response.json({ detail: "Mã không hợp lệ hoặc đã hết hạn." }, { status: 400 }));
  await submit();
  expect(host.querySelector<HTMLInputElement>('[autocomplete="one-time-code"]')?.value).toBe("000001");
  expect(host.querySelector('input[type="password"]')).toBeNull();
  expect(host.querySelector('[role="alert"]')?.textContent).toContain("Mã không hợp lệ");
});

it.each(["register", "forgot"])("enforces %s resend cooldown and uses the latest challenge", async (flow) => {
  vi.useFakeTimers();
  await mount();
  await (flow === "register" ? register() : forgot());
  expect(button("Gửi lại").disabled).toBe(true);
  await act(() => vi.advanceTimersByTime(59_000));
  expect(button("Gửi lại").disabled).toBe(true);
  await act(() => vi.advanceTimersByTime(1_000));
  expect(button("Gửi lại").disabled).toBe(false);
  await fill('[autocomplete="one-time-code"]', "123456");
  fetchMock.mockResolvedValueOnce(Response.json({ ...challenge, challenge_id: "challenge-2" }, { status: 202 }));
  await click("Gửi lại");
  expect(request(1)).toEqual({
    path: flow === "register" ? "/api/auth/register/resend" : "/api/auth/forgot-password", method: "POST",
    body: flow === "register" ? { challenge_id: "challenge-1" } : { email: user.email },
  });
  expect(button("Gửi lại").disabled).toBe(true);
  expect(host.querySelector<HTMLInputElement>('[autocomplete="one-time-code"]')?.value).toBe("");
  await fill('[autocomplete="one-time-code"]', "012345");
  fetchMock.mockResolvedValueOnce(Response.json({ detail: "Mã không hợp lệ." }, { status: 400 }));
  await submit();
  expect(request(2).body).toEqual({ challenge_id: "challenge-2", code: "012345" });
});

it("opens new passwords only after server OTP proof, validates confirmation and resets without a session", async () => {
  await mount();
  await forgot();
  expect(request(0)).toEqual({ path: "/api/auth/forgot-password", method: "POST", body: { email: user.email } });
  expect(host.textContent).toContain("Nếu email này có tài khoản đang hoạt động, bạn sẽ nhận được mã đặt lại mật khẩu.");
  expect(host.querySelector('input[type="password"]')).toBeNull();
  await fill('[autocomplete="one-time-code"]', "012345");
  fetchMock.mockResolvedValueOnce(Response.json({ reset_token: "memory-only-proof", expires_in: 600 }));
  await submit();
  expect(request(1)).toEqual({ path: "/api/auth/forgot-password/verify", method: "POST",
    body: { challenge_id: "challenge-1", code: "012345" } });
  expect(host.querySelectorAll('input[type="password"]')).toHaveLength(2);
  expect(host.querySelector('[autocomplete="one-time-code"]')).toBeNull();
  await fill('input[type="password"]', "NewPassword123");
  await fill('label:last-of-type input', "OtherPassword123");
  await submit();
  expect(fetchMock).toHaveBeenCalledTimes(2);
  expect(host.querySelector('[role="alert"]')?.textContent).toContain("chưa khớp");
  await fill('label:last-of-type input', "NewPassword123");
  fetchMock.mockResolvedValueOnce(Response.json({ detail: "Quyền đặt lại đã hết hạn." }, { status: 400 }));
  await submit();
  expect(host.querySelectorAll('input[type="password"]')).toHaveLength(2);
  fetchMock.mockResolvedValueOnce(Response.json({ ok: true }));
  await submit();
  expect(request(3)).toEqual({ path: "/api/auth/reset-password", method: "POST", body: {
    challenge_id: "challenge-1", reset_token: "memory-only-proof", new_password: "NewPassword123",
  } });
  expect(host.querySelector<HTMLInputElement>('[autocomplete="current-password"]')?.value).toBe("");
  expect(host.querySelector(".success-box")?.textContent).toContain("Đặt lại mật khẩu thành công");
  expect(host.textContent).not.toContain("Protected destination");
  expect(localStorage.length).toBe(0);
  expect(sessionStorage.length).toBe(0);
});

it("clears passwords and reset proof when switching flows", async () => {
  await mount();
  await forgot();
  await fill('[autocomplete="one-time-code"]', "012345");
  fetchMock.mockResolvedValueOnce(Response.json({ reset_token: "old-proof", expires_in: 600 }));
  await submit();
  await fill('input[type="password"]', "NewPassword123");
  await click("Đăng nhập");
  expect(host.querySelector<HTMLInputElement>('input[type="password"]')?.value).toBe("");
  await forgot();
  expect(host.querySelector('input[type="password"]')).toBeNull();
  expect(host.querySelector<HTMLInputElement>('[autocomplete="one-time-code"]')?.value).toBe("");
});

it("keeps forgot-password email entry when SMTP request fails", async () => {
  await mount();
  await click("Quên mật khẩu?");
  await fill('[name="email"]', user.email);
  fetchMock.mockResolvedValueOnce(Response.json({ detail: "SMTP chưa được cấu hình." }, { status: 503 }));
  await submit();
  expect(host.querySelector<HTMLInputElement>('[name="email"]')?.value).toBe(user.email);
  expect(host.querySelector('[autocomplete="one-time-code"]')).toBeNull();
  expect(host.querySelector('[role="alert"]')?.textContent).toContain("SMTP");
});

it.each(["register", "forgot"])("locks %s OTP controls and suppresses duplicate requests", async (flow) => {
  await mount();
  await (flow === "register" ? register() : forgot());
  await fill('[autocomplete="one-time-code"]', "012345");
  let finish!: (response: Response) => void;
  fetchMock.mockImplementationOnce(() => new Promise<Response>(resolve => { finish = resolve; }));
  await act(() => host.querySelector<HTMLFormElement>("form")!.requestSubmit());
  try {
    expect(Array.from(host.querySelectorAll<HTMLInputElement | HTMLButtonElement>("form input, form button"))
      .every(control => control.disabled)).toBe(true);
    await act(() => host.querySelector<HTMLFormElement>("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
    expect(fetchMock).toHaveBeenCalledTimes(2);
  } finally {
    await act(async () => finish(Response.json({ detail: "Thử lại sau." }, { status: 503 })));
  }
  expect(host.querySelector<HTMLInputElement>('[autocomplete="one-time-code"]')?.disabled).toBe(false);
});

it("continues accepting legacy short login passwords", async () => {
  await mount();
  const password = host.querySelector<HTMLInputElement>('input[type="password"]')!;
  expect(password.minLength).toBe(1);
  await fill('[name="email"]', user.email);
  await fill('input[type="password"]', "old");
  fetchMock.mockResolvedValueOnce(Response.json({ access_token: "login-token", user }));
  await submit();
  expect(request(0)).toEqual({ path: "/api/auth/login", method: "POST", body: { email: user.email, password: "old" } });
  expect(host.textContent).toBe("Protected destination");
});

it.each([
  ["missing proof", {}],
  ["empty proof", { reset_token: "", expires_in: 600 }],
  ["expired proof", { reset_token: "old-proof", expires_in: 0 }],
])("keeps OTP verification active after %s", async (_label, proof) => {
  await mount();
  await forgot();
  await fill('[autocomplete="one-time-code"]', "012345");
  fetchMock.mockResolvedValueOnce(Response.json(proof));
  await submit();
  expect(host.querySelector('[autocomplete="one-time-code"]')).not.toBeNull();
  expect(host.querySelector('input[type="password"]')).toBeNull();
  expect(host.querySelector('[role="alert"]')?.textContent).toContain("đặt lại mật khẩu");
});

it.each([
  ["legacy immediate registration", user],
  ["missing challenge id", { expires_in: 600, resend_after: 60, message: "Accepted" }],
  ["invalid cooldown", { ...challenge, resend_after: -1 }],
  ["invalid message", { ...challenge, message: {} }],
])("rejects %s instead of claiming email verification", async (_label, value) => {
  await mount();
  await click("Đăng ký");
  await fill('[name="full_name"]', user.full_name);
  await fill('[name="email"]', user.email);
  await fill('input[type="password"]', "TestPassword123");
  await fill('label:last-of-type input', "TestPassword123");
  fetchMock.mockResolvedValueOnce(Response.json(value));
  await expect(submit()).resolves.toBeUndefined();
  expect(host.querySelector('[autocomplete="one-time-code"]')).toBeNull();
  expect(host.querySelector('[role="alert"]')?.textContent).toContain("OTP");
  expect(host.querySelector(".success-box")).toBeNull();
  expect(host.querySelector<HTMLInputElement>('[name="email"]')?.value).toBe(user.email);
});
