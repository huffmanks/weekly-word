import type { CollectionEntry } from "astro:content";

export type Site = {
  title: string;
  description: string;
  email: string;
};

export type Heading = {
  depth: number;
  slug: string;
  text: string;
};

export type TOCHeading = Heading & {
  subheadings: Array<TOCHeading>;
};

export type WeeklyMemory = {
  id: number;
  verse: string;
  text: string;
};

export type DailyReading = {
  id: string;
  chapter: string;
  verses: Array<DailyReadingVerse>;
};

export type DailyReadingVerse = {
  number: string;
  text: string;
};

export type DailyReadingSchedule = {
  id: string;
  date: string;
};

export type PurposeGroup = {
  id: string;
  title: string;
  day: number;
  point: string;
  verse: string;
  question: string;
  img: string;
};

export type Purpose = {
  purpose: string;
  group: Array<PurposeGroup>;
};

export type Sermon = CollectionEntry<"sermons">;

export type SermonsAccumulator = {
  [year: string]: Array<Sermon>;
};
