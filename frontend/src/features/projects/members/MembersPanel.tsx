import { useFilterList } from "../../../shared/ui/ListFilters";
import { useId, useState } from "react";
import { Plus, ShieldCheck, Trash2 } from "lucide-react";
import { api } from "../../../shared/api/client";
import type { List, Member, Project, User } from "../../../shared/types";
import { Avatar, ErrorBox, Loading, Modal, Status } from "../../../shared/ui/components";
import { useAction } from "../../../shared/hooks/useAction";
import { useAuth } from "../../auth/AuthProvider";
import { useResource } from "../../../shared/hooks/useResource";
import "./members.css";

export function MembersPanel({ project }: { project: Project }) {
  const resource = useFilterList<List<Member>>(
      `/projects/${project.project_id}/members`, [["full_name email","Tên hoặc email"],["permission","Quyền",{PROJECT_MANAGER:"Quản lý dự án",EDITOR:"Chỉnh sửa",VIEWER:"Chỉ xem"}]]),
    { user } = useAuth(),
    action = useAction(),
    [transfer, setTransfer] = useState(false),
    [q, setQ] = useState(""),
    [email, setEmail] = useState(""),
    [owner, setOwner] = useState("");
  const users = useResource<List<User>>(
    transfer ? `/users?q=${encodeURIComponent(q)}&page_size=100` : null,
  );
  const canAssignManager = project.can_assign_manager ?? (user?.user_role_code === "ADMIN");
  const canInvite = project.can_invite ?? (project.can_manage && project.project_scope !== "PERSONAL");
  const companyUsers = useResource<List<Pick<User, "user_id" | "email" | "full_name">>>(
    canInvite && !project.is_project_manager ? `/users/lookup?q=${encodeURIComponent(email)}${project.company_id ? `&company_id=${project.company_id}` : ""}` : null,
  );
  const suggestionsId = useId();
  const canChange = (member: Member) => canInvite && (canAssignManager || (member.permission !== "PROJECT_MANAGER" &&
    (!project.is_project_manager || member.user_role_code === "MEMBER" || member.user_role_code === "VIEWER")));
  return (
    <div className="card panel">
      <div className="section-heading">
        <div>
          <h2>Thành viên dự án</h2>
          <p>
            {project.project_scope === "PERSONAL"
              ? "Dự án cá nhân: chỉ ADMIN được thêm, đổi quyền hoặc gỡ thành viên trong workspace."
              : "Quyền chỉnh sửa và quyền chỉ xem được áp dụng cho toàn bộ nội dung."}
          </p>
        </div>
        {user?.user_role_code === "ADMIN" && (
          <button
            className="button secondary small"
            onClick={() => setTransfer(true)}
          >
            Chuyển chủ dự án
          </button>
        )}
      </div>
      {canAssignManager && <p className="muted small-text">Chọn “Quản lý dự án” để giao quyền cho thành viên trong dự án này. Chọn lại “Chỉnh sửa nội dung” hoặc “Chỉ xem” để thu hồi quyền quản lý. Vai trò tài khoản và chủ dự án vẫn giữ nguyên.</p>}
      <div className="owner-row">
        <Avatar name={project.owner_name} />
        <div>
          <strong>{project.owner_name}</strong>
          <small>Chủ dự án</small>
        </div>
        <ShieldCheck size={19} />
      </div>
      {resource.filters}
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
            }, "Đã thêm hoặc cập nhật thành viên.");
          }}
        >
          <h3>Thêm thành viên</h3>
          <p className="muted small-text">
            {project.is_project_manager ? "Nhập email thành viên cùng công ty để thêm vào dự án này." : "Tìm tài khoản theo email. Đổi quyền trực tiếp trên danh sách thành viên."}
          </p>
          <label>
            Email
            <input
              name="email"
              type="email"
              required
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
            <select name="permission">
              <option value="EDITOR">Chỉnh sửa nội dung</option>
              <option value="VIEWER">Chỉ xem và tải kết quả</option>
              {canAssignManager && <option value="PROJECT_MANAGER">Quản lý dự án</option>}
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
      {transfer && (
        <Modal title="Chuyển chủ dự án" onClose={() => setTransfer(false)}>
          <form
            className="stack"
            onSubmit={(event) => {
              event.preventDefault();
              if (
                !confirm(
                  "Chuyển toàn bộ quyền quản lý dự án cho tài khoản này?",
                )
              )
                return;
              action.run(async () => {
                await api.request(`/projects/${project.project_id}/owner`, {
                  method: "PATCH",
                  body: { user_id: owner },
                });
                setTransfer(false);
                window.location.reload();
              }, "Đã chuyển chủ dự án.");
            }}
          >
            <p className="muted">
              Chọn chủ công ty tương ứng hoặc ADMIN đang hoạt động. Dự án cá nhân có thể chuyển cho MEMBER.
            </p>
            <label>
              Tìm tài khoản
              <input
                value={q}
                onChange={(event) => setQ(event.target.value)}
                placeholder="Tên hoặc email…"
              />
            </label>
            {users.error && (
              <ErrorBox error={users.error} retry={users.reload} />
            )}
            <label>
              Chủ dự án mới
              <select
                required
                value={owner}
                onChange={(event) => setOwner(event.target.value)}
              >
                <option value="">Chọn tài khoản</option>
                {users.data?.items
                  .filter(
                    (item) =>
                      item.is_active &&
                      (project.project_scope === "PERSONAL" ? ["MEMBER", "COMPANY_OWNER", "ADMIN"].includes(item.user_role_code) : item.user_role_code === "ADMIN" || (item.user_role_code === "COMPANY_OWNER" && item.company_id === project.company_id)) &&
                      item.user_id !== project.owner_user_id,
                  )
                  .map((item) => (
                    <option value={item.user_id} key={item.user_id}>
                      {item.full_name} · {item.email}
                    </option>
                  ))}
              </select>
            </label>
            <div className="form-actions">
              <button
                type="button"
                className="button secondary"
                onClick={() => setTransfer(false)}
              >
                Hủy
              </button>
              <button className="button" disabled={action.busy || !owner}>
                Chuyển chủ dự án
              </button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}
