import { describe, expect, it } from "vitest";
import { countWorkingDays, easterSunday, legalHolidays } from "../src/holidays.js";

describe("legal holidays", () => {
  it("computes Easter Sunday for known years", () => {
    expect(easterSunday(2024)).toBe("2024-03-31");
    expect(easterSunday(2025)).toBe("2025-04-20");
    expect(easterSunday(2026)).toBe("2026-04-05");
    expect(easterSunday(2027)).toBe("2027-03-28");
  });

  it("lists the ten legal holidays with the movable ones in place", () => {
    const h = legalHolidays(2026);
    expect(h).toHaveLength(10);
    const byKey = Object.fromEntries(h.map((x) => [x.key, x.date]));
    expect(byKey.easter_monday).toBe("2026-04-06");
    expect(byKey.ascension).toBe("2026-05-14");
    expect(byKey.whit_monday).toBe("2026-05-25");
    expect(byKey.national_day).toBe("2026-07-21");
  });

  it("counts working days and separates weekend holidays", () => {
    const r = countWorkingDays("2027-01-01", "2027-12-31");
    expect(r.calendarDays).toBe(365);
    expect(r.weekendDays).toBe(104);
    expect(r.legalHolidaysOnWeekdays).toHaveLength(7);
    expect(r.legalHolidaysOnWeekend.map((x) => x.date)).toEqual(["2027-05-01", "2027-08-15", "2027-12-25"]);
    expect(r.workingDays).toBe(254);
  });

  it("handles a short range inside one week", () => {
    const r = countWorkingDays("2026-12-21", "2026-12-27");
    expect(r.workingDays).toBe(4); // Mon-Fri minus Christmas (Friday 25th)
  });
});
