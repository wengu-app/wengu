import { expect, test } from "vitest";
import { forecast, reviewDate } from "./reviewDays.ts";

test("the forecast includes day 7 and leaves out today's backlog and day 8", () => {
  expect(forecast([77, 1, 2, 0, 4, 5, 0, 13, 42], 7)).toEqual({ counts: [1, 2, 0, 4, 5, 0, 13], total: 25 });
});

test("forecast dates follow the scheduler's day through year boundaries", () => {
  const day = new Date(2026, 11, 31, 4).getTime();
  expect(reviewDate(day, 1)).toEqual(new Date(2027, 0, 1, 12));
  expect(reviewDate(day, 7)).toEqual(new Date(2027, 0, 7, 12));
});
