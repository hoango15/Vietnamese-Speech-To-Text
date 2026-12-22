import "./otp.css";
import { OtpInput } from "./OtpInput";
import { PasswordRecovery } from "./PasswordRecovery";
import { PasswordInput } from "../../shared/ui/PasswordInput";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link, Navigate, useLocation, useNavigate } from "react-router-dom";
import { AudioLines, ChevronRight, FileText, ShieldCheck, Subtitles } from "lucide-react";
import { api } from "../../shared/api/client";
import type { Session, User } from "../../shared/types";
import { useAction } from "../../shared/hooks/useAction";
import { ThemeToggle } from "../../shared/ui/ThemeProvider";
import { useAuth } from "./AuthProvider";

type Step = "login" | "register";

export function LoginPage() {
  const [step, setStep] = useState<Step>("login"),
    [sentTo, setSentTo] = useState(""),
    [verifying, setVerifying] = useState(false),
    [fullName, setFullName] = useState(""),
    [otp, setOtp] = useState(""),
    [seconds, setSeconds] = useState(0),
    [recover, setRecover] = useState(false),
    [success, setSuccess] = useState(""),
    [email, setEmail] = useState(""),
    [password, setPassword] = useState(""),
    [confirm, setConfirm] = useState(""),
    [validation, setValidation] = useState("");
  const request = useRef<AbortController | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    request.current = controller;
    return () => controller.abort();
  }, []);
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
  useEffect(() => {
    if (!seconds) return;
    const timer = window.setTimeout(() => setSeconds(seconds - 1), 1000);
    return () => window.clearTimeout(timer);
  }, [seconds]);

  if (user) return <Navigate to={destination} replace />;

  function switchStep(next: Step) {
    setStep(next);
    setSentTo("");
    setVerifying(false);
    setFullName("");
    setOtp("");
    setSeconds(0);
    setValidation("");
    setSuccess("");
    setEmail("");
    setPassword("");
    setConfirm("");
  }

  async function sendCode() {
    const signal = request.current?.signal;
    try {
      const result = await api.request<{ ok: boolean }>("/auth/register/otp", { method: "POST", body: { email }, signal });
      if (signal?.aborted) return;
      if (result?.ok !== true) throw new Error("Không thể xác nhận yêu cầu gửi OTP.");
      setSentTo(email);
      setVerifying(true);
      setOtp("");
      setSeconds(60);
    } catch (failure) {
      if (!signal?.aborted) throw failure;
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setValidation("");
    if (busy) return;
    if (register && password !== confirm) {
      setValidation("Mật khẩu xác nhận chưa khớp.");
      return;
    }
    await run(async () => {
      const signal = request.current?.signal;
      try {
        if (register) {
          if (!verifying) {
            if (sentTo === email && seconds > 0) return setVerifying(true);
            return sendCode();
          }
          await api.request<User>("/auth/register", {
            method: "POST",
            body: { full_name: fullName, email, password, otp },
            signal,
          });
          if (signal?.aborted) return;
          switchStep("login");
          setEmail(email);
          setSuccess("Đăng ký thành công. Đăng nhập để tạo dự án cá nhân của bạn.");
        }
        const session = await api.request<Session>("/auth/login", {
          method: "POST",
          body: { email, password },
          signal,
        });
        if (signal?.aborted) return;
        api.setSession(session);
        navigate(destination, { replace: true });
      } catch (failure) {
        if (!signal?.aborted) throw failure;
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
            Biến mọi lời nói{" "}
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
        <ThemeToggle className="auth-theme-toggle" />
        {recover ? <PasswordRecovery initialEmail={email} onBack={(address, done) => {
          switchStep("login");
          setEmail(address);
          setRecover(false);
          if (done) setSuccess("Đã đặt lại mật khẩu. Hãy đăng nhập bằng mật khẩu mới.");
        }} /> : verifying ? (
          <form key="verify" className="auth-form recovery-form" onSubmit={submit}>
            <div className="recovery-step">
              <span className="recovery-icon"><ShieldCheck size={24} /></span>
              <span>Bước 2 / 2</span>
            </div>
            <h2>Xác nhận đăng ký</h2>
            <p role="status">Nhập mã 6 chữ số vừa gửi đến email của bạn. Nếu chưa thấy thư, hãy kiểm tra thư rác.</p>
            <div className="recovery-recipient">
              <bdi>{email}</bdi>
              <button type="button" className="text-button" disabled={busy}
                onClick={() => { setVerifying(false); setOtp(""); }}>Sửa thông tin</button>
            </div>
            <OtpInput otp={otp} setOtp={setOtp} busy={busy} />
            <div className="recovery-actions">
              <button type="button" className="text-button" disabled={busy || seconds > 0}
                onClick={() => run(sendCode)}>
                {seconds ? "Gửi lại sau " + seconds + " giây" : "Gửi lại mã"}
              </button>
            </div>
            <button type="submit" className="button auth-submit" disabled={busy || otp.length !== 6}>
              {busy ? "Đang xử lý…" : "Xác nhận và đăng ký"} <ChevronRight size={18} />
            </button>
            <button type="button" className="text-button recovery-back" disabled={busy}
              onClick={() => switchStep("login")}>Quay lại đăng nhập</button>
          </form>
        ) : <form key={step} className="auth-form" onSubmit={submit}>
          <span className="eyebrow">BẮT ĐẦU KẾT NỐI</span>
          <h2>{register ? "Tạo tài khoản" : "Chào mừng trở lại"}</h2>
          <p>
            {register
              ? "Đăng ký để tham gia không gian làm việc."
              : "Đăng nhập để tiếp tục công việc của bạn."}
          </p>
          {sessionEnded && (
            <div className="notice-inline" role="status">
              Phiên đăng nhập đã kết thúc. Hãy đăng nhập lại để tiếp tục.
            </div>
          )}
          {success && <div className="success-box" role="status">{success}</div>}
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
                value={fullName}
                onChange={event => setFullName(event.target.value)}
                autoComplete="name"
                disabled={busy}
                required
                maxLength={200}
                placeholder="Nguyễn Văn An"
              />
            </label>
          )}
          <label>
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
          </label>
          <div className="auth-password">
            <div className="auth-password-heading">
              <label htmlFor="auth-password">Mật khẩu</label>
              {!register && <button type="button" className="text-button forgot-link" disabled={busy}
                onClick={() => { setPassword(""); setRecover(true); }}>Quên mật khẩu?</button>}
            </div>
              <PasswordInput
                id="auth-password"
                key={step}
                fieldLabel="mật khẩu"
                autoComplete={register ? "new-password" : "current-password"}
                disabled={busy}
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                minLength={register ? 10 : 1}
                pattern={
                  register ? "(?=.*[A-Za-z])(?=.*[0-9]).{10,128}" : undefined
                }
                title={
                  register
                    ? "Mật khẩu dài 10–128 ký tự, gồm ít nhất một chữ A–Z và một chữ số."
                    : undefined
                }
                maxLength={128}
                required
                placeholder={
                  register
                    ? "10–128 ký tự, có chữ và số"
                    : "Nhập mật khẩu của bạn"
                }
              />
          </div>
          {register && (
            <label>
              Xác nhận mật khẩu
                <PasswordInput
                  fieldLabel="mật khẩu xác nhận"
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
            {busy ? "Đang xử lý…" : register ? (sentTo === email && seconds > 0 ? "Nhập mã OTP" : "Gửi mã OTP") : "Đăng nhập"}
            <ChevronRight size={18} />
          </button>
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
        </form>}
      </div>
    </div>
  );
}
