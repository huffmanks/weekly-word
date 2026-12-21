import { JSONParser, TokenType } from "@streamparser/json";
import { Dialect, LocalLinter, createBinaryModuleFromUrl } from "harper.js";
import { once } from "node:events";
import {
  type WriteStream,
  closeSync,
  createReadStream,
  createWriteStream,
  openSync,
  readSync,
  statSync,
} from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const CURRENT_PATH = dirname(fileURLToPath(import.meta.url));
const BIBLE_WORDLIST_FILE = join(CURRENT_PATH, "input/bible_wordlist.txt");
const DR_INPUT_FILE = join(CURRENT_PATH, "../src/data/scripture_daily-reading.json");
const DR_REPORT_FILE = join(CURRENT_PATH, "output/grammar_summary_daily-reading.json");
const DR_LOG_FILE = join(CURRENT_PATH, "output/grammar_issues_daily-reading.jsonl");
// const WM_INPUT_FILE = join(CURRENT_PATH, "../src/data/scripture_weekly-memory.json");
// const WM_REPORT_FILE = join(CURRENT_PATH, "output/grammar_summary_weekly-memory.json");
// const WM_LOG_FILE = join(CURRENT_PATH, "output/grammar_issues_weekly-memory.jsonl");

const SPELLING_ONLY = true;
const IGNORED_KEYS = new Set(["id", "number"]);

interface Frame {
  type: "object" | "array";
  currentKey: string | null;
  ignored: boolean;
  path: string[];
}

interface GrammarIssue {
  timestamp: string;
  path: string;
  key: string | null;
  message: string;
  suggestions: string[];
  span: { start: number; end: number };
  excerpt: string;
}

function shouldCheckString(value: string): boolean {
  const trimmed = value.trim();
  if (trimmed.length < 2) return false;
  if (/^(https?:\/\/|mailto:|urn:)/i.test(trimmed)) return false;
  if (/^\d{4}-\d{2}-\d{2}(T.*)?$/.test(trimmed)) return false;
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(trimmed)) {
    return false;
  }
  return /[A-Za-z].*[A-Za-z]/.test(trimmed);
}

async function writeLine(stream: WriteStream, line: string): Promise<void> {
  if (!stream.write(line)) {
    await once(stream, "drain");
  }
}

function readFileTail(filePath: string, maxBytes = 256): { fileSize: number; tail: string } {
  const { size } = statSync(filePath);
  const tailLen = Math.min(size, maxBytes);
  const buf = Buffer.alloc(tailLen);
  const fd = openSync(filePath, "r");
  try {
    readSync(fd, buf, 0, tailLen, size - tailLen);
  } finally {
    closeSync(fd);
  }
  return { fileSize: size, tail: buf.toString("utf8") };
}

async function loadWordSet(filePath: string): Promise<Set<string>> {
  const raw = await readFile(filePath, "utf8");
  return new Set(
    raw
      .split(/\r?\n/)
      .map((w) => w.trim().toLowerCase())
      .filter(Boolean)
  );
}

const POSSESSIVE_SUFFIX_RE = /(?:'s|’s|'|’)$/i;

function isIgnoredWord(rawWord: string, ignoredWords: Set<string>): boolean {
  const normalized = rawWord.trim().toLowerCase();
  if (!normalized) return false;
  if (ignoredWords.has(normalized)) return true;

  const base = normalized.replace(POSSESSIVE_SUFFIX_RE, "");
  return base.length > 0 && ignoredWords.has(base);
}

async function checkJsonFile(filePath: string, reportPath: string, logPath: string): Promise<void> {
  const { size: fileSize } = statSync(filePath);
  const startedAt = Date.now();
  let lastProgressLog = 0;
  const PROGRESS_INTERVAL_MS = 1000;

  const wasmUrl = pathToFileURL(
    resolve(process.cwd(), "node_modules/harper.js/dist/harper_wasm_bg.wasm")
  ).href;
  const linter = new LocalLinter({
    binary: createBinaryModuleFromUrl(wasmUrl),
    dialect: Dialect.American,
  });
  await linter.setup();

  const ignoredWords = await loadWordSet(BIBLE_WORDLIST_FILE);

  const logStream = createWriteStream(logPath, { flags: "w", encoding: "utf8" });

  const stack: Frame[] = [];
  const rootIgnored = false;
  let pendingKey: string | null = null;

  let bytesRead = 0;
  let chunksRead = 0;
  let lastToken: { token: unknown; value: unknown } | null = null;

  let issueCount = 0;
  let parseError: string | null = null;

  let logQueue = Promise.resolve();
  const lintCache = new Map<string, Awaited<ReturnType<LocalLinter["lint"]>>>();
  const queue: Promise<void>[] = [];
  const MAX_CONCURRENCY = 16;

  const enqueueLint = (pathStr: string, key: string | null, text: string) => {
    const task = (async () => {
      let lints = lintCache.get(text);
      if (!lints) {
        lints = await linter.lint(text);
        if (lintCache.size > 50_000) lintCache.clear();
        lintCache.set(text, lints);
      }

      for (const lint of lints) {
        const kind = lint.lint_kind_pretty?.() ?? String(lint.lint_kind());
        if (SPELLING_ONLY && !/spell/i.test(kind)) {
          continue;
        }

        const span = lint.span();
        const trailing = text.slice(span.end, span.end + 2);
        const candidate = `${text.slice(span.start, span.end)}${
          /^(?:'s|’s|'|’)/i.test(trailing) ? trailing.match(/^(?:'s|’s|'|’)/i)![0] : ""
        }`;
        if (/spell/i.test(kind) && isIgnoredWord(candidate, ignoredWords)) {
          continue;
        }

        const issue: GrammarIssue = {
          timestamp: new Date().toISOString(),
          path: pathStr,
          key,
          message: lint.message(),
          suggestions: lint.suggestions().map((s) => s.get_replacement_text()),
          span,
          excerpt: text.slice(Math.max(0, span.start - 20), Math.min(text.length, span.end + 20)),
        };

        issueCount += 1;

        logQueue = logQueue.then(() => writeLine(logStream, `${JSON.stringify(issue)}\n`));
        await logQueue;
      }
    })();

    queue.push(task);
    void task.finally(() => {
      const idx = queue.indexOf(task);
      if (idx !== -1) queue.splice(idx, 1);
    });
  };

  const parser = new JSONParser({ paths: [] });

  parser.onToken = async ({ token, value }) => {
    lastToken = {
      token,
      value: typeof value === "string" && value.length > 80 ? `${value.slice(0, 80)}…` : value,
    };

    const parent = stack[stack.length - 1];

    if (token === TokenType.LEFT_BRACE) {
      const ignored = parent
        ? parent.ignored || IGNORED_KEYS.has(parent.currentKey ?? "")
        : rootIgnored;
      const path = parent
        ? [...parent.path, ...(parent.currentKey ? [parent.currentKey] : ["{}"])]
        : ["$"];
      stack.push({ type: "object", currentKey: null, ignored, path });
      pendingKey = null;
      return;
    }

    if (token === TokenType.LEFT_BRACKET) {
      const ignored = parent
        ? parent.ignored || IGNORED_KEYS.has(parent.currentKey ?? "")
        : rootIgnored;
      const path = parent
        ? [...parent.path, ...(parent.currentKey ? [parent.currentKey] : ["[]"])]
        : ["$"];
      stack.push({ type: "array", currentKey: null, ignored, path });
      pendingKey = null;
      return;
    }

    if (token === TokenType.RIGHT_BRACE || token === TokenType.RIGHT_BRACKET) {
      stack.pop();
      pendingKey = null;
      return;
    }

    if (token === TokenType.STRING && typeof value === "string") {
      if (parent?.type === "object" && pendingKey === null) {
        parent.currentKey = value;
        pendingKey = value;
        return;
      }

      const key = parent?.type === "object" ? parent.currentKey : null;
      const isIgnored = Boolean(parent?.ignored || (key !== null && IGNORED_KEYS.has(key)));

      if (!isIgnored && shouldCheckString(value)) {
        const pathStr = [...(parent?.path ?? ["$"]), key ?? "[]"].join(".");
        enqueueLint(pathStr, key, value);
        if (queue.length >= MAX_CONCURRENCY) {
          await Promise.race(queue);
        }
      }

      pendingKey = null;
      return;
    }

    if (token === TokenType.COLON) {
      return;
    }

    if (token === TokenType.COMMA) {
      pendingKey = null;
      return;
    }

    pendingKey = null;
  };

  parser.onError = (err) => {
    throw err;
  };

  try {
    try {
      const stream = createReadStream(filePath, { encoding: "utf8", highWaterMark: 64 * 1024 });
      for await (const chunk of stream) {
        chunksRead += 1;
        bytesRead += Buffer.byteLength(chunk, "utf8");

        const now = Date.now();
        if (now - lastProgressLog >= PROGRESS_INTERVAL_MS) {
          lastProgressLog = now;
          const pct = fileSize > 0 ? Math.min(100, (bytesRead / fileSize) * 100) : 0;
          const elapsedSec = (now - startedAt) / 1000;
          const rate = bytesRead / Math.max(elapsedSec, 0.001);
          const etaSec = rate > 0 ? Math.max(0, (fileSize - bytesRead) / rate) : 0;
          const etaMin = Math.floor(etaSec / 60);
          const etaRem = Math.round(etaSec % 60);

          process.stdout.write(
            `\r[${filePath.split("/").pop()}] ${pct.toFixed(1)}% (${(bytesRead / 1e6).toFixed(1)}/${(fileSize / 1e6).toFixed(1)} MB) | issues: ${issueCount} | ETA: ${etaMin}m ${etaRem}s`
          );
        }

        parser.write(chunk);
      }
      parser.end();

      process.stdout.write("\n");
    } catch (err) {
      const { fileSize, tail } = readFileTail(filePath);
      const openPath = stack.map((f) => f.currentKey ?? f.type).join(".");
      parseError = err instanceof Error ? err.message : String(err);
      console.error("JSON stream parse failed", {
        filePath,
        fileSize,
        bytesRead,
        hitEof: bytesRead === fileSize,
        chunksRead,
        stackDepth: stack.length,
        openPath: openPath || "$",
        pendingKey,
        lastToken,
        tail,
        cause: parseError,
      });
    }

    await Promise.all(queue);
    await logQueue;
  } finally {
    logStream.end();
    await once(logStream, "finish");
  }

  await writeFile(
    reportPath,
    JSON.stringify(
      {
        filePath,
        logPath,
        issueCount,
        completedCleanly: parseError === null,
        parseError,
        completedAt: new Date().toISOString(),
      },
      null,
      2
    )
  );
  console.log(`Done. Found ${issueCount} issues. Log: ${logPath} | Summary: ${reportPath}`);
}

async function main(): Promise<void> {
  await checkJsonFile(DR_INPUT_FILE, DR_REPORT_FILE, DR_LOG_FILE);
  //   await checkJsonFile(WM_INPUT_FILE, WM_REPORT_FILE, WM_LOG_FILE);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
