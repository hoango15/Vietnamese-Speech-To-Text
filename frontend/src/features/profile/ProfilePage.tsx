import type { FormEvent } from "react";
import { UserRound } from "lucide-react";
import { ProfilePage as AccountProfilePage } from "../account/ProfilePage";
import { useAuth } from "../auth/AuthProvider";
import { WalletOverview } from "../payments/WalletOverview";
import { useAction } from "../../shared/hooks/useAction";
import { api } from "../../shared/api/client";
import "./profile.css";

export function ProfilePage() {
  const { user, avatarUrl, reloadAvatar } = useAuth();
  const action = useAction();
  async function avatar(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const body = new FormData(form);
    await action.run(async () => {
      const file = body.get("file");
      if (!(file instanceof File) || !file.size) throw new Error("Hãy chọn ảnh đại diện.");
      if (file.size > 5 * 1024 * 1024) throw new Error("Ảnh đại diện phải có dung lượng tối đa 5 MB.");
      await api.request("/users/me/avatar", { method: "PUT", body });
      reloadAvatar?.();
      form.reset();
    }, "Đã cập nhật ảnh đại diện.");
  }
  return <>
    <AccountProfilePage />
    <div className="profile-grid">
      <section className="card settings-card">
        <h2>Công ty và ảnh đại diện</h2>
        <div className="profile-current-avatar">
          {avatarUrl ? <img src={avatarUrl} alt="Ảnh đại diện của bạn" /> : <UserRound size={32} aria-hidden />}
          <button type="button" className="button secondary small" onClick={() => reloadAvatar?.()}>Xem ảnh đại diện</button>
        </div>
        <form className="stack profile-avatar-form" onSubmit={avatar}>
          <label>Đổi ảnh đại diện<input type="file" name="file" accept="image/jpeg,image/png,image/webp" required /></label>
          <button className="button secondary" disabled={action.busy}>Lưu ảnh đại diện</button>
        </form>
        <label>Công ty<input aria-label="Công ty" readOnly value={user?.company_name || (user?.company_id ? user.company_id : "Chưa thuộc công ty")} /></label>
        <label>ID công ty<input aria-label="ID công ty" readOnly value={user?.company_id ?? ""} /></label>
        {user?.company_id && user.company_projects_enabled === false && <p className="error-box">Bạn đã bị chặn tham gia dự án công ty. Dự án cá nhân vẫn hoạt động.</p>}
      </section>
      <WalletOverview />
    </div>
  </>;
}
