import { describe, expect, it } from "vite-plus/test";

import {
  isWithinAutoJobWindow,
  nextAutoJobWindowStartUtc,
  nextDailyRunAtUtc,
  nextDailyWindowEndUtc,
} from "./scheduling.js";

describe("daily scheduling", () => {
  it("schedules today's local run when it is still ahead", () => {
    expect(
      nextDailyRunAtUtc({
        timeZone: "Europe/London",
        localTime: "02:00",
        now: new Date("2026-05-27T00:30:00.000Z"),
      }).toISOString(),
    ).toBe("2026-05-27T01:00:00.000Z");
  });

  it("schedules tomorrow's local run once today's run has passed", () => {
    expect(
      nextDailyRunAtUtc({
        timeZone: "Europe/London",
        localTime: "02:00",
        now: new Date("2026-05-27T02:30:00.000Z"),
      }).toISOString(),
    ).toBe("2026-05-28T01:00:00.000Z");
  });

  it("handles spring-forward DST days", () => {
    expect(
      nextDailyRunAtUtc({
        timeZone: "Europe/London",
        localTime: "02:00",
        now: new Date("2026-03-29T00:30:00.000Z"),
      }).toISOString(),
    ).toBe("2026-03-29T01:00:00.000Z");
  });

  it("handles fall-back DST days", () => {
    expect(
      nextDailyRunAtUtc({
        timeZone: "Europe/London",
        localTime: "02:00",
        now: new Date("2026-10-25T00:30:00.000Z"),
      }).toISOString(),
    ).toBe("2026-10-25T02:00:00.000Z");
  });

  it("keeps the dedupe window open until the following local daily run", () => {
    expect(
      nextDailyWindowEndUtc({
        timeZone: "Europe/London",
        localTime: "02:00",
        runAt: new Date("2026-05-27T01:00:00.000Z"),
      }).toISOString(),
    ).toBe("2026-05-28T01:00:00.000Z");
  });
});

describe("automatic job window (02:00 - 09:00)", () => {
  it("detects whether local time in Asia/Beirut is inside [02:00, 09:00)", () => {
    // Asia/Beirut is UTC+2 in December
    expect(
      isWithinAutoJobWindow(
        new Date("2026-12-14T23:59:00.000Z"),
        "Asia/Beirut",
      ),
    ).toBe(false); // 01:59 local
    expect(
      isWithinAutoJobWindow(
        new Date("2026-12-15T00:00:00.000Z"),
        "Asia/Beirut",
      ),
    ).toBe(true); // 02:00 local
    expect(
      isWithinAutoJobWindow(
        new Date("2026-12-15T06:59:00.000Z"),
        "Asia/Beirut",
      ),
    ).toBe(true); // 08:59 local
    expect(
      isWithinAutoJobWindow(
        new Date("2026-12-15T07:00:00.000Z"),
        "Asia/Beirut",
      ),
    ).toBe(false); // 09:00 local
    expect(
      isWithinAutoJobWindow(
        new Date("2026-12-15T13:00:00.000Z"),
        "Asia/Beirut",
      ),
    ).toBe(false); // 15:00 local
  });

  it("returns now inside the window or next 02:00 local time outside it", () => {
    const inside = new Date("2026-12-15T03:30:00.000Z"); // 05:30 Beirut
    expect(nextAutoJobWindowStartUtc(inside, "Asia/Beirut").toISOString()).toBe(
      "2026-12-15T03:30:00.000Z",
    );

    const beforeWindow = new Date("2026-12-14T23:59:00.000Z"); // 01:59 Beirut
    expect(
      nextAutoJobWindowStartUtc(beforeWindow, "Asia/Beirut").toISOString(),
    ).toBe("2026-12-15T00:00:00.000Z");

    const afternoon = new Date("2026-12-15T13:00:00.000Z"); // 15:00 Beirut
    expect(
      nextAutoJobWindowStartUtc(afternoon, "Asia/Beirut").toISOString(),
    ).toBe("2026-12-16T00:00:00.000Z");
  });
});
