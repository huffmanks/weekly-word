import { BIBLE_VERSIONS, BOOK_MAP } from "@/lib/constants";

export function generateBibleUrl(ref: string, bibleVersion = "NIV") {
  const version = BIBLE_VERSIONS[bibleVersion];
  if (!version) return null;

  const verseMatch = ref.match(/^([\d ]?[A-Za-z ]+)\s+(\d+):([\d,-\s]+)$/);
  const chapterMatch = ref.match(/^([\d ]?[A-Za-z ]+)\s+(\d+)$/);

  if (verseMatch) {
    const [, book, chapter, verses] = verseMatch;

    const code = BOOK_MAP[book.trim()];
    if (!code) return null;

    const versePart = verses.replace(/\s+/g, "");
    return `https://www.bible.com/bible/${version.id}/${code}.${chapter}.${versePart}.${version.code}`;
  }

  if (chapterMatch) {
    const [, book, chapter] = chapterMatch;

    const code = BOOK_MAP[book.trim()];
    if (!code) return null;

    return `https://www.bible.com/bible/${version.id}/${code}.${chapter}.${version.code}`;
  }

  return null;
}
