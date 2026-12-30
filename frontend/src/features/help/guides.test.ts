import { expect, it } from "vitest";
import { answerFor, isGuideQuestion, topics } from "./guides";

it("matches unaccented questions without intercepting project commands", () => {
  expect(isGuideQuestion("cach tich o khi tai video?", false)).toBe(true);
  expect(answerFor("cach tao bien ban", false)?.[3]).toBe("/library/minutes");
  expect(isGuideQuestion("Tạo dự án", false)).toBe(false);
});

it("limits administrative answers to administrators", () => {
  expect(answerFor("Cách phân quyền", false)).toBeUndefined();
  expect(answerFor("Cách phân quyền", true)?.[3]).toBe("/admin/users");
  for (const guide of topics(true)) expect(answerFor(guide[1], true)).toBe(guide);
});
