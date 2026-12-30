import type { Segment } from "../../../shared/types";

function sourceIds(segment: Segment) {
  return segment.source_ids ?? (segment.original_text && segment.segment_id ? [segment.segment_id] : []);
}

export function splitSegment(segment: Segment): [Segment, Segment] {
  const text = segment.segment_text.trim().replace(/\s+/g, " ");
  const duration = segment.end_ms - segment.start_ms;
  let cut = -1, best = Infinity;
  for (const match of text.matchAll(/ /g)) {
    const i = match.index!;
    const penalty = Math.abs(i - (text.length - 1) / 2) - (/[.!?;,]/.test(text[i - 1]) ? text.length * .1 : 0);
    if (penalty < best) { best = penalty; cut = i; }
  }
  if (cut < 0 || duration < 2) throw new Error("Cần ít nhất hai từ và hai mili giây để tách đoạn.");
  const left = text.slice(0, cut), right = text.slice(cut + 1);
  const ratio = left.length / (left.length + right.length);
  const offset = Math.abs(ratio - .5) < .04 ? Math.floor(duration / 2) : Math.round(duration * ratio);
  const middle = segment.start_ms + Math.max(1, Math.min(duration - 1, offset));
  return [
    { ...segment, end_ms: middle, segment_text: left },
    { ...segment, ...(segment.original_text ? {source_ids: sourceIds(segment)} : {}), segment_id: undefined, start_ms: middle, segment_text: right },
  ];
}

export function readingHint(segment: Segment, next?: Segment) {
  const duration = segment.end_ms - segment.start_ms;
  if (!(duration > 0)) return "";
  const gap = next ? Math.min(700, Math.max(0, next.start_ms - segment.end_ms)) : 0;
  const length = Array.from(segment.segment_text.trim().replace(/\s+/g, " ")).length;
  const budget = Math.floor(17 * (duration + gap) / 1000);
  if (length <= budget) return "";
  return "Phụ đề đọc nhanh · " + length + " ký tự trong " + (duration / 1000).toFixed(1) +
    " giây. " + (budget > 0 ? "Gợi ý rút còn khoảng " + budget + " ký tự." : "Kiểm tra lại mốc thời gian.");
}

export function mergeSegments(first: Segment, second: Segment): Segment {
  return {
    ...first,
    ...(first.original_text || second.original_text ? {
      original_text: [...new Set([first.original_text, second.original_text].filter(Boolean))].join(" "),
      source_ids: [...new Set([...sourceIds(first), ...sourceIds(second)])],
    } : {}),
    end_ms: second.end_ms,
    segment_text: [first.segment_text, second.segment_text]
      .filter(Boolean)
      .join(" "),
  };
}
export function validateSegments(segments: Segment[], savedSegments: Segment[] = []): string {
  const savedById = new Map(savedSegments.map(segment => [segment.segment_id, segment]));
  function hasSavedTiming(segment: Segment) {
    const saved = segment.segment_id ? savedById.get(segment.segment_id) : undefined;
    return saved?.start_ms === segment.start_ms && saved?.end_ms === segment.end_ms;
  }
  for (let i = 0; i < segments.length; i++) {
    const segment = segments[i];
    if (
      !Number.isInteger(segment.start_ms) ||
      !Number.isInteger(segment.end_ms) ||
      segment.start_ms < 0 ||
      segment.end_ms <= segment.start_ms
    )
      return `Đoạn ${i + 1}: thời gian kết thúc phải lớn hơn bắt đầu (mili giây).`;
    const previous = segments[i - 1];
    if (previous && segment.start_ms < previous.end_ms &&
      !(hasSavedTiming(segment) && hasSavedTiming(previous)))
      return `Đoạn ${i + 1}: thời gian chồng lấn với đoạn trước.`;
  }
  return "";
}
export function canCreateProject(role: string): boolean {
  return role === "ADMIN" || role === "COMPANY_OWNER" || role === "MEMBER";
}
export function reassignSpeaker(
  segments: Segment[],
  source: string,
  target: string | null,
): Segment[] {
  return segments.map((segment) =>
    segment.speaker_id === source
      ? { ...segment, speaker_id: target }
      : segment,
  );
}
