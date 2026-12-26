import { useEffect, useState } from "react";
import { useParams } from "react-router-dom";
import { QRCodeSVG } from "qrcode.react";
import { QrCode } from "lucide-react";
import { api, ApiError } from "../../shared/api/client";
import { Modal } from "../../shared/ui/components";
import { useAction } from "../../shared/hooks/useAction";
import "./payments.css";

type Demo = { name: string; amount: number; confirmed: boolean; seconds: number };
type Ticket = Demo & { token: string };

export function DemoQrButton({ code }: { code: string }) {
  const [ticket, setTicket] = useState<Ticket>();
  const { busy, run } = useAction();
  return <>
    <button type="button" className="button secondary demo-trigger" disabled={busy}
      onClick={() => run(async () => {
        setTicket(await api.request<Ticket>("/payments/demo-qr", {
          method: "POST", body: { package_code: code },
        }));
      })}>
      <QrCode size={18} />{busy ? "Đang tạo mã…" : "Quét QR giả lập"}
    </button>
    {ticket && <Modal title="Thanh toán giả lập" onClose={() => setTicket(undefined)}>
      <DemoSession token={ticket.token} initial={ticket} />
    </Modal>}
  </>;
}

export default function DemoPaymentPage() {
  const { token } = useParams();
  return <main className="card demo-page">
    <h1>Thanh toán giả lập</h1>
    {token && <DemoSession key={token} token={token} />}
  </main>;
}

function DemoSession({ token, initial }: { token: string; initial?: Demo }) {
  const [demo, setDemo] = useState(initial);
  const [expired, setExpired] = useState(false);
  const [offline, setOffline] = useState(false);
  const [busy, setBusy] = useState(false);
  const confirmed = demo?.confirmed === true;
  const path = "/payments/demo-qr/" + encodeURIComponent(token);
  const url = location.origin + "/demo-qr/" + encodeURIComponent(token);
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(location.hostname);

  useEffect(() => {
    if (expired || confirmed || busy) return;
    const controller = new AbortController();
    let timer: number;
    async function poll() {
      try {
        const state = await api.request<Demo>(path, { signal: controller.signal, cache: "no-store" });
        if (controller.signal.aborted) return;
        setDemo(state);
        setOffline(false);
        if (state.confirmed) return;
      } catch (error) {
        if (controller.signal.aborted) return;
        if (error instanceof ApiError && [410, 422].includes(error.status)) {
          setExpired(true);
          return;
        }
        setOffline(true);
      }
      timer = window.setTimeout(poll, 2000);
    }
    void poll();
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [path, expired, confirmed, busy]);

  async function confirm() {
    setBusy(true);
    try {
      setDemo(await api.request<Demo>(path + "/confirm", { method: "POST" }));
      setOffline(false);
    } catch (error) {
      if (error instanceof ApiError && error.status === 410) setExpired(true);
      else setOffline(true);
    } finally { setBusy(false); }
  }

  return <div className="demo-session">
    <small>Chỉ dùng thử · Không chuyển tiền hoặc cộng điểm Redis</small>
    {expired ? <p role="alert">Mã không hợp lệ hoặc đã hết hạn. Hãy tạo mã mới ở trang thanh toán.</p> : <>
      {offline && <p role="alert">Không kết nối được máy chủ. Đang thử lại…</p>}
      {!demo ? <p>Đang kiểm tra mã…</p> : <>
        <span>{demo.name}</span>
        <strong>{demo.amount.toLocaleString("vi-VN")} ₫</strong>
        {demo.confirmed ? <p role="status">Đã xác nhận thanh toán giả lập thành công.</p> : initial ? <>
          <QRCodeSVG value={url} size={232} level="M" marginSize={4} title="Quét để xác nhận giả lập" />
          <span>Dùng camera điện thoại quét mã và xác nhận trong trình duyệt.</span>
          {local && <small>Điện thoại không truy cập được localhost. Để quét từ điện thoại, mở ứng dụng bằng địa chỉ mạng mà cả hai thiết bị đều truy cập được rồi tạo lại mã.</small>}
          <a className="text-link" href={url} target="_blank" rel="noreferrer">Mở trang xác nhận trên máy này</a>
        </> : <button className="button" disabled={busy || offline} onClick={confirm}>
          {busy ? "Đang xác nhận…" : "Xác nhận thanh toán giả lập"}
        </button>}
        {!demo.confirmed && <small>Mã còn hiệu lực {Math.floor(demo.seconds / 60)}:{String(demo.seconds % 60).padStart(2, "0")}</small>}
      </>}
    </>}
  </div>;
}
