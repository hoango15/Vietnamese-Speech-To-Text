export type Season = "default" | "christmas" | "tet" | "mid_autumn";
export type Preference = Season | "auto" | "workspace";

export const calendar = {
  // Vietnamese New Year's Day, not the public holiday break.
  // https://www.aamlich.com/ngay-le/tet-nguyen-dan/
  newYear: {
    2025: "01-29", 2026: "02-17", 2027: "02-06", 2028: "01-26", 2029: "02-13",
    2030: "02-02", 2031: "01-23", 2032: "02-11", 2033: "01-31", 2034: "02-19", 2035: "02-08",
  } as Record<number, string>,
  christmas: { start: "12-01", end: "12-31" },
  tet: { before: 10, after: 7 },
};

const localDay = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Asia/Ho_Chi_Minh", year: "numeric", month: "2-digit", day: "2-digit",
});

export function seasonalDate(now: Date, config = calendar): Season {
  const date = localDay.format(now);
  const year = Number(date.slice(0, 4));
  const day = date.slice(5);
  const { start, end } = config.christmas;
  const first = config.newYear[year];
  if (first) {
    const delta = (Date.parse(date) - Date.parse(`${year}-${first}`)) / 86400000;
    if (delta >= -config.tet.before && delta <= config.tet.after) return "tet";
  }
  const christmas = start <= end ? day >= start && day <= end : day >= start || day <= end;
  return christmas ? "christmas" : "default";
}
