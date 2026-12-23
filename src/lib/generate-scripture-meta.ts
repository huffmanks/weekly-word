import { AP_STYLE_MONTHS, DAYS_OF_WEEK } from "@/lib/constants";

function getFirstMondayOfYear(year: number): Date {
  const jan1 = new Date(year, 0, 1, 12, 0, 0);
  const dayOfWeek = jan1.getDay();

  const daysToMonday = dayOfWeek === 1 ? 0 : (8 - dayOfWeek) % 7;

  return new Date(year, 0, 1 + daysToMonday, 12, 0, 0);
}

function getCurrentWeekDate(weekId: number): Date {
  const currentYear = new Date().getFullYear();
  const firstMonday = getFirstMondayOfYear(currentYear);

  const daysToAdd = (weekId - 1) * 7;

  firstMonday.setDate(firstMonday.getDate() + daysToAdd);
  return firstMonday;
}

export function generateWeeklyMemoryMeta(weekId?: number) {
  const date = weekId ? getCurrentWeekDate(weekId) : new Date();
  date.setHours(12, 0, 0, 0);

  const startOfWeek = new Date(date);
  const day = startOfWeek.getDay();
  const diffToMonday = day === 0 ? -6 : 1 - day;
  startOfWeek.setDate(startOfWeek.getDate() + diffToMonday);

  let year = startOfWeek.getFullYear();
  let firstMonday = getFirstMondayOfYear(year);

  if (startOfWeek < firstMonday) {
    year--;
    firstMonday = getFirstMondayOfYear(year);
  }

  const msInWeek = 7 * 24 * 60 * 60 * 1000;
  const diffWeeks = Math.round((startOfWeek.getTime() - firstMonday.getTime()) / msInWeek);

  const weekNumber = diffWeeks + 1;

  const endOfWeek = new Date(startOfWeek);
  endOfWeek.setDate(endOfWeek.getDate() + 6);

  const startMonth = AP_STYLE_MONTHS[startOfWeek.getMonth()];
  const endMonth = AP_STYLE_MONTHS[endOfWeek.getMonth()];
  const startDay = startOfWeek.getDate();
  const endDay = endOfWeek.getDate();

  const labelRange =
    startMonth === endMonth
      ? `${startMonth} ${startDay}-${endDay}`
      : `${startMonth} ${startDay}-${endMonth} ${endDay}`;

  return {
    weekNumber,
    title: "Weekly Memory",
    label: `Week #${weekNumber} | ${labelRange}`,
  };
}

const SEVEN_DAY_READING_START_YEAR = 2027;

export function generateDailyReadingMeta(itemDate?: string) {
  const date = itemDate ? new Date(`${itemDate}T12:00:00`) : new Date();

  const isSevenDaySchedule = date.getFullYear() >= SEVEN_DAY_READING_START_YEAR;

  if (!isSevenDaySchedule) {
    const day = date.getDay();

    if (day === 6) date.setDate(date.getDate() + 2);
    if (day === 0) date.setDate(date.getDate() + 1);
  }

  const dayName = DAYS_OF_WEEK[date.getDay()];
  const monthName = AP_STYLE_MONTHS[date.getMonth()];
  const dayOfMonth = date.getDate();
  const year = date.getFullYear();

  const label = `${dayName}, ${monthName} ${dayOfMonth}, ${year}`;
  const localISODate = new Intl.DateTimeFormat("en-CA").format(date);

  return {
    date: localISODate,
    title: "Daily Reading",
    label,
    description: `Daily reading for ${label}`,
  };
}
