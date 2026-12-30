import { useFilterList } from "../../shared/ui/ListFilters";
import { Fragment, useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Search } from "lucide-react";
import { useResource } from "../../shared/hooks/useResource";
import { time } from "../../shared/lib/format";
import { findTextMatches } from "../../shared/lib/textSearch";
import type { List } from "../../shared/types";
import { Empty, ErrorBox, Loading, PageTitle, Pagination } from "../../shared/ui/components";
import "./search.css";

interface SearchResult {
  project_id: string;
  project_title: string;
  project_type: string | null;
  media_file_id: string;
  transcript_id: string;
  segment_id: string;
  segment_no: number;
  segment_text: string;
  snippet: string;
  start_ms: number;
  end_ms: number;
  speaker_id: string | null;
  speaker_label: string | null;
  speaker_name: string | null;
}

function HighlightedSnippet({ text, query }: { text: string; query: string }) {
  let cursor = 0;
  const parts = findTextMatches(text, query).map(({ start, end }) => {
    const before = text.slice(cursor, start);
    cursor = end;
    return <Fragment key={start}>{before}<mark>{text.slice(start, end)}</mark></Fragment>;
  });
  return <>{parts}{text.slice(cursor)}</>;
}

export function SearchPage() {
  const [params, setParams] = useSearchParams();
  const rawQuery = params.get("q") ?? "", q = rawQuery.trim();
  const [draft, setDraft] = useState(rawQuery);
  const requestedPage = Number(params.get("page") ?? 1);
  const page = Number.isSafeInteger(requestedPage) && requestedPage > 0 ? requestedPage : 1;
  const invalidQuery = q.length > 300;
  const { data, error, loading, reload, filters } = useFilterList<List<SearchResult>>(
    q && !invalidQuery ? `/search?q=${encodeURIComponent(q)}&page=${page}&page_size=20` : null, [["project_title","Dự án"],["speaker_name speaker_label","Người nói"],["project_type","Loại dự án",{VIDEO:"Video",IMAGE:"Hình ảnh",LECTURE:"Bài giảng",AUDIO:"Âm thanh"}]], () => setParams({ q }));
  useEffect(() => setDraft(rawQuery), [rawQuery]);

  return <>
    <PageTitle title="Tìm kiếm nội dung" subtitle="Tìm trong bản chép lời của mọi dự án bạn có quyền truy cập." />
    <form className="transcript-search-form" role="search" aria-label="Tìm kiếm bản chép lời" onSubmit={event => {
      event.preventDefault();
      const next = draft.trim();
      if (next && next === q && page === 1) reload();
      else setParams(next ? { q: next } : {});
    }}>
      <div className="search-field">
        <Search size={18} aria-hidden="true" />
        <input name="q" aria-label="Tìm trong bản chép lời" placeholder="Nhập từ khóa trong bản chép lời…"
          maxLength={300} value={draft} onChange={event => setDraft(event.target.value)} />
      </div>
      <button className="button" type="submit" disabled={!draft.trim()}>Tìm kiếm</button>
    </form>
    <div className="transcript-search-results" aria-label="Kết quả tìm kiếm" aria-live="polite">
      {q && !invalidQuery && filters}
      {invalidQuery ? <ErrorBox error="Từ khóa tìm kiếm tối đa 300 ký tự." />
        : !q ? <Empty title="Nhập từ khóa để tìm kiếm" description="Tìm lời nói hoặc nội dung đã được chép lại, rồi mở đúng thời điểm trong dự án." />
          : loading ? <Loading />
            : error ? <ErrorBox error={error} retry={reload} />
              : data && <>
                {data.items.length === 0 ? <Empty title="Không tìm thấy kết quả" description="Thử từ khóa khác hoặc kiểm tra lại nội dung cần tìm." />
                  : <ul className="transcript-search-list">
                    {data.items.map(result => <li key={result.segment_id}>
                      <Link className="transcript-search-result"
                        to={`/projects/${encodeURIComponent(result.project_id)}?tab=content&at=${result.start_ms}&media=${encodeURIComponent(result.media_file_id)}&segment=${encodeURIComponent(result.segment_id)}`}>
                        <div className="transcript-search-result-heading">
                          <h2>{result.project_title}</h2>
                          <span className="transcript-search-time">Mở tại {time(result.start_ms)}</span>
                        </div>
                        <p className="transcript-search-snippet">
                          <HighlightedSnippet text={result.snippet || result.segment_text} query={q} />
                        </p>
                        <p className="muted small-text">Người nói: {result.speaker_name || result.speaker_label || "Chưa xác định"}</p>
                      </Link>
                    </li>)}
                  </ul>}
                <Pagination page={page} total={data.total} onChange={next => setParams({ q, page: String(next) })} />
              </>}
    </div>
  </>;
}
