import { useId, useState } from "react";
import { Plus, ShieldCheck, Trash2 } from "lucide-react";
import { api } from "../../../shared/api/client";
import type { List, Member, Project, User } from "../../../shared/types";
import { Avatar, ErrorBox, Loading, Status } from "../../../shared/ui/components";
import { useAction } from "../../../shared/hooks/useAction";
import { useAuth } from "../../auth/AuthProvider";
import { useResource } from "../../../shared/hooks/useResource";
import { TransferOwnerDialog } from "./TransferOwnerDialog";
import "./members.css";

export function MembersPanel({ project, onChanged }: { project: Project; onChanged?: () => void }) {
  const resource = useResource<List<Member>>(
      `/projects/${project.project_id}/members`,
    ),
    { user } = useAuth(),
    action = useAction(),
    [transfer, setTransfer] = useState(false),
    [email, setEmail] = useState("");
  const canInvite = project.can_invite ?? (project.can_manage && project.project_scope !== "PERSONAL");
  const companyUsers = useResource<List<Pick<User, "user_id" | "email" | "full_name">>>(
    canInvite && !project.is_project_manager ? `/users/lookup?q=${encodeURIComponent(email)}${project.company_id ? `&company_id=${project.company_id}` : ""}` : null,
  );
  const admin = user?.user_role_code === "ADMIN";
  const canAssignManager = project.can_assign_manager ?? admin;
  const canChange = (member: Member) => canInvite && (canAssignManager || (member.permission !== "PROJECT_MANAGER" &&
    (!project.is_project_manager || member.user_role_code === "MEMBER" || member.user_role_code === "VIEWER")));
  const suggestionsId = useId();
  return (
    <div className="card panel members-panel">
      <div className="section-heading">
        <div>
          <h2>Thành viên dự án</h2>
          <p>
            {project.project_scope === "PERSONAL"
              ? "Dự án cá nhân: chỉ ADMIN được thêm, đổi quyền hoặc gỡ thành viên trong workspace."
              : "Quyền chỉnh sửa và quyền chỉ xem được áp dụng cho toàn bộ nội dung."}
          </p>
        </div>
        {admin && project.can_manage && <button className="button secondary small" disabled={action.busy} onClick={() => setTransfer(true)}>Chuyển quản lý</button>}
      </div>
      {canAssignManager && <p className="muted small-text">Chọn “Quản lý dự án” để giao quyền cho thành viên trong dự án này. Chọn lại “Chỉnh sửa nội dung” hoặc “Chỉ xem” để thu hồi quyền quản lý. Vai trò tài khoản và chủ dự án vẫn giữ nguyên.</p>}
      <div className="owner-row">
        <Avatar name={project.owner_name} />
        <div>
          <strong>{project.owner_name}</strong>
          <small>Người quản lý dự án</small>
        </div>
        <ShieldCheck size={19} />
      </div>
      {resource.error ? (
        <ErrorBox error={resource.error} retry={resource.reload} />
      ) : resource.loading ? (
        <Loading />
      ) : resource.data?.items.length ? (
        <div className="members-list">
          {resource.data.items.map((member) => (
            <div className="member-row" key={member.user_id}>
              <Avatar name={member.full_name} />
              <div className="grow">
                <strong>{member.full_name}</strong>
                <small>{member.email}</small>
                {member.is_active === false && <small>Đã khóa tài khoản</small>}
                {member.user_role_code === "VIEWER" && <small>Vai trò công ty chỉ cho phép xem.</small>}
              </div>
              {canChange(member) ? <select className="member-permission" aria-label={"Quyền của " + member.full_name}
                value={member.permission} disabled={action.busy || member.is_active === false}
                onChange={event => {
                  const permission = event.target.value;
                  action.run(async () => {
                    await api.request(`/projects/${project.project_id}/members`, { method: "POST", body: { email: member.email, permission } });
                    resource.reload();
              onChanged?.();
                  }, "Đã cập nhật quyền thành viên.");
                }}>
                {canAssignManager && member.user_role_code === "MEMBER" && <option value="PROJECT_MANAGER">Quản lý dự án</option>}
                <option value="EDITOR" disabled={member.user_role_code === "VIEWER"}>Chỉnh sửa nội dung</option>
                <option value="VIEWER">Chỉ xem và tải kết quả</option>
              </select> : <Status code={member.permission} />}
              {canChange(member) && (
                <button
                  className="icon-button danger"
                  aria-label={"Xóa thành viên " + member.full_name}
                  disabled={action.busy}
                  onClick={() => {
                    if (
                      confirm(
                        `Gỡ quyền truy cập dự án của ${member.full_name}?`,
                      )
                    )
                      action.run(async () => {
                        await api.request(
                          `/projects/${project.project_id}/members/${member.user_id}`,
                          { method: "DELETE" },
                        );
                        resource.reload();
                        onChanged?.();
                      }, "Đã gỡ thành viên.");
                  }}
                >
                  <Trash2 size={17} />
                </button>
              )}
            </div>
          ))}
        </div>
      ) : (
        <p className="muted">Chưa thêm thành viên khác.</p>
      )}
      {canInvite && (
        <form
          className="stack term-form"
          onSubmit={(event) => {
            event.preventDefault();
            const values = new FormData(event.currentTarget),
              form = event.currentTarget;
            action.run(async () => {
              await api.request(`/projects/${project.project_id}/members`, {
                method: "POST",
                body: {
                  email: values.get("email"),
                  permission: values.get("permission"),
                },
              });
              form.reset();
              setEmail("");
              resource.reload();
              onChanged?.();
            }, "Đã thêm hoặc cập nhật thành viên.");
          }}
        >
          <h3>Thêm thành viên</h3>
          <p className="muted small-text">
            Tìm email tài khoản đang hoạt động trong công ty. Đổi quyền trực tiếp trên danh sách thành viên.
          </p>
          <label>
            Email
            <input
              name="email"
              type="email"
              required
              maxLength={254}
              disabled={action.busy}
              placeholder="thanhvien@congty.vn"
              list={suggestionsId}
              value={email}
              onChange={event => setEmail(event.target.value)}
            />
            <datalist id={suggestionsId}>{companyUsers.data?.items.filter(item => item.user_id !== project.owner_user_id).map(item =>
              <option key={item.user_id} value={item.email}>{item.full_name}</option>)}</datalist>
          </label>
          {companyUsers.error && <ErrorBox error={companyUsers.error} retry={companyUsers.reload} />}
          <label>
            Quyền truy cập
            <select name="permission" defaultValue="EDITOR" disabled={action.busy}>
              {canAssignManager && <option value="PROJECT_MANAGER">Quản lý dự án</option>}
              <option value="EDITOR">Chỉnh sửa nội dung</option>
              <option value="VIEWER">Chỉ xem và tải kết quả</option>
            </select>
          </label>
          <div className="form-actions">
            <button className="button" disabled={action.busy}>
              <Plus size={16} />
              Lưu thành viên
            </button>
          </div>
        </form>
      )}
      {transfer && admin && project.can_manage && <TransferOwnerDialog project={project} onClose={() => setTransfer(false)} onTransferred={() => {
        setTransfer(false); resource.reload(); onChanged?.();
      }} />}
    </div>
  );
}
