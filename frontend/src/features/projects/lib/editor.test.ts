import { expect, it } from "vitest";
import {
  splitSegment, readingHint,
  mergeSegments,
  validateSegments,
  canCreateProject,
  reassignSpeaker,
} from "./editor";

const segment = {
  segment_id: "s1",
  segment_no: 1,
  start_ms: 1000,
  end_ms: 5000,
  segment_text: "Xin chào mọi người",
  speaker_id: "p1",
};
it("splits timing and text while giving new segment no persisted identity", () => {
  const [first, second] = splitSegment(segment);
  expect(first.end_ms).toBe(3000);
  expect(second.start_ms).toBe(3000);
  expect(second.segment_id).toBeUndefined();
  expect(first.segment_text + " " + second.segment_text).toBe(
    "Xin chào mọi người",
  );
});
it("merges adjacent segments without losing words or the outer timestamps", () => {
  expect(
    mergeSegments(segment, {
      ...segment,
      segment_id: "s2",
      start_ms: 5000,
      end_ms: 8000,
      segment_text: "Cảm ơn",
    }),
  ).toMatchObject({
    start_ms: 1000,
    end_ms: 8000,
    segment_text: "Xin chào mọi người Cảm ơn",
  });
});
it("rejects invalid and overlapping timestamps before saving", () => {
  expect(validateSegments([{ ...segment, end_ms: 500 }])).toBeTruthy();
  expect(
    validateSegments([segment, { ...segment, start_ms: 4000, end_ms: 6000 }]),
  ).toBeTruthy();
  expect(
    validateSegments([segment, { ...segment, start_ms: 5000, end_ms: 6000 }]),
  ).toBe("");
});
it("allows text-only edits on saved overlapping segments", () => {
  const overlap = { ...segment, segment_id: "s2", start_ms: 4900, end_ms: 6000 };
  const saved = [segment, overlap];
  expect(validateSegments([segment, { ...overlap, segment_text: "Đã sửa chữ" }], saved)).toBe("");
  expect(validateSegments([segment, { ...overlap, start_ms: 4800 }], saved)).toContain("chồng lấn");
});
it("allows member personal creation while keeping viewers and unknown roles read-only", () => {
  expect(
    ["MEMBER", "VIEWER", "COMPANY_OWNER", "MANAGER", "ADMIN", ""].map(canCreateProject),
  ).toEqual([true, false, true, false, true, false]);
});
it("preserves unsaved text when a speaker is merged or deleted", () => {
  const draft = [
    { ...segment, segment_text: "Nội dung chưa lưu" },
    { ...segment, segment_id: "s2", speaker_id: "p2" },
  ];
  expect(reassignSpeaker(draft, "p1", "p3")).toEqual([
    { ...draft[0], speaker_id: "p3" },
    draft[1],
  ]);
  expect(reassignSpeaker(draft, "p1", null)[0]).toMatchObject({
    segment_text: "Nội dung chưa lưu",
    speaker_id: null,
  });
  expect(draft[0].speaker_id).toBe("p1");
});

it("allocates more time to a longer phrase without moving outer anchors", () => {
  const [a,b] = splitSegment({...segment,segment_text:"Hi everyone"});
  expect(a.end_ms).toBeLessThan(3000);
  expect(a.end_ms).toBe(b.start_ms);
  expect([a.start_ms,b.end_ms]).toEqual([1000,5000]);
});
it("warns when the available pause is too short for the translated line", () => {
  const short = {...segment,end_ms:2000,segment_text:"A longer translated line"};
  expect(readingHint(short)).toContain("17 ký tự");
  expect(readingHint(short,{...segment,start_ms:3000})).toBe("");
  expect(readingHint(short,{...segment,start_ms:2000})).toContain("17 ký tự");
});
