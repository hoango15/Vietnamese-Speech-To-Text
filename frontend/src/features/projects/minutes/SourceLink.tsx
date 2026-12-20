import { Play } from "lucide-react";
import { time } from "../../../shared/lib/format";

export function SourceLink({
  ms,
  seek,
}: {
  ms?: number | null;
  seek?: (ms: number) => void;
}) {
  return ms == null || !Number.isFinite(ms) || ms < 0 || !seek ? null : (
    <a
      className="timestamp"
      href="#source-player"
      onClick={(event) => {
        event.preventDefault();
        seek(ms);
      }}
    >
      <Play size={12} />
      {time(ms)}
    </a>
  );
}
