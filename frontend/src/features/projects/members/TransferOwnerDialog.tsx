import { useEffect, useRef, useState } from "react";
import { api } from "../../../shared/api/client";
import type { List, Project, User } from "../../../shared/types";
import { ErrorBox, Loading, Modal, Pagination } from "../../../shared/ui/components";
import { useAction } from "../../../shared/hooks/useAction";
import { useResource } from "../../../shared/hooks/useResource";

export function TransferOwnerDialog({ project, onClose, onTransferred }: {
  project: Project;
  onClose: () => void;
  onTransferred: (saved: Project) => void;
}) {
  const [q, setQ] = useState(""), [page, setPage] = useState(1), [owner, setOwner] = useState("");
  const action = useAction();
  const active = useRef(true);
  useEffect(() => { active.current = true; return () => { active.current = false; }; }, []);
  const users = useResource<List<User>>(`/users?q=${encodeURIComponent(q)}&page=${page}&page_size=20`);
  const candidates = users.data?.items.filter(item => item.is_active && item.user_id !== project.owner_user_id && (
    project.project_scope === "PERSONAL"
      ? ["MEMBER", "COMPANY_OWNER", "ADMIN"].includes(item.user_role_code)
      : item.user_role_code === "ADMIN" || (item.user_role_code === "COMPANY_OWNER" && item.company_id === project.company_id)
  )) ?? [];
  const ready = !users.loading && !users.error && candidates.some(item => item.user_id === owner);
  const close = () => { if (!action.busy) onClose(); };
  return <Modal title="Chuyển người quản lý" onClose={close}>
    <form className="stack" onSubmit={event => {
      event.preventDefault();
      if (!ready || action.busy || !confirm("Chuyển toàn bộ quyền quản lý dự án cho tài khoản này?")) return;
      action.run(async () => {
        const saved = await api.request<Project>(`/projects/${project.project_id}/owner`, { method: "PATCH", body: { user_id: owner } });
        if (active.current) onTransferred(saved);
      }, "Đã chuyển người quản lý.");
    }}>
      <p className="muted">Chọn chủ công ty tương ứng hoặc ADMIN đang hoạt động. Dự án cá nhân có thể chuyển cho MEMBER.</p>
      <label>Tìm tài khoản<input maxLength={200} disabled={action.busy} value={q} placeholder="Tên hoặc email…" onChange={event => {
        setQ(event.target.value); setPage(1); setOwner("");
      }} /></label>
      {users.loading && <Loading />}
      {users.error && <ErrorBox error={users.error} retry={users.reload} />}
      <label>Người quản lý mới<select required value={owner} disabled={action.busy || users.loading || Boolean(users.error)} onChange={event => setOwner(event.target.value)}>
        <option value="">Chọn tài khoản</option>
        {candidates.map(item => <option value={item.user_id} key={item.user_id}>{item.full_name} · {item.email}</option>)}
      </select></label>
      {!users.loading && !users.error && !candidates.length && <p className="muted">Không có tài khoản phù hợp trên trang này. Hãy tìm theo tên, email hoặc chuyển trang.</p>}
      <div className="form-actions">
        <button type="button" className="button secondary" disabled={action.busy} onClick={close}>Hủy</button>
        <button className="button" disabled={action.busy || !ready}>Chuyển quản lý</button>
      </div>
    </form>
    {!users.loading && !users.error && !action.busy && <Pagination page={page} total={users.data?.total ?? 0} onChange={value => { setPage(value); setOwner(""); }} />}
  </Modal>;
}