import { expect, it } from "vitest";
import { calendar, seasonalDate } from "./seasonCalendar";

it.each([
  ["2026-11-30T16:59:59Z", "default"],
  ["2026-11-30T17:00:00Z", "christmas"],
  ["2026-12-31T17:00:00Z", "default"],
  ["2027-01-26T16:59:59Z", "default"],
  ["2027-01-26T17:00:00Z", "tet"],
  ["2027-02-13T16:59:59Z", "tet"],
  ["2027-02-13T17:00:00Z", "default"],
  ["2026-01-27T12:00:00Z", "default"],
  ["2026-02-17T12:00:00Z", "tet"],
  ["2028-01-26T12:00:00Z", "tet"],
])("resolves the Vietnamese holiday window at %s", (date, expected) => {
  expect(seasonalDate(new Date(date))).toBe(expected);
});

it("supports a Christmas window spanning January", () => {
  expect(seasonalDate(new Date("2027-01-01T12:00:00Z"), {
    ...calendar, christmas: { start: "12-20", end: "01-03" },
  })).toBe("christmas");
});
