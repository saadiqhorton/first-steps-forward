// Shared JSONL framing for every harness: LF-only records, an 8 MiB cap on
// an unterminated line, and a parse that never throws on `null` / arrays /
// truncated JSON. kit.mjs re-exports these so CLI adapters keep one import.

export const JSONL_MAX_LINE = 8 * 1024 * 1024;

/**
 * Parse one JSONL record into a plain object. `null`, arrays, primitives, and
 * malformed text are skipped (the turn must not throw or fabricate a reply).
 * @param {string} line
 * @returns {Record<string, unknown> | null}
 */
export function jsonObject(line) {
  try {
    const value = JSON.parse(line);
    if (value && typeof value === "object" && !Array.isArray(value)) return value;
  } catch {} // eslint-disable-line ade/no-swallowed-error, no-empty -- malformed JSON is not an event
  return null;
}

/**
 * Calls `onLine` for each complete, non-blank line, buffering partial ones.
 * Drops an unterminated record larger than `maxLine` (default 8 MiB).
 * @param {(line: string) => void} onLine
 * @param {{ maxLine?: number, onDropped?: (length: number) => void }} [options]
 */
export function lines(onLine, { maxLine = JSONL_MAX_LINE, onDropped } = {}) {
  let buffer = "";
  let dropping = false;
  return {
    push(data) {
      const chunk = data.toString();
      let start = 0;
      while (start < chunk.length) {
        const newline = chunk.indexOf("\n", start);
        const end = newline < 0 ? chunk.length : newline;
        if (!dropping) {
          if (buffer.length + end - start > maxLine) {
            onDropped?.(buffer.length + end - start);
            buffer = "";
            dropping = true;
          } else {
            buffer += chunk.slice(start, end);
          }
        }
        if (newline < 0) break;
        if (!dropping && buffer.trim())
          onLine(buffer.endsWith("\r") ? buffer.slice(0, -1) : buffer);
        buffer = "";
        dropping = false;
        start = newline + 1;
      }
    },
    flush() {
      if (!dropping && buffer.trim()) onLine(buffer);
      buffer = "";
      dropping = false;
    },
  };
}
