import { AudioLines, ArrowRight, Check, LogOut, Sparkle } from "lucide-react";
import "./LogoutPage.css";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { api } from "../../shared/api/client";
import { message } from "../../shared/lib/errors";
import { ErrorBox } from "../../shared/ui/components";
import { useAuth } from "./AuthProvider";

export function LogoutPage() {
  const request = useRef<AbortController | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    request.current = controller;
    return () => controller.abort();
  }, []);
  const { user } = useAuth();
  const location = useLocation(), navigate = useNavigate();
  const [busy, setBusy] = useState(false), [done, setDone] = useState(false), [error, setError] = useState("");
  const from = location.state?.from;
  const returnTo = typeof from === "string" && from.startsWith("/") && !from.startsWith("//") && from.split("?")[0] !== "/logout" ? from : "/";
  async function logout(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    const signal = request.current?.signal;
    setBusy(true); setError("");
    try {
      const result = await api.request<{ ok: boolean } | undefined>("/auth/logout", { method: "POST", signal });
      if (signal?.aborted) return;
      if (result !== undefined && result?.ok !== true) throw new Error("Không thể xác nhận đăng xuất. Vui lòng thử lại.");
    } catch (reason) {
      if (!signal?.aborted) { setError(message(reason)); setBusy(false); }
      return;
    }
    api.setSession(null);
    setDone(true); setBusy(false);
  }
  const finished = done || !user;
  return <main className="exit-page">
    <section className="exit-card" aria-labelledby="logout-title">
      <div className="exit-art" aria-hidden="true">
        <div className="exit-brand"><AudioLines size={23} />Thanh Âm</div>
        <div className="exit-wave">
          {Array.from({ length: 2 }, (_, side) =>
            [6, 12, 25, 14, 32, 54, 37, 15, 24, 11, 18, 44, 72, 48, 22, 12, 38, 63, 27, 11, 20, 14].map(
              (height, i) => <i key={side * 22 + i} style={{ height, animationDelay: `-${i * .17}s` }} />,
            ))}
        </div>
        <Sparkle className="exit-star" size={22} fill="currentColor" />
        <div className="exit-disc">
          <span>{finished ? <Check size={34} /> : <AudioLines size={34} />}</span>
        </div>
      </div>
      {finished ? <div className="exit-body">
        <h1 id="logout-title" role="status">Đã đăng xuất</h1>
        <p>Phiên làm việc trên trình duyệt này đã kết thúc.<br />Hẹn gặp lại bạn tại Thanh Âm!</p>
        <Link className="exit-action" to="/login">Đăng nhập lại <ArrowRight size={18} aria-hidden /></Link>
      </div> : <form className="exit-body" onSubmit={logout} aria-busy={busy}>
        <h1 id="logout-title">Xác nhận đăng xuất</h1>
        <p>Bạn muốn kết thúc phiên làm việc của<br /><strong><bdi>{user.full_name}</bdi></strong> trên trình duyệt này?</p>
        {error && <ErrorBox error={error} />}
        <div className="exit-actions">
          <button type="button" className="exit-action exit-cancel" disabled={busy}
            onClick={() => navigate(returnTo, { replace: true })}>Hủy</button>
          <button className="exit-action" disabled={busy}><LogOut size={18} aria-hidden />{busy ? "Đang đăng xuất…" : "Đăng xuất"}</button>
        </div>
      </form>}
    </section>
  </main>;
}
