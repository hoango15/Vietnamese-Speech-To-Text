type Props = { otp: string; setOtp: (value: string) => void; busy: boolean };

export function OtpInput({ otp, setOtp, busy }: Props) {
  return (
    <label>
      <span className="otp-heading">Mã OTP <small>Hiệu lực 5 phút</small></span>
      <span className="otp-grid">
        {Array.from({ length: 6 }, (_, i) =>
          <span key={i} aria-hidden="true" className={i < otp.length ? "filled" : ""} />)}
        <input className="otp-input" aria-label="Mã OTP" autoFocus type="text" inputMode="numeric"
          autoComplete="one-time-code" pattern="[0-9]{6}" required disabled={busy} value={otp}
          onChange={event => setOtp(event.target.value.replace(/[^0-9]/g, "").slice(0, 6))} />
      </span>
    </label>
  );
}
