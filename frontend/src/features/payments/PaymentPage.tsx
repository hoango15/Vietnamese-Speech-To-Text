import { useFilterList } from "../../shared/ui/ListFilters";
import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { Building2, Clock3, UserRound, Zap } from "lucide-react";
import { PageTitle, Loading, ErrorBox, Empty, Status } from "../../shared/ui/components";
import { useResource } from "../../shared/hooks/useResource";
import { useAction } from "../../shared/hooks/useAction";
import { message } from "../../shared/lib/errors";
import type { List } from "../../shared/types";
import { CheckoutButton } from "./CheckoutButton";
import { DemoQrButton } from "./DemoQr";
import { paymentService, paymentStatus, startProcessing, type PaymentRecord, type PaymentRequest, type PaymentQuote, type ResourceSummary, type ResourcePackage, type RecognitionUsage } from "./service";
import "./payments.css";

const money = (amount: number) => amount.toLocaleString("vi-VN") + " ₫";

export function PaymentPage() {
  const [params] = useSearchParams();
  const navigate = useNavigate(), action = useAction();
  const [page, setPage] = useState(1), [status, setStatus] = useState("");
  const [audience, setAudience] = useState<ResourcePackage["audience"]>("PERSONAL");
  const [quote, setQuote] = useState<PaymentQuote | null>(null), [error, setError] = useState("");
  const request = useMemo(() => {
    try {
      if (!params.get("project_id")) return null;
      const options = JSON.parse(params.get("options") ?? "null");
      if (!options || typeof options.media_file_id !== "string" || Array.isArray(options)) return null;
      return { ...options, project_id: params.get("project_id")! } as PaymentRequest;
    } catch { return null; }
  }, [params]);
  const history = useFilterList<List<PaymentRecord>>(`/payments/history?page=${page}&page_size=20${status ? "&status=" + status : ""}`, [["vnp_txn_ref vnp_bank_code","Mã giao dịch hoặc ngân hàng"],["payment_kind","Loại giao dịch",{PROCESSING:"Xử lý",TOPUP:"Nạp tiền"}],["amount","Số tiền (₫)",1],["created_at","Ngày tạo","date"]], () => setPage(1));
  const resources = useResource<ResourceSummary>("/payments/resources");
  const usage = useFilterList<{ items: RecognitionUsage[] }>("/payments/resources/usage", [["file_name","Tên tệp"],["asr_model_name asr_provider","Mô hình hoặc nhà cung cấp"],["created_at","Ngày tạo","date"]]);
  const catalog = useResource<{ items: ResourcePackage[] }>("/payments/packages");
  const selectedWallet = audience === "PERSONAL" ? resources.data?.personal : resources.data?.company;
  const packages = catalog.data?.items.filter(item => item.audience === audience) ?? [];
  const largestPackage = Math.max(1, ...packages.map(item => item.video_hours));
  useEffect(() => {
    setQuote(null); setError("");
    if (!request) return;
    const controller = new AbortController();
    paymentService.quote(request, controller.signal).then(value => {
      if (!controller.signal.aborted) { setQuote(value); setAudience(value.wallet_type); }
    }).catch(error => { if (!controller.signal.aborted) setError(message(error)); });
    return () => controller.abort();
  }, [request]);
  return <>
    <PageTitle title="Ví Redis và thanh toán" subtitle="Nạp điểm qua VNPAY để xử lý âm thanh, video và theo dõi giao dịch." />
    <section className="card payment-checkout">
      <h2>Tài nguyên của bạn</h2>
      {resources.loading ? <Loading /> : resources.error ? <ErrorBox error={resources.error} retry={resources.reload} /> : resources.data && <>
        {!resources.data.enabled && <p>Hệ thống đang tắt tính phí. Chức năng nạp tiền chưa khả dụng.</p>}
        {resources.data.unlimited ? <p><strong>Không giới hạn lượt xử lý, không trừ điểm Redis.</strong></p> : <>
          <p><strong>{resources.data.free_remaining}/{resources.data.free_daily_limit}</strong> lượt miễn phí còn lại hôm nay, tối đa {resources.data.free_max_minutes} phút/lượt.</p>
          <p className="muted small-text">Đặt lại lúc 00:00 giờ Việt Nam. Tệp vượt giới hạn miễn phí dùng điểm cho toàn bộ thời lượng.</p>
        </>}
        <dl className="payment-details">
          <dt>Ví cá nhân</dt><dd>{resources.data.personal.balance.toLocaleString("vi-VN")} điểm Redis</dd>
          {resources.data.company && <><dt>Ví chung · {resources.data.company.company_name}</dt><dd>{resources.data.company.balance.toLocaleString("vi-VN")} điểm Redis</dd></>}
        </dl>
      </>}
    </section>
    {params.has("project_id") && <section className="card payment-checkout">
      <h2>Xử lý tệp bằng tài nguyên</h2>
      {!request ? <ErrorBox error="Thông tin xử lý không hợp lệ. Hãy mở lại thanh toán từ dự án." />
        : error ? <ErrorBox error={error} /> : !quote ? <Loading /> : <>
          <p><strong>{quote.file_name}</strong></p>
          <dl className="payment-details">
            <dt>Thời lượng</dt><dd>{(quote.duration_ms / 60000).toLocaleString("vi-VN", { maximumFractionDigits: 2 })} phút</dd>
            {quote.asr_model && <><dt>Nhận dạng</dt><dd>{quote.asr_provider} · {quote.asr_model}</dd></>}
            {quote.diarization_requested && <><dt>Phân biệt người nói</dt><dd>Đã bật · Không phụ phí riêng</dd></>}
            {!quote.unlimited && <><dt>Ví sử dụng</dt><dd>{quote.wallet_type === "BUSINESS" ? "Doanh nghiệp" : "Cá nhân"}</dd>
              <dt>Số dư ví</dt><dd>{quote.balance.toLocaleString("vi-VN")} điểm Redis</dd></>}
            <dt>Chi phí</dt><dd><strong>{quote.unlimited ? "Miễn phí cho quản trị viên" : !quote.billing_enabled ? "Đang tắt tính phí" : quote.is_free ? "1 lượt miễn phí" : `${quote.cost_credits.toLocaleString("vi-VN")} điểm Redis`}</strong></dd>
          </dl>
          <p className="muted small-text">100.000 Redis = 10 giờ xử lý. Làm tròn lên từng điểm. Chạy lại tác vụ thất bại không thu thêm.</p>
          {quote.asr_provider === "Deepgram" && <p>Âm thanh sẽ được gửi đến Deepgram. Nếu dịch vụ hết hạn mức, Thanh Âm có thể chuyển sang AssemblyAI hoặc Gladia với cùng số điểm.</p>}
          {quote.provider_ready === false ? <p>Deepgram chưa sẵn sàng trên máy chủ.</p>
            : !quote.can_start && <p>Không đủ điểm. {quote.wallet_type === "BUSINESS" ? "Chủ doanh nghiệp cần nạp vào ví chung." : "Chọn gói nạp bên dưới."}</p>}
          <button className="button" disabled={!quote.can_start || action.busy} onClick={() => action.run(async () => {
            const { project_id, ...options } = request;
            await startProcessing(project_id, options.billing_mode === "paid" || quote.asr_provider === "Deepgram"
              ? { ...options, confirmed_credits: quote.cost_credits } : options);
            navigate(`/projects/${project_id}?tab=jobs&media=${encodeURIComponent(request.media_file_id)}`);
          })}>{action.busy ? "Đang tạo tác vụ…" : "Bắt đầu xử lý"}</button>
        </>}
      {request && <p><Link className="text-link" to={`/projects/${request.project_id}?media=${encodeURIComponent(request.media_file_id)}`}>Quay lại dự án</Link></p>}
    </section>}
    <section className="card payment-history payment-catalog">
      <h2>Gói nạp Redis</h2>
      <div className="payment-audiences" role="group" aria-label="Loại gói nạp">
        <button type="button" aria-pressed={audience === "PERSONAL"} onClick={() => setAudience("PERSONAL")}>
          <UserRound size={21} aria-hidden="true" /><span><strong>Cá nhân</strong><small>Ví riêng cho dự án cá nhân</small></span>
        </button>
        <button type="button" aria-pressed={audience === "BUSINESS"} onClick={() => setAudience("BUSINESS")}>
          <Building2 size={21} aria-hidden="true" /><span><strong>Công ty</strong><small>Ví dùng chung cho dự án công ty</small></span>
        </button>
      </div>
      <div className="payment-catalog-note">
        <span><Zap size={16} aria-hidden="true" /> {packages.length > 0 && <>1 ₫ = {packages[0].multiplier} Redis · </>}Điểm không hết hạn</span>
        {resources.data && !resources.data.enabled ? <strong>Nạp điểm đang tắt</strong>
          : audience === "BUSINESS" && resources.data && !selectedWallet?.can_topup && <strong>Chỉ chủ công ty có quyền nạp ví chung</strong>}
      </div>
      <p className="muted small-text">Giờ, ngày và năm là thời lượng xử lý quy đổi. Nạp một lần, điểm không hết hạn và không tự gia hạn.</p>
      {catalog.loading ? <Loading /> : catalog.error ? <ErrorBox error={catalog.error} retry={catalog.reload} />
        : <div className="payment-packages">{packages.map(item => <article className="payment-package" key={item.code}>
          <h3>{item.name}</h3>
          <strong className="payment-package-price">{money(item.amount_vnd)}</strong>
          <div className="payment-package-metrics">
            <span><Zap size={17} aria-hidden="true" /> {item.credits.toLocaleString("vi-VN")} Redis</span>
            <span><Clock3 size={17} aria-hidden="true" /> {item.video_hours.toLocaleString("vi-VN")} giờ xử lý</span>
            <progress max={largestPackage} value={item.video_hours} aria-label={`Thời lượng của ${item.name} so với gói lớn nhất`} />
          </div>
          <CheckoutButton packageCode={item.code} disabled={!resources.data?.enabled || !selectedWallet?.can_topup} />
          <DemoQrButton code={item.code} />
        </article>)}</div>}
      <details className="payment-voice-details">
        <summary>Credit, cấp gói và API key cho xử lý giọng nói</summary>
        <dl>
          <dt>Nhận dạng giọng nói</dt><dd>Whisper cục bộ chuyển âm thanh thành văn bản. Chế độ này không cần API key.</dd>
          <dt>Phân biệt người nói</dt><dd>Gán nhãn người nói trong bản ghi khi bật tùy chọn xử lý. Mô hình chạy cục bộ, không cần API key và không xuất track riêng.</dd>
          <dt>Credit và cấp gói</dt><dd>100.000 Redis quy đổi 10 giờ xử lý. Gói nạp cấp số điểm khác nhau. Khi tính phí, điểm được trừ theo thời lượng tệp, không cộng phí riêng cho phân biệt người nói.</dd>
        </dl>
      </details>
    </section>
    <section className="card payment-history">
      <h2>Nhận dạng giọng nói gần đây</h2>
      {usage.filters}
      {usage.loading ? <Loading /> : usage.error ? <ErrorBox error={usage.error} retry={usage.reload} />
        : !usage.data?.items.length ? <Empty title="Chưa có tác vụ nhận dạng" />
          : <div className="payment-table"><table><thead><tr><th>Tệp</th><th>Model</th><th>Thời lượng</th><th>Trạng thái</th><th>Redis đã trừ</th></tr></thead>
            <tbody>{usage.data.items.map(item => <tr key={item.job_id}>
              <td><Link className="text-link" to={`/projects/${item.project_id}?tab=jobs`}>{item.file_name}</Link></td>
              <td>{item.asr_provider} · {item.asr_model_name}{item.is_diarization_requested && <small> · Phân biệt người nói</small>}</td>
              <td>{(item.duration_ms / 60000).toLocaleString("vi-VN", { maximumFractionDigits: 2 })} phút</td>
              <td><Status code={item.job_status_code} /></td>
              <td>{item.refunded_credits === 0 ? "Đã trả lượt miễn phí"
                : item.refunded_credits ? `Đã hoàn ${item.refunded_credits.toLocaleString("vi-VN")} điểm`
                : item.charged_credits == null ? "—" : item.charged_credits.toLocaleString("vi-VN")}</td>
            </tr>)}</tbody></table></div>}
    </section>
    <section className="card payment-history">
      <div className="section-heading"><h2>Lịch sử thanh toán</h2>
        <select aria-label="Lọc trạng thái thanh toán" value={status} onChange={event => { setStatus(event.target.value); setPage(1); }}>
          <option value="">Tất cả trạng thái</option><option value="PENDING">Chờ xác nhận</option>
          <option value="SUCCESS">Thành công</option><option value="FAILED">Thất bại / đã hủy</option>
        </select>
      </div>
      {history.filters}
      {history.loading ? <Loading /> : history.error ? <ErrorBox error={history.error} retry={history.reload} />
        : !history.data?.items.length ? <Empty title="Chưa có giao dịch" description="Chọn gói nạp Redis để bắt đầu." />
          : <div className="payment-table"><table><thead><tr><th>Mã giao dịch</th><th>Số tiền</th><th>Trạng thái</th><th>Ngày tạo</th><th>Chi tiết</th></tr></thead>
            <tbody>{history.data.items.map(payment => <tr key={payment.payment_id}>
              <td>{payment.vnp_txn_ref}</td><td>{money(payment.amount)}</td><td>{paymentStatus(payment)}</td>
              <td>{new Date(payment.created_at).toLocaleString("vi-VN")}</td>
              <td><Link className="text-link" to={`/payments/${payment.payment_id}`}>Xem giao dịch</Link></td>
            </tr>)}</tbody></table></div>}
      <div className="payment-pagination">
        <button className="button secondary small" disabled={page === 1} onClick={() => setPage(value => value - 1)}>Trước</button>
        <span>Trang {page} · {history.data?.total ?? 0} giao dịch</span>
        <button className="button secondary small" disabled={page * 20 >= (history.data?.total ?? 0)} onClick={() => setPage(value => value + 1)}>Sau</button>
      </div>
    </section>
  </>;
}
