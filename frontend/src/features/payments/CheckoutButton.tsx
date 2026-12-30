import { useRef } from "react";
import { CreditCard } from "lucide-react";
import { useAction } from "../../shared/hooks/useAction";
import { paymentService } from "./service";

export function CheckoutButton({ packageCode, disabled }: { packageCode: string; disabled: boolean }) {
  const action = useAction();
  const requestId = useRef<string | null>(null);
  return <button className="button" disabled={disabled || action.busy} onClick={() => action.run(async () => {
    requestId.current ??= crypto.randomUUID();
    const payment = await paymentService.topup(packageCode, requestId.current);
    window.location.assign(payment.url);
  })}>
    <CreditCard size={18} />{action.busy ? "Đang tạo thanh toán…" : "Nạp qua VNPAY"}
  </button>;
}
