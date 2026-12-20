import { type ClassValue, clsx } from "clsx";
import { twMerge } from "tailwind-merge";

import { AP_STYLE_MONTHS } from "@/lib/constants";

export function cn(...inputs: Array<ClassValue>) {
  return twMerge(clsx(inputs));
}

export function readingTime(html: string) {
  const textOnly = html.replace(/<[^>]+>/g, "");
  const wordCount = textOnly.split(/\s+/).length;
  const readingTimeMinutes = (wordCount / 200 + 1).toFixed();
  return `${readingTimeMinutes} min read`;
}

export function paramOverrideDateTime(paramDate: string, paramTime: string): void {
  const targetOverrideString = `${paramDate}T${paramTime}:00`;
  const overrideCurrentDate = new Date(targetOverrideString);

  const OriginalDate = window.Date;

  function MockedDate(this: Date, ...args: Array<unknown>) {
    if (args.length === 0) {
      return overrideCurrentDate;
    }
    return new (OriginalDate as unknown as new (...args: Array<unknown>) => Date)(...args);
  }

  MockedDate.prototype = OriginalDate.prototype;
  MockedDate.now = () => overrideCurrentDate.getTime();
  MockedDate.UTC = OriginalDate.UTC;
  MockedDate.parse = OriginalDate.parse;

  window.Date = MockedDate as unknown as typeof Date;
}

export function formatApDateRange(firstDate: Date, lastDate: Date) {
  const startMonth = AP_STYLE_MONTHS[firstDate.getMonth()];
  const endMonth = AP_STYLE_MONTHS[lastDate.getMonth()];
  const startDay = firstDate.getDate();
  const endDay = lastDate.getDate();
  const startYear = firstDate.getFullYear();
  const endYear = lastDate.getFullYear();

  if (startYear === endYear) {
    if (firstDate.getMonth() === lastDate.getMonth()) {
      return `${startMonth} ${startDay}-${endDay}, ${startYear}`;
    }
    return `${startMonth} ${startDay}-${endMonth} ${endDay}, ${startYear}`;
  }

  return `${startMonth} ${startDay}, ${startYear}-${endMonth} ${endDay}, ${endYear}`;
}

export function getImageMimeType(path: string): string {
  const cleanPath = path.split("?")[0].toLowerCase();
  if (cleanPath.endsWith(".webp")) return "image/webp";
  if (cleanPath.endsWith(".png")) return "image/png";
  if (cleanPath.endsWith(".svg")) return "image/svg+xml";
  return "image/jpeg";
}
