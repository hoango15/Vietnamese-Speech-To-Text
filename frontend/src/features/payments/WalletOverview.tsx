import { ArrowUpRight, Building2, Zap } from "lucide-react";
import { Link } from "react-router-dom";
import { useResource } from "../../shared/hooks/useResource";
import type { ResourceSummary } from "./service";
import "./wallet-overview.css";

const number = new Intl.NumberFormat("vi-VN", { maximumFractionDigits: 2 });

export function WalletOverview() {
  const { data, error, loading, reload } = useResource<ResourceSummary>("/payments/resources");
  return <section className="wallet-overview" aria-label="Số dư và lượt xử lý">
    <div className="wallet-overview-heading">
      <h2><Zap size={20} aria-hidden="true" /> Tài nguyên xử lý</h2>
      <Link to="/payments">Xem gói nạp <ArrowUpRight size={16} aria-hidden="true" /></Link>
    </div>
    {loading && !data?.personal ? <p role="status">Đang tải số dư…</p>
      : error || !data?.personal ? <button type="button" className="button secondary small" onClick={reload}>Tải lại số dư</button>
      : <>
        <div className="wallet-balances">
          <div><span>Ví cá nhân</span><strong>{number.format(data.personal.balance)} <small>Redis</small></strong>
            <span>{number.format(data.personal.balance / 10000)} giờ xử lý quy đổi</span></div>
          {data.company && <div><span><Building2 size={15} aria-hidden="true" /> {data.company.company_name}</span>
            <strong>{number.format(data.company.balance)} <small>Redis</small></strong>
            <span>Ví chung công ty</span></div>}
        </div>
        {data.unlimited ? <p className="wallet-note">Quản trị viên · xử lý không giới hạn lượt, không trừ Redis.</p>
          : data.enabled ? <div className="wallet-quota">
          <div><span>Lượt miễn phí hôm nay</span><strong>{data.free_remaining}/{data.free_daily_limit} lượt còn lại</strong></div>
          <progress max={data.free_daily_limit} value={data.free_remaining} aria-label="Lượt miễn phí còn lại hôm nay" />
          <small>Tối đa {data.free_max_minutes} phút/lượt · Đặt lại lúc 00:00 giờ Việt Nam</small>
        </div> : <p className="wallet-note">Xử lý đang miễn phí. Nạp điểm hiện tạm tắt.</p>}
      </>}
  </section>;
}
