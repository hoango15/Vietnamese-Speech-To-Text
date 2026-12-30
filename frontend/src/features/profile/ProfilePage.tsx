import { PasswordInput } from "../../shared/ui/PasswordInput";
import type { FormEvent } from "react";
import { ShieldCheck, Users } from "lucide-react";
import { api } from "../../shared/api/client";
import type { User } from "../../shared/types";
import { Avatar, PageTitle, Status } from "../../shared/ui/components";
import { useAction } from "../../shared/hooks/useAction";
import { useAuth } from "../auth/AuthProvider";
import { WalletOverview } from "../payments/WalletOverview";
import { DepthWave } from "../../shared/ui/DepthWave";
import "../../shared/ui/page-depth.css";
import "./profile.css";

export function ProfilePage() {
  const { user, update, avatarUrl, reloadAvatar } = useAuth(),
    action = useAction();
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
  async function profile(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    await action.run(
      async () =>
        update(
          await api.request<User>("/users/me", {
            method: "PATCH",
            body: { full_name: form.get("full_name") },
          }),
        ),
      "Đã cập nhật hồ sơ.",
    );
  }
  async function password(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    await action.run(async () => {
      if (form.get("new_password") !== form.get("confirm"))
        throw new Error("Mật khẩu xác nhận chưa khớp.");
      await api.request("/users/me/password", {
        method: "PATCH",
        body: {
          current_password: form.get("current_password"),
          new_password: form.get("new_password"),
        },
      });
      api.setSession(null);
    }, "Đã đổi mật khẩu. Hãy đăng nhập lại.");
  }
  return (
    <div className="page-depth depth-profile" data-role={user?.user_role_code}>
      <PageTitle
        title="Hồ sơ cá nhân"
        subtitle="Quản lý thông tin tài khoản và bảo mật của bạn."
      />
      <div className="profile-overview">
        <section className="profile-preview" aria-label="Tài khoản của bạn">
          <Avatar name={user?.full_name ?? ""} src={avatarUrl} />
          <div>
            <strong>{user?.full_name}</strong>
            <span>{user?.email}</span>
            <Status code={user?.user_role_code ?? "MEMBER"} />
          </div>
          <DepthWave />
        </section>
        <WalletOverview />
      </div>
      <div className="profile-grid">
        <section className="card settings-card">
          <div className="section-heading">
            <h2>Thông tin tài khoản</h2>
            <Users size={19} />
          </div>
          <form className="stack profile-avatar-form" onSubmit={avatar}>
            <label>
              Đổi ảnh đại diện
              <input type="file" name="file" accept="image/jpeg,image/png,image/webp" required />
            </label>
            <button className="button secondary" disabled={action.busy}>Lưu ảnh đại diện</button>
          </form>
          <form className="stack" onSubmit={profile}>
            <label>Công ty<input aria-label="Công ty" readOnly value={user?.company_name || (user?.company_id ? user.company_id : "Chưa thuộc công ty")} /></label>
            <label>ID công ty<input aria-label="ID công ty" readOnly value={user?.company_id ?? ""} placeholder="Chưa thuộc công ty" /></label>
            {user?.company_id && user.company_projects_enabled === false && <p className="error-box">Bạn đã bị chặn tham gia dự án công ty. Dự án cá nhân vẫn hoạt động.</p>}
            <label>
              Họ và tên
              <input
                name="full_name"
                required
                defaultValue={user?.full_name}
                maxLength={200}
              />
            </label>
            <label>
              Email
              <input readOnly value={user?.email ?? ""} />
            </label>
            <button className="button" disabled={action.busy}>
              Lưu hồ sơ
            </button>
          </form>
        </section>
        <section className="card settings-card">
          <div className="section-heading">
            <h2>Đổi mật khẩu</h2>
            <ShieldCheck size={19} />
          </div>
          <p className="muted">Các phiên đăng nhập hiện tại sẽ được thu hồi.</p>
          <form className="stack" onSubmit={password}>
            <label>
              Mật khẩu hiện tại
              <PasswordInput
                name="current_password"
                fieldLabel="mật khẩu hiện tại"
                autoComplete="current-password"
                required
              />
            </label>
            <label>
              Mật khẩu mới
              <PasswordInput
                name="new_password"
                fieldLabel="mật khẩu mới"
                autoComplete="new-password"
                minLength={10}
                pattern="(?=.*[A-Za-z])(?=.*[0-9]).{10,128}"
                title="Mật khẩu dài 10–128 ký tự, gồm ít nhất một chữ A–Z và một chữ số."
                placeholder="10–128 ký tự, có chữ và số"
                maxLength={128}
                required
              />
            </label>
            <label>
              Xác nhận mật khẩu mới
              <PasswordInput
                name="confirm"
                fieldLabel="mật khẩu xác nhận mới"
                autoComplete="new-password"
                minLength={10}
                maxLength={128}
                required
              />
            </label>
            <button className="button secondary" disabled={action.busy}>
              Đổi mật khẩu
            </button>
          </form>
        </section>
      </div>
    </div>
  );
}
