import { useState, type FormEvent } from "react";
import { ArrowRight, Pencil, Plus, Search, Trash2 } from "lucide-react";
import { api } from "../../shared/api/client";
import type { Glossary, List } from "../../shared/types";
import { Empty, ErrorBox, Loading, PageTitle, Pagination } from "../../shared/ui/components";
import { useAction } from "../../shared/hooks/useAction";
import { useAuth } from "../auth/AuthProvider";
import { useResource } from "../../shared/hooks/useResource";

export function GlossaryPage() {
  const { user } = useAuth(),
    admin = user?.user_role_code === "ADMIN",
    companyOwner = user?.user_role_code === "COMPANY_OWNER",
    inCompany = !admin && Boolean(user?.company_id),
    action = useAction(),
    [scope, setScope] = useState<"global" | "company">(companyOwner && inCompany ? "company" : "global"),
    [query, setQuery] = useState(""),
    [page, setPage] = useState(1),
    [selected, setSelected] = useState(""),
    [editing, setEditing] = useState<{
      id: string;
      text: string;
      aliases: string;
    } | null>(null);
  const companyScope = inCompany && scope === "company";
  const canCreate = companyScope ? companyOwner : admin;
  const { data, error, loading, reload } = useResource<List<Glossary>>(
    "/glossaries?page_size=100" + (inCompany ? "&scope=" + scope : "")
    + (query.trim() ? "&q=" + encodeURIComponent(query.trim()) : "") + (page > 1 ? "&page=" + page : ""),
  );
  const glossary =
    data?.items.find((item) => item.glossary_id === selected) ?? data?.items[0];
  const manage = Boolean(glossary && (glossary.company_id
    ? companyOwner && glossary.company_id === user?.company_id
    : admin));
  const detail = useResource<Glossary>(
      glossary ? "/glossaries/" + glossary.glossary_id : null,
    ),
    terms = detail.data?.terms ?? glossary?.terms ?? [];
  const keyword = query.trim().toLocaleLowerCase("vi");
  const matches = (text: string) => text.toLocaleLowerCase("vi").includes(keyword);
  const visibleTerms = !keyword || (glossary && matches(glossary.glossary_name))
    ? terms : terms.filter(item => matches(item.canonical_text) || item.aliases.some(matches));
  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget,
      values = new FormData(form);
    await action.run(async () => {
      const result = await api.request<Glossary>("/glossaries", {
        method: "POST",
        body: { glossary_name: values.get("name") },
      });
      setSelected(result.glossary_id);
      setQuery("");
      setPage(1);
      form.reset();
      reload();
    }, "Đã tạo từ điển.");
  }
  async function term(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!glossary) return;
    const form = event.currentTarget,
      values = new FormData(form);
    await action.run(async () => {
      await api.request(
        editing
          ? "/glossary-terms/" + editing.id
          : `/glossaries/${glossary.glossary_id}/terms`,
        {
          method: editing ? "PATCH" : "POST",
          body: {
            canonical_text: values.get("text"),
            aliases: String(values.get("aliases"))
              .split(",")
              .map((s) => s.trim())
              .filter(Boolean),
          },
        },
      );
      setEditing(null);
      form.reset();
      detail.reload();
    }, "Đã lưu thuật ngữ.");
  }
  return (
    <>
      <PageTitle
        title="Từ điển thuật ngữ"
        subtitle={companyScope ? "Chỉ thành viên công ty có thể xem và dùng các từ điển này."
          : "Từ điển do quản trị viên chia sẻ cho mọi người."}
      />
      {inCompany && <div className="row-actions" aria-label="Phạm vi từ điển" role="group">
        {([["global", "Từ điển dùng chung"], ["company", "Từ điển công ty"]] as const).map(([value, label]) =>
          <button key={value} type="button" className={scope === value ? "button" : "button secondary"}
            aria-pressed={scope === value} disabled={action.busy} onClick={() => {
              setScope(value);
              setPage(1);
              setSelected("");
              setEditing(null);
            }}>{label}</button>
        )}
      </div>}
      <div className="toolbar">
        <div className="search-field">
          <Search size={18} />
          <input aria-label="Tìm từ điển hoặc thuật ngữ" placeholder="Tìm từ điển, thuật ngữ hoặc biến thể…"
            maxLength={300} value={query} onChange={event => {
              setQuery(event.target.value);
              setPage(1);
              setSelected("");
              setEditing(null);
            }} />
        </div>
      </div>
      {error ? (
        <ErrorBox error={error} retry={reload} />
      ) : loading ? (
        <Loading />
      ) : (
        <div className="glossary-layout">
          <section className="card glossary-sidebar">
            <h2>Từ điển của tổ chức</h2>
            {data?.items.map((item) => (
              <button
                className={
                  "glossary-option " +
                  (item.glossary_id === glossary?.glossary_id ? "selected" : "")
                }
                key={item.glossary_id}
                onClick={() => {
                  setSelected(item.glossary_id);
                  setEditing(null);
                }}
              >
                {item.glossary_name}
                <ArrowRight size={15} />
              </button>
            ))}
            {(page > 1 || (data?.total ?? 0) > 100) && <Pagination page={page} pageSize={100} total={data?.total ?? 0}
              onChange={next => { setPage(next); setSelected(""); setEditing(null); }} />}
            {canCreate && (
              <form className="stack compact" onSubmit={create}>
                <label>
                  Tạo từ điển
                  <input name="name" required placeholder="Tên từ điển" />
                </label>
                <button className="button secondary" disabled={action.busy}>
                  <Plus size={16} />
                  Tạo từ điển
                </button>
              </form>
            )}
          </section>
          <section className="card glossary-content">
            {glossary ? (
              <>
                <div className="section-heading">
                  <div>
                    <h2>{glossary.glossary_name}</h2>
                    <p>{visibleTerms.length} thuật ngữ</p>
                  </div>
                  {manage && (
                    <div className="row-actions">
                      <button
                        className="icon-button"
                        aria-label="Đổi tên từ điển"
                        disabled={action.busy}
                        onClick={() => {
                          const name = prompt(
                            "Tên từ điển",
                            glossary.glossary_name,
                          );
                          if (name?.trim())
                            action.run(async () => {
                              await api.request(
                                "/glossaries/" + glossary.glossary_id,
                                {
                                  method: "PATCH",
                                  body: { glossary_name: name.trim() },
                                },
                              );
                              reload();
                            });
                        }}
                      >
                        <Pencil size={17} />
                      </button>
                      <button
                        className="icon-button danger"
                        aria-label="Xóa từ điển"
                        disabled={action.busy}
                        onClick={() => {
                          if (confirm("Xóa từ điển và tất cả thuật ngữ?"))
                            action.run(async () => {
                              await api.request(
                                "/glossaries/" + glossary.glossary_id,
                                { method: "DELETE" },
                              );
                              setSelected("");
                              reload();
                            });
                        }}
                      >
                        <Trash2 size={17} />
                      </button>
                    </div>
                  )}
                </div>
                {detail.error && (
                  <ErrorBox error={detail.error} retry={detail.reload} />
                )}
                {detail.loading && <Loading />}
                {!detail.loading && !detail.error && !visibleTerms.length && (keyword
                  ? <Empty title="Không có thuật ngữ khớp" />
                  : <Empty title="Chưa có thuật ngữ" description="Thêm thuật ngữ chuẩn và các cách viết để dùng khi nhận dạng." />)}
                <div className="terms">
                  {visibleTerms.map((item) => (
                    <div className="term" key={item.glossary_term_id}>
                      <div>
                        <strong>{item.canonical_text}</strong>
                        <p>{item.aliases.join(", ") || "Không có biến thể"}</p>
                      </div>
                      {manage && (
                        <div className="row-actions">
                          <button
                            className="icon-button"
                            aria-label={"Sửa " + item.canonical_text}
                            disabled={action.busy}
                            onClick={() =>
                              setEditing({
                                id: item.glossary_term_id,
                                text: item.canonical_text,
                                aliases: item.aliases.join(", "),
                              })
                            }
                          >
                            <Pencil size={16} />
                          </button>
                          <button
                            className="icon-button danger"
                            aria-label={"Xóa " + item.canonical_text}
                            disabled={action.busy}
                            onClick={() => {
                              if (confirm("Xóa thuật ngữ này?"))
                                action.run(async () => {
                                  await api.request(
                                    "/glossary-terms/" + item.glossary_term_id,
                                    { method: "DELETE" },
                                  );
                                  detail.reload();
                                });
                            }}
                          >
                            <Trash2 size={16} />
                          </button>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
                {manage && (
                  <form
                    className="stack term-form"
                    key={editing?.id ?? "new"}
                    onSubmit={term}
                  >
                    <h3>{editing ? "Sửa thuật ngữ" : "Thêm thuật ngữ"}</h3>
                    <label>
                      Thuật ngữ chuẩn
                      <input
                        name="text"
                        required
                        defaultValue={editing?.text}
                        placeholder="Ví dụ: Thanh Âm"
                      />
                    </label>
                    <label>
                      Biến thể, cách nhau bằng dấu phẩy
                      <input
                        name="aliases"
                        defaultValue={editing?.aliases}
                        placeholder="thanh am, thanhâm"
                      />
                    </label>
                    <div className="form-actions">
                      {editing && (
                        <button
                          type="button"
                          className="button secondary"
                          onClick={() => setEditing(null)}
                        >
                          Hủy
                        </button>
                      )}
                      <button className="button" disabled={action.busy || detail.loading || Boolean(detail.error)}>
                        {editing ? "Lưu thay đổi" : "Thêm thuật ngữ"}
                      </button>
                    </div>
                  </form>
                )}
              </>
            ) : (
              <Empty
                title={keyword ? "Không tìm thấy từ điển" : "Chưa có từ điển"}
                description={keyword ? "Thử tên từ điển, thuật ngữ hoặc biến thể khác." : "Quản lý có thể tạo từ điển dùng chung cho tổ chức."}
              />
            )}
          </section>
        </div>
      )}
    </>
  );
}
