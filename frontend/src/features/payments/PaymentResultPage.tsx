import { useEffect } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { PageTitle, Loading, ErrorBox } from "../../shared/ui/components";
import { useResource } from "../../shared/hooks/useResource";
import { useAction } from "../../shared/hooks/useAction";
import { paymentService, paymentStatus, type PaymentRecord } from "./service";
import "./payments.css";

export function PaymentResultPage() {
  const { paymentId } = useParams<{ paymentId: string }>();
  const [params] = useSearchParams();
  const ref = params.get("vnp_TxnRef");
  const path = paymentId ? `/payments/${encodeURIComponent(paymentId)}` : ref ? `/payments/by-reference/${encodeURIComponent(ref)}` : null;
  const payment = useResource<PaymentRecord>(path), action = useAction();
  const data = payment.data, success = data?.vnp_payment_status === "SUCCESS";
  const topup = data?.payment_kind === "TOPUP";
  const pending = data?.vnp_payment_status === "PENDING";
  const refunded = data?.refund_status === "SUCCESS";
  const refunding = data?.refund_status === "IN_REVIEW" || data?.refund_status === "PROCESSING";
  useEffect(() => {
    if (!pending && !refunding && !(success && !topup && !data?.job_id && !refunded)) return;
    const timer = setInterval(payment.reload, 3000);
    return () => clearInterval(timer);
  }, [pending, success, topup, data?.job_id, refunded, refunding, payment.reload]);
  return <>
    <PageTitle title={refunded ? "Đã hoàn tiền" : refunding ? "Đang xử lý hoàn tiền" : success ? "Thanh toán thành công" : data?.vnp_payment_status === "FAILED" ? "Thanh toán không thành công" : "Chờ xác nhận thanh toán"}
      subtitle="Trạng thái giao dịch được xác nhận từ hệ thống thanh toán." />
    {!path ? <ErrorBox error="Thiếu mã giao dịch. Hãy mở giao dịch từ lịch sử thanh toán." />
      : payment.loading && !data ? <Loading /> : payment.error ? <ErrorBox error={payment.error} retry={payment.reload} /> : data && <section className="card payment-checkout">
        <dl className="payment-details">
          <dt>Mã giao dịch</dt><dd>{data.vnp_txn_ref}</dd>
          <dt>Số tiền</dt><dd>{data.amount.toLocaleString("vi-VN")} ₫</dd>
          <dt>Trạng thái</dt><dd>{paymentStatus(data)}</dd>
          {data.vnp_bank_code && <><dt>Ngân hàng</dt><dd>{data.vnp_bank_code}</dd></>}
        </dl>
        {pending && <p>Đang chờ xác nhận từ VNPAY. Nếu đã trừ tiền, hãy chờ cập nhật trước khi thanh toán lại.</p>}
        {refunding && <p>Yêu cầu hoàn tiền đang được xác nhận với VNPAY. Điểm tương ứng đang được giữ trong thời gian xử lý.</p>}
        {(pending || refunding) && <button className="button secondary" disabled={action.busy} onClick={() => action.run(async () => {
          const confirmed = await paymentService.reconcile(data.payment_id);
          payment.setData(confirmed);
        })}>Kiểm tra với VNPAY</button>}
        {success && topup && !refunded && !refunding && <>
          <p>Đã cộng <strong>{data.credit_amount?.toLocaleString("vi-VN")} điểm Redis</strong> vào ví.</p>
          <Link className="button" to="/payments">Xem ví và gói nạp</Link>
        </>}
        {success && !topup && !data.job_id && !refunded && !refunding && <>
          <p>Đã ghi nhận thanh toán. Nếu tác vụ chưa bắt đầu, bạn có thể thử lại tại đây.</p>
          <button className="button" disabled={action.busy} onClick={() => action.run(async () => {
            await paymentService.start(data.payment_id); payment.reload();
          }, "Đã tạo tác vụ xử lý.")}>Bắt đầu xử lý</button>
        </>}
        {success && data.job_id && data.project_id && <Link className="button" to={`/projects/${data.project_id}?tab=jobs&media=${encodeURIComponent(data.media_file_id ?? "")}`}>Xem tiến độ xử lý</Link>}
      </section>}
    <p><Link className="text-link" to="/payments">Lịch sử thanh toán</Link></p>
  </>;
}
