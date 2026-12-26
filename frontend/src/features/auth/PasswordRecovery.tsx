import { OtpInput } from "./OtpInput";
import { ArrowLeft, ArrowRight, KeyRound, Mail, ShieldCheck } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { api } from "../../shared/api/client";
import { PasswordInput } from "../../shared/ui/PasswordInput";
import { message } from "../../shared/lib/errors";

export function PasswordRecovery({ initialEmail, onBack }: {
  initialEmail: string;
  onBack: (email: string, done: boolean) => void;
}) {
  const request = useRef<AbortController | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    request.current = controller;
    return () => controller.abort();
  }, []);
  const [email, setEmail] = useState(initialEmail);
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [seconds, setSeconds] = useState(0);
  const [otp, setOtp] = useState("");

  useEffect(() => {
    if (!seconds) return;
    const timer = window.setTimeout(() => setSeconds(seconds - 1), 1000);
    return () => window.clearTimeout(timer);
  }, [seconds]);

  async function send() {
    if (busy || seconds) return;
    const signal = request.current?.signal;
    setError("");
    setBusy(true);
    try {
      const result = await api.request<{ ok: boolean }>("/auth/forgot-password", { method: "POST", body: { email: email.trim() }, signal });
      if (signal?.aborted) return;
      if (result?.ok !== true) throw new Error("Không thể xác nhận yêu cầu gửi OTP.");
      setOtp("");
      setSent(true);
      setSeconds(60);
    } catch (e) { if (!signal?.aborted) setError(message(e)); }
    finally { if (!signal?.aborted) setBusy(false); }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!sent) return send();
    if (busy) return;
    const data = new FormData(event.currentTarget);
    const password = data.get("new_password");
    if (password !== data.get("confirm")) {
      setError("Mật khẩu xác nhận chưa khớp.");
      return;
    }
    const signal = request.current?.signal;
    setBusy(true);
    setError("");
    try {
      const result = await api.request<{ ok: boolean }>("/auth/reset-password", { method: "POST",
        body: { email: email.trim(), otp, new_password: password }, signal });
      if (signal?.aborted) return;
      if (result?.ok !== true) throw new Error("Không thể xác nhận việc đặt lại mật khẩu. Vui lòng thử lại.");
      onBack(email.trim(), true);
    } catch (e) { if (!signal?.aborted) setError(message(e)); }
    finally { if (!signal?.aborted) setBusy(false); }
  }

  return <form className="auth-form recovery-form" onSubmit={submit}>
    <div className="recovery-step">
      <span className="recovery-icon">{sent ? <KeyRound size={24} /> : <Mail size={24} />}</span>
      <span>Bước {sent ? "2" : "1"} / 2</span>
    </div>
    <h2>{sent ? "Đặt lại mật khẩu" : "Quên mật khẩu?"}</h2>
    <p role="status">{sent
      ? "Nếu email đã đăng ký, hãy kiểm tra hộp thư đến hoặc thư rác để lấy mã."
      : "Nhập email đã đăng ký để nhận mã OTP."}</p>
    {!sent ? <label>Email<input type="email" name="email" autoComplete="email" required
      placeholder="ban@congty.vn" autoFocus disabled={busy} value={email}
      onChange={event => setEmail(event.target.value)} /></label> :
      <div className="recovery-recipient"><Mail size={16} aria-hidden /><bdi>{email}</bdi>
        <button type="button" className="text-button" disabled={busy}
          onClick={() => { setSent(false); setSeconds(0); setError(""); setOtp(""); }}>Đổi email</button>
      </div>}
    {sent && <>
      <OtpInput otp={otp} setOtp={setOtp} busy={busy} />
      <div className="recovery-actions">
        <button type="button" className="text-button" disabled={busy || seconds > 0} onClick={send}>
          {seconds ? "Gửi lại sau " + seconds + " giây" : "Gửi lại mã"}</button>
      </div>
      <label>Mật khẩu mới<PasswordInput fieldLabel="mật khẩu mới" name="new_password" required
        autoComplete="new-password" disabled={busy} minLength={10} maxLength={128}
        pattern="(?=.*[A-Za-z])(?=.*[0-9]).{10,128}" placeholder="10–128 ký tự, có chữ và số" /></label>
      <label>Xác nhận mật khẩu mới<PasswordInput fieldLabel="mật khẩu xác nhận mới" name="confirm"
        required autoComplete="new-password" disabled={busy} minLength={10} maxLength={128} /></label>
    </>}
    {error && <div className="error-box" role="alert">{error}</div>}
    <button className="button auth-submit" type="submit" disabled={busy || (sent && otp.length !== 6)}>
      {busy ? "Đang xử lý…" : sent ? "Lưu mật khẩu mới" : "Gửi mã OTP"}
      {sent ? <ShieldCheck size={18} /> : <ArrowRight size={18} />}
    </button>
    <button className="text-button recovery-back" type="button" disabled={busy}
      onClick={() => onBack(email, false)}><ArrowLeft size={16} />Quay lại đăng nhập</button>
  </form>;
}
