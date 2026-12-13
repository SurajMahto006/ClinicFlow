import {
  CLINIC_CLOSE_HOUR,
  CLINIC_OPEN_HOUR,
  CLINIC_TIMEZONE,
  MAX_BOOKING_HORIZON_DAYS,
} from '@clinicflow/shared';

const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIME_PATTERN = /^(\d{2}):(\d{2})$/;

const SHORT_MONTHS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const;

const SHORT_WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;

export const CLINIC_WEEKDAYS = [
  { dayOfWeek: 1, label: 'Monday', shortLabel: 'Mon' },
  { dayOfWeek: 2, label: 'Tuesday', shortLabel: 'Tue' },
  { dayOfWeek: 3, label: 'Wednesday', shortLabel: 'Wed' },
  { dayOfWeek: 4, label: 'Thursday', shortLabel: 'Thu' },
  { dayOfWeek: 5, label: 'Friday', shortLabel: 'Fri' },
  { dayOfWeek: 6, label: 'Saturday', shortLabel: 'Sat' },
] as const;

export const CLINIC_BOUNDARY_TIMES: readonly string[] = (() => {
  const times: string[] = [];
  for (let minutes = CLINIC_OPEN_HOUR * 60; minutes <= CLINIC_CLOSE_HOUR * 60; minutes += 30) {
    const hh = String(Math.floor(minutes / 60)).padStart(2, '0');
    const mm = String(minutes % 60).padStart(2, '0');
    times.push(`${hh}:${mm}`);
  }
  return times;
})();

function parseIstDateParts(dateIst: string): { year: number; month: number; day: number } {
  const match = DATE_PATTERN.exec(dateIst);
  if (!match) {
    throw new Error(`Invalid IST date string: ${dateIst}`);
  }
  return {
    year: Number(match[1]),
    month: Number(match[2]),
    day: Number(match[3]),
  };
}

export function getTodayIstDateString(now: Date = new Date()): string {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: CLINIC_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  return formatter.format(now);
}

export function getFirstOpenIstDateString(now: Date = new Date()): string {
  const today = getTodayIstDateString(now);
  return getIstDayOfWeek(today) === 0 ? addDaysToIstDate(today, 1) : today;
}

export function addDaysToIstDate(dateIst: string, days: number): string {
  const { year, month, day } = parseIstDateParts(dateIst);
  const utc = new Date(Date.UTC(year, month - 1, day + days));
  const y = utc.getUTCFullYear();
  const m = String(utc.getUTCMonth() + 1).padStart(2, '0');
  const d = String(utc.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function getIstDayOfWeek(dateIst: string): number {
  const { year, month, day } = parseIstDateParts(dateIst);
  return new Date(Date.UTC(year, month - 1, day)).getUTCDay();
}

export function formatIstDate(dateIst: string): string {
  const { year, month, day } = parseIstDateParts(dateIst);
  const utc = new Date(Date.UTC(year, month - 1, day));
  const weekday = SHORT_WEEKDAYS[utc.getUTCDay()] ?? '';
  const monthLabel = SHORT_MONTHS[month - 1] ?? '';
  return `${weekday}, ${String(day).padStart(2, '0')} ${monthLabel} ${year}`;
}

export function formatIstShortDayMonth(dateIst: string): string {
  const { month, day } = parseIstDateParts(dateIst);
  return `${String(day).padStart(2, '0')} ${SHORT_MONTHS[month - 1] ?? ''}`;
}

export function formatIstWeekdayShort(dateIst: string): string {
  const { year, month, day } = parseIstDateParts(dateIst);
  return SHORT_WEEKDAYS[new Date(Date.UTC(year, month - 1, day)).getUTCDay()] ?? '';
}

export function formatIstTime12h(time24: string): string {
  const match = TIME_PATTERN.exec(time24);
  if (!match) {
    return time24;
  }
  const hour24 = Number(match[1]);
  const minutes = match[2];
  const period = hour24 >= 12 ? 'PM' : 'AM';
  const hour12 = hour24 % 12 === 0 ? 12 : hour24 % 12;
  return `${String(hour12).padStart(2, '0')}:${minutes} ${period}`;
}

export function formatInstantInIst(isoString: string): string {
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) {
    return isoString;
  }
  // Convert instant cleanly to IST (+05:30 fixed offset)
  const istMs = date.getTime() + 330 * 60 * 1000;
  const istDate = new Date(istMs);
  const weekday = SHORT_WEEKDAYS[istDate.getUTCDay()] ?? '';
  const day = String(istDate.getUTCDate()).padStart(2, '0');
  const month = SHORT_MONTHS[istDate.getUTCMonth()] ?? '';
  const year = istDate.getUTCFullYear();
  const hh = String(istDate.getUTCHours()).padStart(2, '0');
  const mm = String(istDate.getUTCMinutes()).padStart(2, '0');
  return `${weekday}, ${day} ${month} ${year} • ${formatIstTime12h(`${hh}:${mm}`)} IST`;
}

export function istDateTimeToIso(dateIst: string, time24: string): string {
  return `${dateIst}T${time24}:00+05:30`;
}

export function timeStringToMinutes(time24: string): number {
  const match = TIME_PATTERN.exec(time24);
  if (!match) {
    return -1;
  }
  return Number(match[1]) * 60 + Number(match[2]);
}

export function countSlotsInWindow(startTimeIst: string, endTimeIst: string): number {
  const start = timeStringToMinutes(startTimeIst);
  const end = timeStringToMinutes(endTimeIst);
  if (start < 0 || end <= start) {
    return 0;
  }
  return Math.floor((end - start) / 30);
}

export interface HorizonDateOption {
  dateIst: string;
  weekdayShort: string;
  dayMonthLabel: string;
  isSunday: boolean;
}

export function listBookingHorizonDates(now: Date = new Date()): HorizonDateOption[] {
  const todayIst = getTodayIstDateString(now);
  const result: HorizonDateOption[] = [];
  for (let offset = 0; offset <= MAX_BOOKING_HORIZON_DAYS; offset += 1) {
    const dateIst = addDaysToIstDate(todayIst, offset);
    result.push({
      dateIst,
      weekdayShort: formatIstWeekdayShort(dateIst),
      dayMonthLabel: formatIstShortDayMonth(dateIst),
      isSunday: getIstDayOfWeek(dateIst) === 0,
    });
  }
  return result;
}
