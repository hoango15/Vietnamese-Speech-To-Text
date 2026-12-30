import { useFilterList } from "../../shared/ui/ListFilters";
import { useRef, useState, type FormEvent } from "react";
import { api } from "../../shared/api/client";
import { useResource } from "../../shared/hooks/useResource";
import { useAction } from "../../shared/hooks/useAction";
import { Empty, ErrorBox, Loading, PageTitle, Pagination, Status } from "../../shared/ui/components";
import { PaginatedSelect } from "../../shared/ui/PaginatedSelect";
import type { List, User } from "../../shared/types";
import { date } from "../../shared/lib/format";
import type { ResourcePackage } from "../payments/service";
import "../profile/profile.css";

type PackageDraft = Pick<ResourcePackage, "code" | "name" | "audience" | "amount_vnd"> & {
  package_kind: "TOPUP" | "SERVICE";
  enabled: boolean;
};
type ManagedPackage = ResourcePackage & PackageDraft;
type CreditCompany = { company_id: string; company_name: string; owner_user_id: string; owner_name: string; owner_email: string };
type CreditEntry = {
  id: string; email: string; full_name: string; company_name: string | null; amount_vnd: number | null;
  credits: number; package_code: string | null; reason: string | null; status: string;
  refund_status: string | null; created_at: string;
};
const blank: PackageDraft = { code: "", name: "", audience: "PERSONAL", package_kind: "TOPUP", amount_vnd: 50000, enabled: true };
const number = new Intl.NumberFormat("vi-VN", { maximumFractionDigits: 2 });
const paymentStatus: Record<string, string> = { PENDING: "Chờ thanh toán", SUCCESS: "Thành công", FAILED: "Thất bại", ADMIN_CREDIT: "Admin cộng điểm" };

export function AdminResources() {
  const [draft, setDraft] = useState(blank), [editing, setEditing] = useState(false);
  const [userId, setUserId] = useState(""), [q, setQ] = useState(""), [page, setPage] = useState(1);
  const [walletType, setWalletType] = useState<"PERSONAL" | "BUSINESS">("PERSONAL");
  const [companyRecipient, setCompanyRecipient] = useState("");
  const [companyId, ownerId] = companyRecipient.split("/");
  const isCompany = walletType === "BUSINESS";
  const recipientId = isCompany ? ownerId : userId;
  const retry = useRef<{ payload: string; id: string } | undefined>(undefined);
  const packages = useFilterList<{ items: ManagedPackage[] }>("/payments/admin/packages", [["name code","Tên hoặc mã gói"],["enabled","Hiển thị",{true:"Đang bật",false:"Đã tắt"}],["amount_vnd","Giá (₫)",1]]);
  const history = useFilterList<List<CreditEntry>>(`/payments/admin/credit-history?page=${page}&q=${encodeURIComponent(q)}`, [["reason package_code","Lý do hoặc mã gói"],["amount_vnd","Số tiền (₫)",1],["created_at","Ngày tạo","date"]], () => setPage(1));
  const save = useAction(), credit = useAction();
  const points = draft.amount_vnd * (draft.audience === "PERSONAL" ? 4 : 10);
  function savePackage(event: FormEvent) {
    event.preventDefault();
    const { code, ...body } = draft;
    void save.run(async () => {
      await api.request(`/payments/admin/packages/${encodeURIComponent(code)}`, { method: "PUT", body });
      packages.reload();
      setEditing(true);
    }, "Đã lưu gói.");
  }
  function creditWallet(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const values = new FormData(form);
    if (!recipientId) return;
    const body = { user_id: recipientId, ...(isCompany ? { company_id: companyId } : {}),
      amount: Number(values.get("amount")), reason: String(values.get("reason")).trim() };
    const payload = JSON.stringify(body);
    if (retry.current?.payload !== payload) retry.current = { payload, id: crypto.randomUUID() };
    const requestId = retry.current.id;
    void credit.run(async () => {
      await api.request("/payments/admin/credits", { method: "POST", body: { ...body, request_id: requestId } });
      retry.current = undefined;
      form.reset();
      setUserId("");
      setCompanyRecipient("");
      setPage(1);
      history.reload();
    }, isCompany ? "Đã tặng Redis vào ví công ty." : "Đã cộng Redis vào ví cá nhân.");
  }
  return <>
    <PageTitle title="Gói và ví Redis" subtitle="Quản lý gói đang bán, lịch sử giao dịch và tặng Redis." />
    <div className="profile-grid">
      <section className="card settings-card" id="admin-resource-editor">
        <h2>{editing ? "Chỉnh sửa gói" : "Tạo gói"}</h2>
        <form className="stack" onSubmit={savePackage}>
          <label>Mã gói<input value={draft.code} readOnly={editing} required pattern="[a-z0-9][a-z0-9_\-]{2,47}" onChange={e => setDraft({ ...draft, code: e.target.value })} /></label>
          <label>Tên hiển thị<input value={draft.name} required maxLength={120} onChange={e => setDraft({ ...draft, name: e.target.value })} /></label>
          <label>Loại gói<select value={draft.package_kind} onChange={e => setDraft({ ...draft, package_kind: e.target.value as PackageDraft["package_kind"] })}>
            <option value="TOPUP">Gói nạp Redis</option><option value="SERVICE">Gói thời lượng xử lý</option>
          </select></label>
          <label>Ví sử dụng<select value={draft.audience} disabled={editing} onChange={e => setDraft({ ...draft, audience: e.target.value as PackageDraft["audience"] })}>
            <option value="PERSONAL">Cá nhân</option><option value="BUSINESS">Công ty</option>
          </select></label>
          <label>Giá (₫)<input type="number" min={1000} max={100000000} value={draft.amount_vnd} required onChange={e => setDraft({ ...draft, amount_vnd: Number(e.target.value) })} /></label>
          <p className="small-text muted">{number.format(points)} Redis · {number.format(points / 10000)} giờ xử lý</p>
          <label className="checkbox-label"><input type="checkbox" checked={draft.enabled} onChange={e => setDraft({ ...draft, enabled: e.target.checked })} /> Mở bán</label>
          <div className="row-actions"><button className="button" disabled={save.busy}>Lưu gói</button>
            {editing && <button type="button" className="button secondary" disabled={save.busy} onClick={() => { setDraft(blank); setEditing(false); }}>Tạo gói khác</button>}</div>
        </form>
      </section>
      <section className="card settings-card">
        <h2>Tặng Redis</h2>
        <form className="stack" onSubmit={creditWallet}>
          <label>Ví nhận<select value={walletType} disabled={credit.busy}
            onChange={e => setWalletType(e.target.value as typeof walletType)}>
            <option value="PERSONAL">Ví cá nhân</option>
            <option value="BUSINESS">Ví công ty</option>
          </select></label>
          {isCompany ? <PaginatedSelect<CreditCompany> key="business" path="/companies" label="Công ty và chủ công ty"
            searchLabel="Tìm theo tên công ty" emptyLabel="Chọn công ty" value={companyRecipient} required onChange={setCompanyRecipient}
            option={item => ({ value: `${item.company_id}/${item.owner_user_id}`,
              label: `${item.company_name} · ${item.owner_name} · ${item.owner_email}` })} />
          : <PaginatedSelect<User> key="personal" path="/users?active=true" label="Người nhận" searchLabel="Tìm theo tên hoặc email"
            emptyLabel="Chọn người nhận" value={userId} required onChange={setUserId}
            option={item => ({ value: item.user_id, label: `${item.full_name} · ${item.email}` })} />}
          <label>Điểm Redis<input name="amount" type="number" min={1} max={1000000000} required /></label>
          <label>Lý do<textarea name="reason" minLength={3} maxLength={500} required /></label>
          <button className="button" disabled={!recipientId || credit.busy}>{isCompany ? "Tặng Redis" : "Cộng Redis"}</button>
        </form>
      </section>
    </div>
    <section className="card settings-card">
      <h2>Danh mục gói</h2>
      {packages.filters}
      {packages.error ? <ErrorBox error={packages.error} retry={packages.reload} /> : packages.loading ? <Loading /> :
        <div className="table-wrap"><table><thead><tr><th>Gói</th><th>Loại</th><th>Giá</th><th>Trạng thái</th><th /></tr></thead>
          <tbody>{packages.data?.items.map(item => <tr key={item.code}>
            <td><strong>{item.name}</strong><br /><small>{item.code}</small></td>
            <td>{item.audience === "PERSONAL" ? "Cá nhân" : "Công ty"} · {item.package_kind === "TOPUP" ? "Nạp Redis" : "Thời lượng"}</td>
            <td>{number.format(item.amount_vnd)} ₫</td><td>{item.enabled ? "Đang mở bán" : "Đã ẩn"}</td>
            <td><button type="button" className="button secondary small" disabled={save.busy} onClick={() => {
              const { code, name, audience, amount_vnd, package_kind, enabled } = item;
              setDraft({ code, name, audience, amount_vnd, package_kind, enabled }); setEditing(true);
              document.getElementById("admin-resource-editor")?.scrollIntoView({ block: "nearest" });
            }}>Chỉnh sửa</button></td>
          </tr>)}</tbody>
        </table></div>}
    </section>
    <section className="card settings-card">
      <h2>Lịch sử nạp và cộng Redis</h2>
      <label>Tìm người nạp hoặc công ty<input value={q} maxLength={200} onChange={e => { setQ(e.target.value); setPage(1); }} /></label>
      {history.filters}
      {history.error ? <ErrorBox error={history.error} retry={history.reload} /> : history.loading ? <Loading /> :
        !history.data?.items.length ? <Empty title="Chưa có giao dịch phù hợp" /> :
        <div className="table-wrap"><table><thead><tr><th>Người dùng</th><th>Ví</th><th>Gói hoặc lý do</th><th>Số tiền</th><th>Redis</th><th>Trạng thái</th><th>Thời gian</th></tr></thead>
          <tbody>{history.data.items.map(item => <tr key={item.id}>
            <td>{item.full_name}<br /><small>{item.email}</small></td><td>{item.company_name || "Cá nhân"}</td>
            <td>{item.reason || item.package_code}</td><td>{item.amount_vnd == null ? "—" : number.format(item.amount_vnd) + " ₫"}</td>
            <td>{number.format(item.credits)}</td><td>{item.refund_status === "SUCCESS" ? "Đã hoàn tiền" : paymentStatus[item.status] ?? <Status code={item.status} />}</td>
            <td>{date(item.created_at)}</td>
          </tr>)}</tbody></table></div>}
      {history.data && <Pagination page={page} total={history.data.total} pageSize={20} onChange={setPage} />}
    </section>
  </>;
}
