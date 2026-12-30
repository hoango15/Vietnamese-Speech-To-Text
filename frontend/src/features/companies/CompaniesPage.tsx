import { useFilterList } from "../../shared/ui/ListFilters";
import { useState, type FormEvent } from "react";
import { Building2, Plus, Search, Users } from "lucide-react";
import { api } from "../../shared/api/client";
import { useAction } from "../../shared/hooks/useAction";
import { useResource } from "../../shared/hooks/useResource";
import { Link } from "react-router-dom";
import { Status } from "../../shared/ui/components";
import type { Company, List, Project, User } from "../../shared/types";
import { Empty, ErrorBox, Loading, Modal, PageTitle, Pagination } from "../../shared/ui/components";
import { useAuth } from "../auth/AuthProvider";
import { CompanyProjectsPanel } from "../admin/CompanyProjectsPanel";
import { ProjectForm } from "../projects/components/ProjectForm";
import { PaginatedSelect } from "../../shared/ui/PaginatedSelect";
import { DepthWave } from "../../shared/ui/DepthWave";
import "../../shared/ui/page-depth.css";
import "../admin/admin.css";

export function CompaniesPage() {
  const { user, update } = useAuth(), action = useAction();
  const isAdmin = user?.user_role_code === "ADMIN";
  const [q, setQ] = useState(""), [page, setPage] = useState(1), [selected, setSelected] = useState("");
  const [dialog, setDialog] = useState<"create" | "rename" | "transfer" | null>(null), [creatingProject, setCreatingProject] = useState(false);
  const resource = useFilterList<List<Company>>(`/companies?q=${encodeURIComponent(q)}&page=${page}`, [["owner_name owner_email","Chủ công ty"],["member_count","Số thành viên",1],["project_count","Số dự án",1],["created_at","Ngày tạo","date"]], () => setPage(1));
  const active = resource.data?.items.find(c => c.company_id === selected) ?? (!isAdmin ? resource.data?.items[0] : undefined);
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    await action.run(async () => {
      const transferring = dialog === "transfer";
      const saved = await api.request<Company>(dialog === "create" ? "/companies" : `/companies/${active!.company_id}${transferring ? "/owner" : ""}`, {
        method: dialog === "create" ? "POST" : "PATCH",
        body: transferring ? { owner_user_id: form.get("owner_user_id") } : {
          company_name: form.get("company_name"),
          ...(dialog === "create" && isAdmin ? { owner_user_id: form.get("owner_user_id") } : {}),
        },
      });
      setSelected(saved.company_id); setDialog(null); resource.reload();
      update(await api.request<User>("/auth/me"));
    }, "Đã lưu thông tin công ty.");
  }
  return <div className={isAdmin ? undefined : "page-depth depth-company"} data-role={isAdmin ? undefined : "COMPANY_OWNER"}>
    <PageTitle title={isAdmin ? "Công ty" : "Quản trị công ty"} subtitle={isAdmin ? "Tạo công ty và quản lý thành viên, dự án theo từng công ty." : "Quản lý công ty của bạn; dự án cá nhân của thành viên được giữ riêng."}>
      {(isAdmin || (!user?.company_id && !resource.loading && !resource.error && resource.data?.total === 0)) && <button className="button" onClick={() => setDialog("create")}><Plus size={18} />Tạo công ty</button>}
    </PageTitle>
    {isAdmin && <div className="toolbar"><div className="search-field"><Search size={18} /><input aria-label="Tìm công ty" placeholder="Tìm tên công ty…" value={q} maxLength={200} onChange={e => { setQ(e.target.value); setPage(1); setSelected(""); }} /></div></div>}
    {isAdmin && resource.filters}
      {resource.error ? <ErrorBox error={resource.error} retry={resource.reload} /> : resource.loading ? <Loading /> : resource.data?.items.length ? <>
      {isAdmin && <div className="card table-wrap"><table><thead><tr><th>Công ty</th><th>Chủ công ty</th><th>Thành viên</th><th>Dự án</th><th>Thao tác</th></tr></thead><tbody>
        {resource.data.items.map(c => <tr key={c.company_id}><td><strong>{c.company_name}</strong><small className="cell-small">{c.company_id}</small></td><td>{c.owner_name}<small className="cell-small">{c.owner_email}</small></td><td>{c.member_count}</td><td>{c.project_count}</td><td><button className="button secondary small" onClick={() => setSelected(c.company_id)} aria-label={`Quản lý ${c.company_name}`}>Quản lý</button></td></tr>)}
      </tbody></table><Pagination page={page} total={resource.data.total} onChange={value => { setPage(value); setSelected(""); }} /></div>}
      {active && <>
        <section className="admin-company-scope company-details"><div><strong><Building2 size={18} /> {active.company_name}</strong><small className="cell-small">Mã công ty: {active.company_id}</small><small className="cell-small">Chủ công ty: {active.owner_name} · {active.owner_email}</small></div>
          {!isAdmin && <DepthWave />}
          <div className="row-actions"><button className="button secondary small" onClick={() => setDialog("rename")}>Đổi tên</button><button className="button secondary small" onClick={() => setDialog("transfer")}>Đổi chủ công ty</button></div>
        </section>
        <CompanyMembers key={active.company_id} company={active} onChanged={resource.reload} />
        <div className="section-heading"><h2>Dự án công ty</h2><button className="button small" onClick={() => setCreatingProject(true)}><Plus size={16} />Tạo dự án công ty</button></div>
        <CompanyProjectsPanel owned={false} companyId={active.company_id} />
      </>}
    </> : !isAdmin && user?.company_id ? <Empty title="Chưa được giao quản lý công ty" description="Liên hệ quản trị viên để được giao quản lý công ty. Bạn vẫn có thể sử dụng workspace và các dự án cá nhân." /> : <Empty title="Chưa có công ty" description={isAdmin ? "Tạo công ty và chọn email tài khoản sẽ làm chủ công ty." : "Tạo công ty đầu tiên để bắt đầu thêm thành viên và dự án công ty."} />}
    {dialog && <Modal title={dialog === "create" ? "Tạo công ty" : dialog === "rename" ? "Đổi tên công ty" : "Đổi chủ công ty"} onClose={() => setDialog(null)}><form className="stack" onSubmit={save}>
      {dialog !== "transfer" && <label>Tên công ty<input name="company_name" required maxLength={200} defaultValue={dialog === "rename" ? active?.company_name : ""} autoFocus /></label>}
      {(dialog === "transfer" || (isAdmin && dialog === "create")) && <>
        <PaginatedSelect<User> key={dialog}
          path={dialog === "create" ? "/users?available_company_owner=true" : isAdmin ? "/users?role=COMPANY_OWNER&available_company_owner=true" : `/companies/${active!.company_id}/members?active=true`}
          label="Chủ công ty" searchLabel={dialog === "create" ? "Tìm chủ công ty bằng email" : "Tìm chủ công ty để chọn"}
          emptyLabel={isAdmin ? "Chọn tài khoản chưa thuộc công ty" : "Chọn thành viên trong công ty"} name="owner_user_id" required
          option={owner => ({ value: owner.user_id, label: `${owner.full_name} · ${owner.email}` })} />
        <p className="muted">{dialog === "create"
          ? "Tìm email đã đăng ký và chọn tài khoản. Khi lưu, tài khoản tự được gán vai trò Chủ công ty. Nếu vai trò thay đổi, người dùng cần đăng nhập lại."
          : isAdmin ? "Chỉ định tài khoản có vai trò Chủ công ty và chưa thuộc công ty nào."
            : "Người được chọn sẽ quản lý công ty sau khi đăng nhập lại. Sau khi chuyển giao, bạn sẽ rời công ty và mất quyền quản lý công ty này."}</p>
      </>}
      <div className="form-actions"><button type="button" className="button secondary" onClick={() => setDialog(null)}>Hủy</button><button className="button" disabled={action.busy}>Lưu công ty</button></div>
    </form></Modal>}
    {creatingProject && active && <ProjectForm companyId={active.company_id} onClose={() => setCreatingProject(false)} onSaved={() => { resource.reload(); setCreatingProject(false); }} />}
  </div>;
}

function MemberProjects({ path, member, close }: { path: string; member: User; close: () => void }) {
  const [page, setPage] = useState(1);
  const projects = useResource<List<Pick<Project, "project_id" | "project_title" | "project_status_code">>>(
    `${path}/${member.user_id}/projects?page=${page}`
  );
  return <Modal title={`Dự án của ${member.full_name}`} onClose={close}>
    {projects.error ? <ErrorBox error={projects.error} retry={projects.reload} /> : projects.loading ? <Loading /> :
      projects.data?.items.length ? <div className="stack">
        {projects.data.items.map(project => <div className="section-heading" key={project.project_id}>
          <Link className="text-link" to={`/projects/${project.project_id}`}>{project.project_title}</Link>
          <Status code={project.project_status_code} />
        </div>)}
        <Pagination page={page} total={projects.data.total} onChange={setPage} />
      </div> : <Empty title="Chưa tham gia dự án nào của công ty" description="Khi được thêm vào dự án, thành viên sẽ có tên trong danh sách của dự án đó." />}
  </Modal>;
}

function CompanyMembers({ company, onChanged }: { company: Company; onChanged: () => void }) {
  const [selectedMember, setSelectedMember] = useState<User | null>(null);
  const [q, setQ] = useState(""), [page, setPage] = useState(1), [adding, setAdding] = useState(false);
  const resource = useFilterList<List<User>>(`/companies/${company.company_id}/members?q=${encodeURIComponent(q)}&page=${page}`, [["company_projects_enabled","Tham gia dự án công ty",{true:"Cho phép",false:"Đã chặn"}]], () => setPage(1)), action = useAction();
  const path = `/companies/${company.company_id}/members`;
  function reload() { resource.reload(); onChanged(); }
  return <section className="company-members">
    {selectedMember && <MemberProjects path={path} member={selectedMember} close={() => setSelectedMember(null)} />}
    <div className="section-heading"><div><h2><Users size={18} /> Thành viên công ty</h2><p>Chặn tham gia chỉ áp dụng cho dự án công ty; tài khoản và dự án cá nhân tiếp tục hoạt động.</p></div><button className="button secondary small" onClick={() => setAdding(true)}><Plus size={16} />Thêm thành viên</button></div>
    <div className="toolbar"><div className="search-field"><Search size={18} /><input aria-label="Tìm thành viên công ty" placeholder="Tìm tên hoặc email…" value={q} maxLength={200} onChange={e => { setQ(e.target.value); setPage(1); }} /></div></div>
    {resource.filters}
      {resource.error ? <ErrorBox error={resource.error} retry={resource.reload} /> : resource.loading ? <Loading /> : resource.data?.items.length ? <div className="card table-wrap"><table><thead><tr><th>Thành viên</th><th>Tham gia dự án công ty</th><th>Thao tác</th></tr></thead><tbody>
      {resource.data.items.map(member => <tr key={member.user_id}><td><strong>{member.full_name}</strong><small className="cell-small">{member.email}</small></td><td><span className={`status status-${member.company_projects_enabled === false ? "failed" : "ready"}`}><i />{member.company_projects_enabled === false ? "Đã chặn tham gia" : "Được tham gia"}</span></td><td><div className="row-actions">
        <button className="button secondary small" onClick={() => setSelectedMember(member)}>Xem dự án</button>
        <button className="button secondary small" disabled={action.busy} onClick={() => action.run(async () => { await api.request(`${path}/${member.user_id}`, { method: "PATCH", body: { company_projects_enabled: member.company_projects_enabled === false } }); reload(); })}>{member.company_projects_enabled === false ? "Bỏ chặn" : "Chặn tham gia"}</button>
        <button className="button secondary small danger-text" disabled={action.busy} onClick={() => { if (confirm(`Gỡ ${member.full_name} khỏi công ty? Quyền tham gia các dự án công ty sẽ bị thu hồi.`)) action.run(async () => { await api.request(`${path}/${member.user_id}`, { method: "DELETE" }); reload(); }); }}>Gỡ khỏi công ty</button>
      </div></td></tr>)}
    </tbody></table><Pagination page={page} total={resource.data.total} onChange={setPage} /></div> : <Empty title="Chưa có thành viên" description="Thêm MEMBER đã đăng ký và chưa thuộc công ty nào bằng email." />}
    {adding && <Modal title="Thêm thành viên công ty" onClose={() => setAdding(false)}><form className="stack" onSubmit={event => { event.preventDefault(); const form = new FormData(event.currentTarget); action.run(async () => { await api.request(path, { method: "POST", body: { email: form.get("email") } }); setAdding(false); reload(); }); }}><label>Email thành viên<input name="email" type="email" required maxLength={254} autoFocus /></label><p className="muted">Thành viên phải có tài khoản MEMBER và chưa thuộc công ty nào.</p><div className="form-actions"><button type="button" className="button secondary" onClick={() => setAdding(false)}>Hủy</button><button className="button" disabled={action.busy}>Thêm vào công ty</button></div></form></Modal>}
  </section>;
}
