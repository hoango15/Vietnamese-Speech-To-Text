// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { api } from "../../shared/api/client";
import type { User } from "../../shared/types";
import { NoticeProvider } from "../../shared/ui/NoticeProvider";
import { LoginPage } from "./LoginPage";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

const user: User = {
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

async function fillRegistration() {
  await click("Đăng ký");
  await fill('[name="full_name"]', user.full_name);
  await fill('[name="email"]', user.email);
  await fill('input[type="password"]', "TestPassword123");
  await fill('label:last-of-type input', "TestPassword123");
}

it("signs in after registration only after verifying the email code", async () => {
  await mount();
  await fillRegistration();
  fetchMock.mockResolvedValueOnce(Response.json({ok:true}, {status:202}));
  await submit();
  expect(request(0)).toEqual({path:"/api/auth/register/otp",method:"POST",body:{email:user.email}});
  expect(fetchMock).toHaveBeenCalledTimes(1);
  await fill('[autocomplete="one-time-code"]', "012345");
  fetchMock
    .mockResolvedValueOnce(Response.json(user, { status: 201 }))
    .mockResolvedValueOnce(Response.json({ access_token: "login-token", user }));
  await submit();
  expect(host.textContent).toBe("Protected destination");
  expect(fetchMock).toHaveBeenCalledTimes(3);
  expect(request(1)).toEqual({ path: "/api/auth/register", method: "POST", body: {
    otp: "012345", full_name: user.full_name, email: user.email, password: "TestPassword123",
  } });
  expect(request(2)).toEqual({ path: "/api/auth/login", method: "POST",
    body: { email: user.email, password: "TestPassword123" } });
});

it("allows retrying sign-in when automatic sign-in fails after registration", async () => {
  await mount();
  await fillRegistration();
  fetchMock.mockResolvedValueOnce(Response.json({ok:true}, {status:202}));
  await submit();
  expect(request(0)).toEqual({path:"/api/auth/register/otp",method:"POST",body:{email:user.email}});
  expect(fetchMock).toHaveBeenCalledTimes(1);
  await fill('[autocomplete="one-time-code"]', "012345");
  fetchMock
    .mockResolvedValueOnce(Response.json(user, { status: 201 }))
    .mockResolvedValueOnce(Response.json({ detail: "Thử lại sau." }, { status: 503 }));
  await submit();
  expect(host.querySelector<HTMLInputElement>('[name="email"]')?.value).toBe(user.email);
  expect(host.querySelector('[role="alert"]')?.textContent).toContain("Thử lại sau.");
  await fill('[autocomplete="current-password"]', "TestPassword123");
  fetchMock.mockResolvedValueOnce(Response.json({ access_token: "login-token", user }));
  await submit();
  expect(request(3).path).toBe("/api/auth/login");
  expect(host.querySelector("p")?.textContent).toBe("Protected destination");
});

it("keeps registration form values when the email is already in use", async () => {
  await mount();
  await fillRegistration();
  fetchMock.mockResolvedValueOnce(Response.json({ detail: "Email đã được sử dụng." }, { status: 409 }));
  await submit();
  expect(host.querySelector<HTMLInputElement>('[name="full_name"]')?.value).toBe(user.full_name);
  expect(host.querySelector<HTMLInputElement>('[name="email"]')?.value).toBe(user.email);
  expect(host.querySelector<HTMLInputElement>('input[type="password"]')?.value).toBe("TestPassword123");
  expect(host.querySelector('[role="alert"]')?.textContent).toContain("Email đã được sử dụng");
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

it("requests an OTP, checks confirmation and returns to sign-in after reset", async () => {
  await mount();
  await fill('[name="email"]', user.email);
  await click("Quên mật khẩu");
  fetchMock.mockResolvedValueOnce(Response.json({ok:true})).mockResolvedValueOnce(Response.json({ok:true}));
  await submit();
  expect(request(0)).toEqual({path:"/api/auth/forgot-password",method:"POST",body:{email:user.email}});
  expect(host.querySelectorAll(".password-eye")).toHaveLength(2);
  const save = host.querySelector<HTMLButtonElement>(".recovery-form .auth-submit")!;
  expect(save.disabled).toBe(true);
  await fill('[autocomplete="one-time-code"]', "01234");
  expect(save.disabled).toBe(true);
  await fill('[autocomplete="one-time-code"]', "012345");
  expect(save.disabled).toBe(false);
  await fill('[name="new_password"]', "NewPassword123");
  await fill('[name="confirm"]', "WrongPassword123");
  await submit();
  expect(fetchMock).toHaveBeenCalledTimes(1);
  await fill('[name="confirm"]', "NewPassword123");
  await submit();
  expect(request(1)).toEqual({path:"/api/auth/reset-password",method:"POST",
    body:{email:user.email,otp:"012345",new_password:"NewPassword123"}});
  expect(host.querySelector<HTMLInputElement>('[autocomplete="current-password"]')?.value).toBe("");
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

it("reveals each registration password independently without submitting", async () => {
  await mount();
  await fillRegistration();
  const fields = host.querySelectorAll<HTMLInputElement>('[autocomplete="new-password"]');
  const eyes = host.querySelectorAll<HTMLButtonElement>(".password-eye");
  await act(() => eyes[0].click());
  expect(fields[0].type).toBe("text");
  expect(fields[1].type).toBe("password");
  await act(() => eyes[1].click());
  await act(() => eyes[0].click());
  expect(fields[0].type).toBe("password");
  expect(fields[1].type).toBe("text");
  expect(fields[1].value).toBe("TestPassword123");
  expect(fetchMock).not.toHaveBeenCalled();
});

it("hides the password again when switching from login to registration", async () => {
  await mount();
  await fill('[autocomplete="current-password"]', "TestPassword123");
  await act(() => host.querySelector<HTMLButtonElement>(".password-eye")!.click());
  expect(host.querySelector<HTMLInputElement>('[autocomplete="current-password"]')?.type).toBe("text");
  await click("Đăng ký");
  expect(host.querySelectorAll('input[type="password"]')).toHaveLength(2);
  expect(fetchMock).not.toHaveBeenCalled();
});


async function openOtp(flow: "register" | "forgot") {
  await mount();
  if (flow === "register") await fillRegistration();
  else {
    await fill('[name="email"]', user.email);
    await click("Quên mật khẩu");
  }
  fetchMock.mockResolvedValueOnce(Response.json({ ok: true }, { status: 202 }));
  await submit();
}

it.each(["register", "forgot"] as const)("keeps %s OTP editable after an invalid code", async flow => {
  await openOtp(flow);
  await fill('[autocomplete="one-time-code"]', "012345");
  if (flow === "forgot") {
    await fill('[name="new_password"]', "NewPassword123");
    await fill('[name="confirm"]', "NewPassword123");
  }
  fetchMock.mockResolvedValueOnce(Response.json({ detail: "OTP không hợp lệ" }, {status: 400}));
  await submit();
  expect(host.textContent).toContain("OTP không hợp lệ");
  await fill('[autocomplete="one-time-code"]', "001122");
  expect(host.querySelector<HTMLInputElement>('[autocomplete="one-time-code"]')?.value).toBe("001122");
  expect(fetchMock).toHaveBeenCalledTimes(2);
});

it.each(["register", "forgot"] as const)("uses the same %s endpoint after 60 seconds and clears old OTP", async flow => {
  vi.useFakeTimers();
  await openOtp(flow);
  await fill('[autocomplete="one-time-code"]', "012345");
  expect(button("Gửi lại sau").disabled).toBe(true);
  for (let i = 0; i < 60; i++) await act(async () => { vi.advanceTimersByTime(1000); });
  fetchMock.mockResolvedValueOnce(Response.json({ok: true}, {status: 202}));
  await click("Gửi lại mã");
  expect(request(1)).toEqual(request(0));
  expect(host.querySelector<HTMLInputElement>('[autocomplete="one-time-code"]')?.value).toBe("");
  expect(button("Gửi lại sau").disabled).toBe(true);
});

it("keeps the original code valid when editing the registration name during cooldown", async () => {
  await openOtp("register");
  await click("Sửa thông tin");
  await fill('[name="full_name"]', "Tên đã sửa");
  await submit();
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(host.querySelector('[autocomplete="one-time-code"]')).not.toBeNull();
});

it("rejects malformed registration OTP responses", async () => {
  await mount();
  await fillRegistration();
  fetchMock.mockResolvedValueOnce(Response.json({}));
  await submit();
  expect(host.querySelector('[autocomplete="one-time-code"]')).toBeNull();
  expect(host.textContent).toContain("OTP");
});

it.each([{}, { ok: false }, null])("keeps recovery data until the server confirms the reset: %j", async payload => {
  await openOtp("forgot");
  await fill('[autocomplete="one-time-code"]', "012345");
  await fill('[name="new_password"]', "NewPassword123");
  await fill('[name="confirm"]', "NewPassword123");
  fetchMock.mockResolvedValueOnce(Response.json(payload));
  await submit();
  expect(host.querySelector<HTMLInputElement>('[autocomplete="one-time-code"]')?.value).toBe("012345");
  expect(host.querySelector<HTMLInputElement>('[name="new_password"]')?.value).toBe("NewPassword123");
  expect(host.querySelector('[role="alert"]')).not.toBeNull();
  fetchMock.mockResolvedValueOnce(Response.json({ ok: true }));
  await submit();
  expect(host.querySelector('[autocomplete="one-time-code"]')).toBeNull();
  expect(host.querySelector<HTMLInputElement>('[autocomplete="current-password"]')?.value).toBe("");
  expect(request(2)).toEqual({ path: "/api/auth/reset-password", method: "POST", body: {
    email: user.email, otp: "012345", new_password: "NewPassword123",
  } });
});
it.each(["login", "registration", "automatic sign-in"] as const)("cancels stale %s work when leaving authentication", async flow => {
  if (flow === "login") {
    await mount();
    await fill('[name="email"]', user.email);
    await fill('[autocomplete="current-password"]', "TestPassword123");
  } else {
    await openOtp("register");
    await fill('[autocomplete="one-time-code"]', "012345");
    if (flow === "automatic sign-in") fetchMock.mockResolvedValueOnce(Response.json(user, { status: 201 }));
  }
  let finish!: (response: Response) => void;
  fetchMock.mockImplementationOnce(() => new Promise<Response>(resolve => { finish = resolve; }));
  await submit();
  const callCount = fetchMock.mock.calls.length;
  const pending = fetchMock.mock.calls.at(-1) as [string, RequestInit];
  const sessions: unknown[] = [];
  api.onSession = value => sessions.push(value);
  await act(() => root.render(<p>Authentication closed</p>));
  expect(pending[1].signal?.aborted).toBe(true);
  const next = { access_token: "newer-login", user: { ...user, user_id: "next-user" } };
  api.setSession(next);
  await act(async () => finish(Response.json(flow === "registration" ? user : { access_token: "stale-login", user })));
  expect(sessions).toEqual([next]);
  expect(fetchMock).toHaveBeenCalledTimes(callCount);
  expect(host.textContent).toBe("Authentication closed");
});

it.each(["code request", "password reset"] as const)("cancels a pending recovery %s when leaving authentication", async stage => {
  if (stage === "code request") {
    await mount();
    await fill('[name="email"]', user.email);
    await click("Quên mật khẩu");
  } else {
    await openOtp("forgot");
    await fill('[autocomplete="one-time-code"]', "012345");
    await fill('[name="new_password"]', "NewPassword123");
    await fill('[name="confirm"]', "NewPassword123");
  }
  let finish!: (response: Response) => void;
  fetchMock.mockImplementationOnce(() => new Promise<Response>(resolve => { finish = resolve; }));
  await submit();
  const pending = fetchMock.mock.calls.at(-1) as [string, RequestInit];
  await act(() => root.render(<p>Authentication closed</p>));
  expect(pending[1].signal?.aborted).toBe(true);
  await act(async () => finish(Response.json({ ok: true })));
  expect(host.textContent).toBe("Authentication closed");
});