import { useEffect, useState, type FormEvent } from "react";
import { Link, Navigate, useLocation, useNavigate } from "react-router-dom";
import { AudioLines, ChevronRight, FileText, ShieldCheck, Subtitles } from "lucide-react";
import { api } from "../../shared/api/client";
import type { Session } from "../../shared/types";
import { useAction } from "../../shared/hooks/useAction";
import { useAuth } from "./AuthProvider";

type Step = "login" | "register" | "register-code";
type Challenge = { challenge_id: string; expires_in: number; resend_after: number; message: string };

export function LoginPage() {
  const [step, setStep] = useState<Step>("login"),
    [success, setSuccess] = useState(""),
    [email, setEmail] = useState(""),
    [password, setPassword] = useState(""),
    [confirm, setConfirm] = useState(""),
    [code, setCode] = useState(""),
    [challenge, setChallenge] = useState<Challenge | null>(null),
    [resendAt, setResendAt] = useState(0),
    [resendAfter, setResendAfter] = useState(0),
    [validation, setValidation] = useState("");
  const { user, sessionEnded } = useAuth(),
    { run, busy } = useAction(),
    navigate = useNavigate(),
    location = useLocation();
  const from = location.state?.from;
  const destination =
    typeof from === "string" && from.startsWith("/") && !from.startsWith("//")
      ? from
      : "/";
  const register = step === "register";
  const otp = step === "register-code";
  const newPassword = register;
  useEffect(() => {
    if (!resendAt || !otp) return;
    const timer = window.setInterval(() => {
      setResendAfter(Math.max(0, Math.ceil((resendAt - Date.now()) / 1000)));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [resendAt, otp]);
  if (user) return <Navigate to={destination} replace />;

  function switchStep(next: Step) {
    setStep(next);
    setValidation("");
    setSuccess("");
    setEmail("");
    setPassword("");
    setConfirm("");
    setCode("");
    setChallenge(null);
    setResendAt(0);
    setResendAfter(0);
  }

  function acceptChallenge(value: Challenge) {
    if (!value || typeof value.challenge_id !== "string" || !value.challenge_id.trim()
      || !Number.isInteger(value.expires_in) || value.expires_in <= 0
      || !Number.isInteger(value.resend_after) || value.resend_after < 0) {
      throw new Error("Máy chủ chưa hỗ trợ phản hồi OTP hợp lệ. Vui lòng liên hệ quản trị viên.");
    }
    setChallenge(value);
    setResendAt(Date.now() + value.resend_after * 1000);
    setResendAfter(value.resend_after);
    setPassword("");
    setConfirm("");
    setCode("");
  }

  async function resend() {
    if (!challenge || resendAfter > 0) return;
    await run(async () => {
      const value = await api.request<Challenge>("/auth/register/resend", {
        method: "POST", body: { challenge_id: challenge.challenge_id },
      });
      acceptChallenge(value);
    });
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setValidation("");
    const form = new FormData(event.currentTarget);
    if (newPassword && password !== confirm) {
      setValidation("Mật khẩu xác nhận chưa khớp.");
      return;
    }
    await run(async () => {
      if (register) {
        const value = await api.request<Challenge>("/auth/register", {
          method: "POST",
          body: {
            full_name: form.get("full_name"),
            email,
            password,
          },
        });
        acceptChallenge(value);
        setStep("register-code");
      } else if (otp && challenge) {
        await api.request("/auth/register/verify", { method: "POST", body: { challenge_id: challenge.challenge_id, code } });
        switchStep("login");
        setSuccess("Đăng ký thành công. Đăng nhập để tạo dự án cá nhân của bạn.");
      } else if (step === "login") {
        const session = await api.request<Session>("/auth/login", {
          method: "POST",
          body: { email, password },
        });
        api.setSession(session);
        navigate(destination, { replace: true });
      }
    });
  }
  return (
    <div className="auth-page">
      <div className="auth-story">
        <Link className="brand" to="/">
          <span className="brand-icon">
            <AudioLines size={27} />
          </span>
          <span>Thanh Âm</span>
        </Link>
        <div className="auth-story-content">
          <span className="eyebrow">LẮNG NGHE NHỮNG ĐIỀU QUAN TRỌNG</span>
          <h1>
            Biến mọi lời nói
            <br />
            thành giá trị.
          </h1>
          <p>
            Chuyển âm thanh, video và hình ảnh thành văn bản.
            <br />
            Một không gian để cùng làm việc, lưu giữ và kết nối tri thức.
          </p>
          <div className="waveform" aria-hidden="true">
            {Array.from({ length: 45 }, (_, i) => (
              <i
                key={i}
                style={{
                  height: `${18 + Math.abs(Math.sin(i * 0.79)) * 75}px`,
                }}
              />
            ))}
          </div>
          <div className="auth-tags">
            <span>
              <FileText size={17} />
              Văn bản & biên bản
            </span>
            <span>
              <Subtitles size={17} />
              Phụ đề tự động
            </span>
          </div>
        </div>
        <small>Thanh Âm · Từ âm thanh đến tri thức</small>
      </div>
      <div className="auth-form-side">
        <form key={step} className="auth-form" onSubmit={submit}>
          <span className="eyebrow">BẮT ĐẦU KẾT NỐI</span>
          <h2>{register ? "Tạo tài khoản" : otp ? "Xác nhận email" : "Chào mừng trở lại"}</h2>
          <p>
            {otp
              ? `Nhập mã 6 chữ số cho ${email}. Mã có hiệu lực trong ${Math.ceil((challenge?.expires_in ?? 600) / 60)} phút.`
              : register
              ? "Đăng ký để tham gia không gian làm việc."
              : "Đăng nhập để tiếp tục công việc của bạn."}
          </p>
          {sessionEnded && (
            <div className="notice-inline" role="status">
              Phiên đăng nhập đã kết thúc. Hãy đăng nhập lại để tiếp tục.
            </div>
          )}
          {success && <div className="success-box" role="status">{success}</div>}
          {step === "register-code" && challenge?.message && <div className="notice-inline" role="status">{challenge.message}</div>}
          {validation && (
            <div role="alert" className="error-box">
              {validation}
            </div>
          )}
          {register && (
            <label>
              Họ và tên
              <input
                name="full_name"
                autoComplete="name"
                disabled={busy}
                required
                maxLength={200}
                placeholder="Nguyễn Văn An"
              />
            </label>
          )}
          {!otp && <label>
            Email
            <input
              name="email"
              type="email"
              autoComplete="email"
              disabled={busy}
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              required
              placeholder="ban@congty.vn"
            />
          </label>}
          {otp && <label>
            Mã xác nhận
            <input
              name="code"
              type="text"
              inputMode="numeric"
              autoComplete="one-time-code"
              value={code}
              onChange={(event) => setCode(event.target.value)}
              pattern="[0-9]{6}"
              minLength={6}
              maxLength={6}
              required
              disabled={busy}
              placeholder="000000"
            />
          </label>}
          {(step === "login" || newPassword) && <label>
            Mật khẩu
            <input
              type="password"
              autoComplete={newPassword ? "new-password" : "current-password"}
              disabled={busy}
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              minLength={newPassword ? 10 : 1}
              pattern={
                newPassword ? "(?=.*[A-Za-z])(?=.*[0-9]).{10,128}" : undefined
              }
              title={
                newPassword
                  ? "Mật khẩu dài 10–128 ký tự, gồm ít nhất một chữ A–Z và một chữ số."
                  : undefined
              }
              maxLength={128}
              required
              placeholder={
                newPassword
                  ? "10–128 ký tự, có chữ và số"
                  : "Nhập mật khẩu của bạn"
              }
            />
          </label>}
          {newPassword && (
            <label>
              Xác nhận mật khẩu
              <input
                type="password"
                autoComplete="new-password"
                disabled={busy}
                value={confirm}
                onChange={(event) => setConfirm(event.target.value)}
                required
                minLength={10}
                maxLength={128}
              />
            </label>
          )}
          <button className="button auth-submit" disabled={busy}>
            {busy ? "Đang xử lý…" : register ? "Tạo tài khoản" : otp ? "Xác nhận mã" : "Đăng nhập"}
            <ChevronRight size={18} />
          </button>
          {otp && <div className="auth-switch">
            <button type="button" disabled={busy || resendAfter > 0} onClick={resend}>
              {resendAfter > 0 ? `Gửi lại mã sau ${resendAfter} giây` : "Gửi lại mã"}
            </button>
            {step === "register-code" && <> · <button type="button" disabled={busy} onClick={() => switchStep("register")}>Sửa thông tin đăng ký</button></>}
          </div>}
          <div className="auth-switch">
            {step === "login" ? "Chưa có tài khoản?" : "Đã có tài khoản?"}{" "}
            <button
              type="button"
              disabled={busy}
              onClick={() => switchStep(step === "login" ? "register" : "login")}
            >
              {step === "login" ? "Đăng ký" : "Đăng nhập"}
            </button>
          </div>
          <div className="auth-security">
            <ShieldCheck size={16} />
            Dữ liệu của bạn được bảo vệ theo quyền truy cập.
          </div>
        </form>
      </div>
    </div>
  );
}
