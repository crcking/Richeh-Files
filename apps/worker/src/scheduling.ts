import { TZDate } from "@date-fns/tz";
import { addDays } from "date-fns";

import {
  normalizeMaintenanceRunTime,
  normalizeTimeZone,
  parseMaintenanceRunTime,
} from "@staaash/config/time-zone";

export type DailyScheduleInput = {
  timeZone: string;
  localTime: string;
  now: Date;
};

export const nextDailyRunAtUtc = ({
  timeZone,
  localTime,
  now,
}: DailyScheduleInput) => {
  const zone = normalizeTimeZone(timeZone);
  const { hour, minute } = parseMaintenanceRunTime(localTime);
  const zonedNow = new TZDate(now.getTime(), zone);
  let candidate = new TZDate(
    zonedNow.getFullYear(),
    zonedNow.getMonth(),
    zonedNow.getDate(),
    hour,
    minute,
    0,
    0,
    zone,
  );

  if (candidate.getTime() <= now.getTime()) {
    candidate = addDays(candidate, 1);
  }

  return new Date(candidate.getTime());
};

export const AUTO_JOB_WINDOW_START_HOUR = 2;
export const AUTO_JOB_WINDOW_END_HOUR = 9;

export const isWithinAutoJobWindow = (now: Date, timeZone: string) => {
  const zone = normalizeTimeZone(timeZone);
  const hour = new TZDate(now.getTime(), zone).getHours();
  return hour >= AUTO_JOB_WINDOW_START_HOUR && hour < AUTO_JOB_WINDOW_END_HOUR;
};

/**
 * Returns `now` if inside the automatic window [02:00, 09:00) local time,
 * otherwise returns the next 02:00 AM local time in UTC.
 */
export const nextAutoJobWindowStartUtc = (now: Date, timeZone: string) => {
  if (isWithinAutoJobWindow(now, timeZone)) return now;
  return nextDailyRunAtUtc({
    timeZone,
    localTime: `${String(AUTO_JOB_WINDOW_START_HOUR).padStart(2, "0")}:00`,
    now,
  });
};

export const nextDailyWindowEndUtc = ({
  timeZone,
  localTime,
  runAt,
}: {
  timeZone: string;
  localTime: string;
  runAt: Date;
}) => {
  const zone = normalizeTimeZone(timeZone);
  const normalizedLocalTime = normalizeMaintenanceRunTime(localTime);
  const { hour, minute } = parseMaintenanceRunTime(normalizedLocalTime);
  const runAtInZone = new TZDate(runAt.getTime(), zone);
  const nextRun = addDays(
    new TZDate(
      runAtInZone.getFullYear(),
      runAtInZone.getMonth(),
      runAtInZone.getDate(),
      hour,
      minute,
      0,
      0,
      zone,
    ),
    1,
  );

  return new Date(nextRun.getTime());
};
