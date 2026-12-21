import { ApiClient, BibleClient } from "@youversion/platform-core";
import fs from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import existingData from "../src/data/scripture_daily-reading.json" with { type: "json" };
import { BOOK_MAP } from "../src/lib/constants.ts";
import type { DailyReading, DailyReadingVerse } from "../src/types";
import initialChapterIds from "./input/init_daily-reading.json" with { type: "json" };

type ChapterInfo = {
  id: string;
  bookAbbr: string;
  chapterNum: number;
  chapter: string;
};

const stats = {
  apiHits: 0,
  completedChapters: 0,
  failedChapters: 0,
  partialChapters: 0,
  versesRetrieved: 0,
};

const CURRENT_PATH = dirname(fileURLToPath(import.meta.url));
const OUTPUT_PATH = join(CURRENT_PATH, "output/new_daily-reading.json");
const LOG_PATH = join(CURRENT_PATH, "output/new_daily-reading.log");

const VERSION_ID = 111;
const API_KEY = process.env.YOUVERSION_API_KEY;
if (!API_KEY) throw new Error("No API key provided.");

const apiClient = new ApiClient({ appKey: API_KEY });
const bibleClient = new BibleClient(apiClient);

let rateLimited = false;
let firstOutput = true;

const existingIds = new Set(existingData.map((item) => item.id));
const skippedChapterIds = initialChapterIds.filter((id) => existingIds.has(id));
const chapterIds = initialChapterIds.filter((id) => !existingIds.has(id));

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const REVERSE_BOOK_MAP = Object.fromEntries(
  Object.entries(BOOK_MAP).map(([name, abbreviation]) => [abbreviation, name])
);

function parseChapterId(id: string): ChapterInfo {
  const match = id.match(/^([A-Z0-9]{3})(\d+)$/);

  if (!match) {
    throw new Error(`Invalid chapter ID: "${id}".`);
  }

  const [, bookAbbr, chapterNumber] = match;
  const bookName = REVERSE_BOOK_MAP[bookAbbr];

  if (!bookName) {
    throw new Error(`Book abbreviation "${bookAbbr}" not found.`);
  }

  const chapterNum = Number(chapterNumber);

  if (!Number.isSafeInteger(chapterNum) || chapterNum < 1) {
    throw new Error(`Invalid chapter number in "${id}".`);
  }

  return {
    id,
    bookAbbr,
    chapterNum,
    chapter: `${bookName} ${chapterNum}`,
  };
}

function validateChapterIds(ids: Array<string>) {
  if (ids.length === 0) {
    throw new Error("No chapter IDs provided.");
  }

  const seen = new Set<string>();

  for (const id of ids) {
    if (seen.has(id)) {
      throw new Error(`Duplicate chapter ID: "${id}".`);
    }

    seen.add(id);
    parseChapterId(id);
  }
}

function getHttpStatus(error: unknown): number | undefined {
  if (!error || typeof error !== "object") return undefined;

  const value = error as Record<string, unknown>;
  const response = value.response as Record<string, unknown> | undefined;

  const status = value.status ?? value.statusCode ?? response?.status;

  if (typeof status === "number") return status;

  if (typeof status === "string" && /^\d+$/.test(status)) {
    return Number(status);
  }

  return undefined;
}

function formatError(error: unknown): string {
  if (error instanceof Error) {
    return `${error.name}: ${error.message}${error.stack ? `\n${error.stack}` : ""}`;
  }

  return String(error);
}

async function log(message: string) {
  const timestamp = new Date().toISOString();

  await fs.appendFile(LOG_PATH, `[${timestamp}] ${message}\n`, "utf-8");
}

async function apiRequest<T>(label: string, request: () => Promise<T>): Promise<T> {
  stats.apiHits++;

  const hit = stats.apiHits;
  const startTime = Date.now();

  await log(`API #${hit} START | ${label}`);

  try {
    const result = await request();

    await log(`API #${hit} SUCCESS | ${label} | ${Date.now() - startTime}ms`);

    return result;
  } catch (error) {
    const status = getHttpStatus(error);

    await log(
      `API #${hit} ERROR | ${label} | HTTP ${status ?? "unknown"} | ${Date.now() - startTime}ms\n${formatError(error)}`
    );

    const isRateLimited =
      status === 429 ||
      (error instanceof Error &&
        (/\b429\b/.test(error.message) || /too many requests/i.test(error.message)));

    if (isRateLimited) {
      rateLimited = true;

      await log("RATE LIMIT DETECTED | Stopping further API requests.");
    }

    throw error;
  }
}

async function writeReading(output: fs.FileHandle, reading: DailyReading) {
  const prefix = firstOutput ? "\n" : ",\n";

  await output.write(`${prefix}${JSON.stringify(reading, null, 2)}`);

  firstOutput = false;

  await log(`OUTPUT | ${reading.id} | ${reading.chapter} | ${reading.verses.length} verses`);
}

async function populateChapter(info: ChapterInfo, verses: Array<DailyReadingVerse>) {
  const chapterData = await apiRequest(`GET CHAPTER | ${info.id} | ${info.chapter}`, () =>
    bibleClient.getChapter(VERSION_ID, info.bookAbbr, info.chapterNum)
  );

  const versesList = chapterData.verses || [];

  if (versesList.length === 0) {
    throw new Error("No verses found for this chapter.");
  }

  let hasVerseErrors = false;

  for (const verse of versesList) {
    try {
      const singleVerseData = await apiRequest(
        `GET VERSE | ${info.id} | Verse ${verse.title} | ${verse.passage_id}`,
        () => bibleClient.getPassage(VERSION_ID, verse.passage_id, "text")
      );

      verses.push({
        number: String(verse.title),
        text: singleVerseData.content || "",
      });

      stats.versesRetrieved++;
    } catch (error) {
      if (rateLimited) throw error;

      hasVerseErrors = true;

      await log(`VERSE ERROR | ${info.id} | Verse ${verse.title} | ${formatError(error)}`);

      verses.push({
        number: String(verse.title),
        text: "",
      });
    }

    if (!rateLimited) {
      await sleep(125);
    }
  }

  return !hasVerseErrors;
}

async function main() {
  let output: fs.FileHandle | undefined;
  let fatalError: unknown;

  const startedAt = Date.now();

  await fs.writeFile(LOG_PATH, "", "utf-8");

  try {
    validateChapterIds(initialChapterIds);

    await log("Chapter ID validation successful.");

    for (const id of skippedChapterIds) {
      await log(`SKIPPED EXISTING CHAPTER | ${id}`);
    }

    await log("========================================");
    await log("DAILY READING POPULATION STARTED");
    await log(`Version ID: ${VERSION_ID}`);
    await log(`Chapters requested: ${initialChapterIds.length}`);
    await log(`Existing chapters skipped: ${skippedChapterIds.length}`);
    await log(`New chapters to fetch: ${chapterIds.length}`);
    await log("========================================");

    output = await fs.open(OUTPUT_PATH, "w");
    await output.write("[");

    for (const id of chapterIds) {
      const info = parseChapterId(id);
      const verses: Array<DailyReadingVerse> = [];

      await log(`CHAPTER START | ${info.id} | ${info.chapter}`);

      let reading: DailyReading;

      try {
        const complete = await populateChapter(info, verses);

        reading = {
          id: info.id,
          chapter: info.chapter,
          verses,
        };

        if (complete) {
          stats.completedChapters++;
          await log(`CHAPTER SUCCESS | ${info.id}`);
        } else {
          stats.failedChapters++;
          await log(`CHAPTER PARTIAL | ${info.id} | Verse errors`);
        }
      } catch (error) {
        reading = {
          id: info.id,
          chapter: info.chapter,
          verses,
        };

        if (rateLimited) {
          stats.partialChapters++;

          await log(`CHAPTER INTERRUPTED | ${info.id} | Preserved ${verses.length} verses`);
        } else {
          stats.failedChapters++;

          await log(`CHAPTER ERROR | ${info.id} | ${formatError(error)}`);
        }
      }

      await writeReading(output, reading);

      if (rateLimited) {
        await log(`STOPPED | Rate limit reached while processing ${info.id}.`);

        break;
      }

      await sleep(500);
    }
  } catch (error) {
    fatalError = error;

    await log(`FATAL ERROR | ${formatError(error)}`);
  } finally {
    if (output) {
      await output.write("\n]\n");
      await output.close();
    }

    const duration = Date.now() - startedAt;

    await log("");
    await log("========================================");
    await log("FINAL SUMMARY");
    await log("========================================");
    await log(`Requested chapters: ${initialChapterIds.length}`);
    await log(`Skipped existing chapters: ${skippedChapterIds.length}`);
    await log(`Chapters processed: ${chapterIds.length}`);
    await log(`Completed chapters: ${stats.completedChapters}`);
    await log(`Failed chapters: ${stats.failedChapters}`);
    await log(`Interrupted chapters: ${stats.partialChapters}`);
    await log(`Verses retrieved: ${stats.versesRetrieved}`);
    await log(`Total API requests: ${stats.apiHits}`);
    await log(`Rate limited: ${rateLimited ? "YES" : "NO"}`);
    await log(`Duration: ${(duration / 1000).toFixed(2)} seconds`);

    if (fatalError) {
      await log(`Exit reason: ${formatError(fatalError)}`);
    } else if (rateLimited) {
      await log("Exit reason: HTTP 429 Too Many Requests");
    } else {
      await log("Exit reason: Completed");
    }

    await log("========================================");

    console.log("\nPopulation summary:");
    console.log(`Completed chapters: ${stats.completedChapters}`);
    console.log(`Failed chapters: ${stats.failedChapters}`);
    console.log(`Interrupted chapters: ${stats.partialChapters}`);
    console.log(`Verses retrieved: ${stats.versesRetrieved}`);
    console.log(`Total API requests: ${stats.apiHits}`);
    console.log(`Rate limited: ${rateLimited ? "YES" : "NO"}`);
    console.log(`Output: ${OUTPUT_PATH}`);
    console.log(`Log: ${LOG_PATH}`);
  }

  if (fatalError || rateLimited) {
    process.exitCode = 1;
  }
}

main();
