import { expect, it } from "vitest";
import { highlightText } from "./highlight";

it("highlights every case-insensitive match while preserving the original Vietnamese text", () => {
  expect(highlightText("Tiếng Việt, tiếng việt", "tiếng")).toEqual([
    { text: "Tiếng", match: true }, { text: " Việt, ", match: false },
    { text: "tiếng", match: true }, { text: " việt", match: false },
  ]);
});

it("treats regular expression punctuation in a query as literal text", () => {
  expect(highlightText("a+b and a+b", "a+b")).toEqual([
    { text: "a+b", match: true }, { text: " and ", match: false }, { text: "a+b", match: true },
  ]);
});

it("leaves text unchanged for an empty search", () => {
  expect(highlightText("Nội dung", "  ")).toEqual([{ text: "Nội dung", match: false }]);
});

it("matches unaccented Vietnamese queries without changing the displayed accents", () => {
  expect(highlightText("Đề án (A), rồi ĐỀ ÁN (a).", "  de an (a)  ")).toEqual([
    { text: "Đề án (A)", match: true }, { text: ", rồi ", match: false },
    { text: "ĐỀ ÁN (a)", match: true }, { text: ".", match: false },
  ]);
});

it("preserves decomposed accents and emoji offsets when marking matches", () => {
  expect(highlightText("🙂 Đa\u0300 Na\u0306\u0303ng!", "da nang")).toEqual([
    { text: "🙂 ", match: false }, { text: "Đa\u0300 Na\u0306\u0303ng", match: true },
    { text: "!", match: false },
  ]);
});
