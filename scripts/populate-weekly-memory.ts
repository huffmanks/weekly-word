import { ApiClient, BibleClient } from "@youversion/platform-core";
import { mkdir, writeFile } from "fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { BOOK_MAP } from "../src/lib/constants.ts";
import type { WeeklyMemory } from "../src/types";
import inputVerses from "./input/init_weekly-memory.json" with { type: "json" };

const CURRENT_PATH = dirname(fileURLToPath(import.meta.url));
const OUTPUT_PATH = join(CURRENT_PATH, "output/new_weekly-memory.json");

const VERSION_ID = 111;
const API_KEY = process.env.YOUVERSION_API_KEY;
if (!API_KEY) throw new Error("No API key provided.");

const apiClient = new ApiClient({ appKey: API_KEY });
const bibleClient = new BibleClient(apiClient);

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function parseVerseToPassageId(verseStr: string): string {
  const lastColonIndex = verseStr.lastIndexOf(":");
  if (lastColonIndex === -1) throw new Error(`Invalid verse format: ${verseStr}`);

  const verseNum = verseStr.substring(lastColonIndex + 1).trim();
  const rest = verseStr.substring(0, lastColonIndex).trim();

  const lastSpaceIndex = rest.lastIndexOf(" ");
  if (lastSpaceIndex === -1) throw new Error(`Invalid verse format: ${verseStr}`);

  const bookName = rest.substring(0, lastSpaceIndex).trim();
  const chapterNum = rest.substring(lastSpaceIndex + 1).trim();

  const bookAbbr = BOOK_MAP[bookName];
  if (!bookAbbr) {
    throw new Error(`Book name "${bookName}" not found in BOOK_MAP.`);
  }

  return `${bookAbbr}.${chapterNum}.${verseNum}`;
}

async function populateVerseTexts(verses: Array<Omit<WeeklyMemory, "text">>, versionId: number) {
  const updatedVerses: Array<WeeklyMemory> = [];

  for (const item of verses) {
    try {
      console.log(`Fetching text for: ${item.verse}...`);

      const passageId = parseVerseToPassageId(item.verse);

      const passageData = await bibleClient.getPassage(versionId, passageId, "text");

      updatedVerses.push({
        id: item.id,
        verse: item.verse,
        text: passageData.content?.trim() || "",
      });
    } catch (error) {
      console.error(`Error processing verse ${item.verse}:`, error);
      updatedVerses.push({
        id: item.id,
        verse: item.verse,
        text: "",
      });
    }

    await sleep(200);
  }

  return updatedVerses;
}

async function main() {
  try {
    const finalData = await populateVerseTexts(inputVerses, VERSION_ID);

    await mkdir(dirname(OUTPUT_PATH), { recursive: true });
    await writeFile(OUTPUT_PATH, JSON.stringify(finalData, null, 2), "utf-8");

    console.log(`Data successfully saved to ${OUTPUT_PATH}`);
  } catch (error) {
    console.error("An error occurred:", error);
  }
}

main();
