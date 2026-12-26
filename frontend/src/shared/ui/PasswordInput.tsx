import { useState, type ComponentProps } from "react";
import { Eye, EyeOff } from "lucide-react";

type Props = Omit<ComponentProps<"input">, "type"> & { fieldLabel: string };

export function PasswordInput({ fieldLabel, ...props }: Props) {
  const [visible, setVisible] = useState(false);
  return (
    <span className="password-entry">
      <input {...props} type={visible ? "text" : "password"} />
      <button type="button" className="password-eye" disabled={props.disabled}
        aria-label={(visible ? "Ẩn " : "Hiện ") + fieldLabel}
        onClick={() => setVisible(current => !current)}>
        {visible ? <EyeOff size={18} aria-hidden /> : <Eye size={18} aria-hidden />}
      </button>
    </span>
  );
}
