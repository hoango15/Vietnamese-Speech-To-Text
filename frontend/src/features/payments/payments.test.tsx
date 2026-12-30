// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { api } from "../../shared/api/client";
import { NoticeProvider } from "../../shared/ui/NoticeProvider";
import { PaymentPage } from "./PaymentPage";
import DemoPaymentPage, { DemoQrButton } from "./DemoQr";
import { Route, Routes } from "react-router-dom";
import { PaymentResultPage } from "./PaymentResultPage";
import { PaymentRequiredError, startProcessing } from "./service";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
let root: ReturnType<typeof createRoot>;
afterEach(async () => {
  if (root) await act(() => root.unmount());
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});
async function mount(page: React.ReactNode, path: string) {
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root.render(<NoticeProvider><MemoryRouter initialEntries={[path]}>{page}</MemoryRouter></NoticeProvider>));
  return host;
}

it("renders the QR and a same-device link for the demo session", async () => {
  vi.stubGlobal("fetch", async () => Response.json({ token: "demo1", name: "Plus", amount: 100000, seconds: 300, confirmed: false }));
  const host = await mount(<DemoQrButton code="personal_plus" />, "/payments");
  await act(async () => host.querySelector("button")!.click());
  expect(host.querySelector(".demo-session svg path")).toBeTruthy();
  expect(host.querySelector("dialog a")?.getAttribute("href")).toBe(location.origin + "/demo-qr/demo1");
});

it("confirms only after the person scanning the code clicks", async () => {
  const calls: string[] = [];
  vi.stubGlobal("fetch", async (url: string, options: RequestInit) => {
    calls.push(url);
    return Response.json({ name: "Plus", amount: 100000, seconds: 300, confirmed: options.method === "POST" });
  });
  const host = await mount(<Routes><Route path="/demo-qr/:token" element={<DemoPaymentPage />} /></Routes>, "/demo-qr/demo1");
  expect(calls).toEqual(["/api/payments/demo-qr/demo1"]);
  await act(async () => host.querySelector("button")!.click());
  expect(calls.at(-1)).toBe("/api/payments/demo-qr/demo1/confirm");
  expect(host.textContent).toContain("giả lập thành công");
});

it("ignores forged successful return parameters while server payment is pending", async () => {
  const requests: string[] = [];
  vi.stubGlobal("fetch", async (url: string) => {
    requests.push(url);
    return Response.json({ payment_id: "p1", vnp_txn_ref: "REF1", vnp_payment_status: "PENDING", amount: 3000, job_id: null });
  });
  await mount(<PaymentResultPage />, "/payment-result?vnp_TxnRef=REF1&vnp_ResponseCode=00&vnp_Amount=1");
  expect(document.body.textContent).toContain("Chờ xác nhận thanh toán");
  expect(document.body.textContent).not.toContain("Thanh toán thành công");
  expect(document.body.textContent).toContain("3.000");
  expect(requests).toEqual(["/api/payments/by-reference/REF1"]);
});

it("shows the confirmed job and links back to that source", async () => {
  vi.stubGlobal("fetch", async () => Response.json({ payment_id: "p1", project_id: "project1", media_file_id: "media1", vnp_txn_ref: "REF1", vnp_payment_status: "SUCCESS", amount: 3000, job_id: "job1" }));
  await mount(<PaymentResultPage />, "/payment-result?vnp_TxnRef=REF1");
  expect(document.body.textContent).toContain("Thanh toán thành công");
  expect(document.querySelector('a[href="/projects/project1?tab=jobs&media=media1"]')).not.toBeNull();
});

it("reconciles pending payment through the signed backend operation", async () => {
  let confirmed = false;
  const calls: { url: string; method: string }[] = [];
  vi.stubGlobal("fetch", async (url: string, options: RequestInit = {}) => {
    calls.push({ url, method: options.method ?? "GET" });
    if (url === "/api/payments/p1/reconcile") confirmed = true;
    return Response.json({ payment_id: "p1", payment_kind: "TOPUP", credit_amount: 400000,
      vnp_txn_ref: "REF1", vnp_payment_status: confirmed ? "SUCCESS" : "PENDING", amount: 100000, job_id: null });
  });
  const host = await mount(<PaymentResultPage />, "/payment-result?vnp_TxnRef=REF1");
  const control = [...host.querySelectorAll("button")].find(item => item.textContent === "Kiểm tra với VNPAY");
  expect(control).toBeDefined();
  await act(async () => control!.click());
  expect(calls).toContainEqual({ url: "/api/payments/p1/reconcile", method: "POST" });
  expect(host.textContent).toContain("Thanh toán thành công");
});

const resources = {
  enabled: true, usage_date: "2026-11-13", free_daily_limit: 3, free_max_minutes: 50, free_used: 1, free_remaining: 2,
  personal: { wallet_id: "w1", balance: 400000, can_topup: true }, company: null,
};
const packages = [
  { code: "personal_plus", name: "Cá nhân Plus", audience: "PERSONAL", amount_vnd: 100000, credits: 400000, multiplier: 4, video_hours: 40 },
  { code: "business_team", name: "Doanh nghiệp Nhóm", audience: "BUSINESS", amount_vnd: 500000, credits: 5000000, multiplier: 10, video_hours: 500 },
];

it("shows resource quote and submits job options without a client amount", async () => {
  const requests: { url: string; body?: unknown }[] = [];
  const options = { media_file_id: "media1", is_minutes_requested: true, requested_exports: ["SRT", "VTT"] };
  vi.stubGlobal("fetch", async (url: string, init: RequestInit = {}) => {
    requests.push({ url, body: init.body ? JSON.parse(init.body as string) : undefined });
    if (url === "/api/payments/resources") return Response.json(resources);
    if (url === "/api/payments/packages") return Response.json({ items: packages });
    if (url === "/api/payments/resources/quote") return Response.json({ file_name: "hop.wav", duration_ms: 61000, is_free: false,
      cost_credits: 170, balance: 400000, can_start: true, wallet_type: "PERSONAL", free_remaining: 0, free_max_minutes: 50, billing_enabled: true });
    if (url === "/api/projects/project1/jobs") return Response.json({ detail: "Tệp đã thay đổi" }, { status: 409 });
    return Response.json({ items: [], total: 0 });
  });
  api.setSession(null);
  const host = await mount(<PaymentPage />, "/payments?project_id=project1&options=" + encodeURIComponent(JSON.stringify(options)));
  expect(host.textContent).toContain("170");
  expect(host.textContent).toContain("hop.wav");
  expect(host.querySelector('input[type="number"]')).toBeNull();
  const button = [...host.querySelectorAll("button")].find(item => item.textContent?.includes("Bắt đầu xử lý"))!;
  await act(async () => button.click());
  expect(requests.find(item => item.url === "/api/projects/project1/jobs")?.body).toEqual(options);
  expect(document.body.textContent).toContain("Tệp đã thay đổi");
});

it("shows daily allowance and server package credits", async () => {
  vi.stubGlobal("fetch", async (url: string) => {
    if (url === "/api/payments/resources") return Response.json(resources);
    if (url === "/api/payments/packages") return Response.json({ items: packages });
    return Response.json({ items: [], total: 0 });
  });
  await mount(<PaymentPage />, "/payments");
  expect(document.body.textContent).toContain("2/3");
  expect(document.body.textContent).toContain("50 phút");
  expect(document.body.textContent).toContain("400.000");
  expect(document.body.textContent).toContain("40 giờ");
  expect(document.body.textContent).toContain("Cá nhân Plus");
});

it("disables business topups for members who cannot fund the shared wallet", async () => {
  vi.stubGlobal("fetch", async (url: string) => {
    if (url === "/api/payments/resources") return Response.json({ ...resources,
      company: { wallet_id: "w2", balance: 5000000, company_name: "Công ty A", can_topup: false } });
    if (url === "/api/payments/packages") return Response.json({ items: packages });
    return Response.json({ items: [], total: 0 });
  });
  const host = await mount(<PaymentPage />, "/payments");
  const company = [...host.querySelectorAll<HTMLButtonElement>('[aria-label="Loại gói nạp"] button')]
    .find(button => button.textContent?.includes("Công ty"))!;
  await act(async () => company.click());
  expect(host.textContent).toContain("Doanh nghiệp Nhóm");
  const button = [...host.querySelectorAll("button")].find(item => item.textContent?.includes("Nạp qua VNPAY"))!;
  expect(button.disabled).toBe(true);
});

it("shows confirmed topup credits without offering a processing job", async () => {
  vi.stubGlobal("fetch", async () => Response.json({ payment_id: "p1", payment_kind: "TOPUP", credit_amount: 400000,
    vnp_txn_ref: "TP1", vnp_payment_status: "SUCCESS", amount: 100000, job_id: null }));
  await mount(<PaymentResultPage />, "/payment-result?vnp_TxnRef=TP1");
  expect(document.body.textContent).toContain("400.000");
  expect(document.body.textContent).toContain("điểm Redis");
  expect(document.body.textContent).not.toContain("Bắt đầu xử lý");
  expect(document.body.textContent).not.toContain("tác vụ chưa bắt đầu");
});

it("shows refunded credit payments without claiming the points are available", async () => {
  vi.stubGlobal("fetch", async () => Response.json({ payment_id: "p1", payment_kind: "TOPUP", credit_amount: 400000,
    vnp_txn_ref: "TP1", vnp_payment_status: "SUCCESS", refund_status: "SUCCESS", amount: 100000, job_id: null }));
  const host = await mount(<PaymentResultPage />, "/payment-result?vnp_TxnRef=TP1");
  expect(host.querySelector("h1")?.textContent).toBe("Đã hoàn tiền");
  expect(host.textContent).not.toContain("Đã cộng");
  expect(host.textContent).not.toContain("Bắt đầu xử lý");
});

it("blocks duplicate topup clicks and preserves the request key after a network failure", async () => {
  const orders: { package_code: string; request_id: string }[] = [];
  vi.stubGlobal("fetch", async (url: string, init: RequestInit = {}) => {
    if (url === "/api/payments/resources") return Response.json(resources);
    if (url === "/api/payments/packages") return Response.json({ items: packages });
    if (url === "/api/payments/topup") {
      orders.push(JSON.parse(init.body as string));
      throw new TypeError("Network unavailable");
    }
    return Response.json({ items: [], total: 0 });
  });
  const host = await mount(<PaymentPage />, "/payments");
  const button = [...host.querySelectorAll("button")].find(item => item.textContent?.includes("Nạp qua VNPAY"))!;
  await act(async () => { button.click(); button.click(); });
  expect(orders).toHaveLength(1);
  expect(orders[0].package_code).toBe("personal_plus");
  expect(orders[0].request_id).toMatch(/^[0-9a-f-]{36}$/);
  await act(async () => button.click());
  expect(orders).toHaveLength(2);
  expect(orders[1]).toEqual(orders[0]);
});

it("provides a checkout link preserving processing options when payment is required", async () => {
  vi.stubGlobal("fetch", async () => Response.json({ detail: "Cần thanh toán" }, { status: 402 }));
  const options = { media_file_id: "media1", is_minutes_requested: true, requested_exports: ["SRT"] as const };
  try {
    await startProcessing("project1", { ...options, requested_exports: [...options.requested_exports] });
    throw new Error("Expected payment requirement");
  } catch (error) {
    expect(error).toBeInstanceOf(PaymentRequiredError);
    const url = new URL((error as PaymentRequiredError).checkoutUrl, "http://localhost");
    expect(url.pathname).toBe("/payments");
    expect(JSON.parse(url.searchParams.get("options")!)).toEqual(options);
  }
});
