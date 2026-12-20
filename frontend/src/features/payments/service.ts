import { api, ApiError } from "../../shared/api/client";
import type { Job } from "../../shared/types";

export interface JobRequest {
  billing_mode?: "free" | "paid";
  confirmed_credits?: number;
  admin_asr_provider?: "colab" | "deepgram";
  media_file_id: string;
  glossary_id?: string;
  is_minutes_requested?: boolean;
  is_diarization_requested?: boolean;
  expected_speaker_count?: number;
  requested_exports?: string[];
}
export interface PaymentRequest extends JobRequest { project_id: string }
export interface PaymentQuote {
  file_name: string;
  duration_ms: number;
  is_free: boolean;
  cost_credits: number;
  wallet_type: "PERSONAL" | "BUSINESS";
  balance: number;
  can_start: boolean;
  free_remaining: number;
  free_max_minutes: number;
  billing_enabled: boolean;
  unlimited?: boolean;
  asr_model?: string;
  asr_provider?: string;
  diarization_requested?: boolean;
  provider_ready?: boolean;
}
export interface RecognitionUsage {
  job_id: string;
  project_id: string;
  file_name: string;
  duration_ms: number;
  asr_model_name: string;
  asr_provider: string;
  is_diarization_requested: boolean;
  job_status_code: string;
  created_at: string;
  charged_credits: number | null;
  refunded_credits?: number | null;
}
export interface ResourceWallet { wallet_id: string; balance: number; can_topup: boolean }
export interface ResourceSummary {
  enabled: boolean;
  unlimited?: boolean;
  usage_date: string;
  free_daily_limit: number;
  free_max_minutes: number;
  free_used: number;
  free_remaining: number;
  personal: ResourceWallet;
  company: (ResourceWallet & { company_name: string }) | null;
}
export interface ResourcePackage {
  code: string;
  name: string;
  audience: "PERSONAL" | "BUSINESS";
  amount_vnd: number;
  credits: number;
  multiplier: number;
  video_hours: number;
}
export interface PaymentRecord {
  payment_id: string;
  payment_kind?: "PROCESSING" | "TOPUP";
  credit_amount?: number;
  package_code?: string;
  project_id: string | null;
  media_file_id: string | null;
  job_id: string | null;
  amount: number;
  currency: string;
  vnp_txn_ref: string;
  vnp_payment_status: "PENDING" | "SUCCESS" | "FAILED";
  refund_status?: "IN_REVIEW" | "PROCESSING" | "SUCCESS" | "FAILED" | null;
  vnp_bank_code: string | null;
  vnp_response_code: string | null;
  created_at: string;
  expires_at: string;
}

export const paymentService = {
  quote: (body: PaymentRequest, signal: AbortSignal) => api.request<PaymentQuote>("/payments/resources/quote", { method: "POST", body, signal }),
  topup: (packageCode: string, requestId: string) => api.request<{ payment_id: string; url: string; txn_ref: string }>("/payments/topup", {
    method: "POST", body: { package_code: packageCode, request_id: requestId },
  }),
  start: (id: string) => api.request<Job>(`/payments/${id}/start`, { method: "POST" }),
  reconcile: (id: string) => api.request<PaymentRecord>(`/payments/${encodeURIComponent(id)}/reconcile`, { method: "POST" }),
};

export class PaymentRequiredError extends Error {
  checkoutUrl: string;
  constructor(projectId: string, options: JobRequest, detail: string) {
    super(detail);
    this.name = "PaymentRequiredError";
    this.checkoutUrl = "/payments?" + new URLSearchParams({ project_id: projectId, options: JSON.stringify(options) });
  }
}

export async function startProcessing(projectId: string, body: JobRequest, signal?: AbortSignal): Promise<Job> {
  if (body.billing_mode === "paid" && body.confirmed_credits === undefined) {
    throw new PaymentRequiredError(projectId, body, "Hãy xem báo giá và xác nhận số điểm trước khi xử lý.");
  }
  try {
    return await api.request<Job>(`/projects/${projectId}/jobs`, { method: "POST", body, signal });
  } catch (error) {
    if (error instanceof ApiError && error.status === 402) throw new PaymentRequiredError(projectId, body, error.message);
    throw error;
  }
}

export function paymentStatus(payment: PaymentRecord): string {
  if (payment.refund_status === "SUCCESS") return "Đã hoàn tiền";
  if (payment.refund_status === "IN_REVIEW" || payment.refund_status === "PROCESSING") return "Đang xử lý hoàn tiền";
  if (payment.vnp_payment_status === "SUCCESS") return "Thành công";
  if (payment.vnp_payment_status === "FAILED") return "Thất bại / đã hủy";
  return new Date(payment.expires_at).getTime() <= Date.now() ? "Đã hết hạn" : "Chờ xác nhận";
}
