/**
 * Import preview: the choices made in the import dialog (text encoding, delimiter, decimal and thousands
 * separators, heading row, Excel sheet and cell range) and the pure functions that apply them.
 * Nothing here touches the store or the DOM.
 */
import * as XLSX from "xlsx";
import type { TableKind } from "../types";
import { decodeText, importRowsToTable, xlsxCellText, type ImportResult } from "./io";
import { parseNumberLoose, splitExcludedMark } from "./templates";

export type TextEncoding = "auto" | "utf-8" | "utf-16le" | "utf-16be" | "windows-1252";
export type DelimiterChoice = "auto" | "," | ";" | "\t" | " ";
export type ThousandsChoice = "none" | "," | "." | " " | "'";

export interface ImportChoices {
  encoding: TextEncoding;
  delimiter: DelimiterChoice;
  decimal: "." | ",";
  thousands: ThousandsChoice;
  /** Row (1-based, counted in the file) that holds the headings; 0 = no heading row. Rows above it are skipped. */
  headerRow: number;
  /** Excel: sheet to read (default: first sheet with data). */
  sheet?: string;
  /** Excel: cell range such as "B2:F40" (empty = the whole sheet). */
  range?: string;
}

export const ENCODING_LABELS: Record<TextEncoding, string> = {
  auto: "Automatic",
  "utf-8": "UTF-8",
  "utf-16le": "UTF-16 (little-endian)",
  "utf-16be": "UTF-16 (big-endian)",
  "windows-1252": "Windows-1252 / Latin-1",
};

export const DELIMITER_LABELS: Record<DelimiterChoice, string> = {
  auto: "Automatic",
  ",": "Comma",
  ";": "Semicolon",
  "\t": "Tab",
  " ": "Space",
};

export const isExcelName = (name: string) => /\.(xlsx|xlsm|xls|ods)$/i.test(name);

/** Text from bytes in the chosen encoding ("auto" honours a byte-order mark and falls back to Windows-1252). */
export function decodeWith(bytes: Uint8Array, enc: TextEncoding): string {
  if (enc === "auto") return decodeText(bytes);
  const bom = (enc === "utf-8" && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) ? 3 : (enc.startsWith("utf-16") && ((bytes[0] === 0xff && bytes[1] === 0xfe) || (bytes[0] === 0xfe && bytes[1] === 0xff))) ? 2 : 0;
  try {
    return new TextDecoder(enc).decode(bytes.subarray(bom));
  } catch {
    let s = "";
    for (const b of bytes) s += String.fromCharCode(b);
    return s;
  }
}

/** The delimiter used by the first line that has one (outside quotes): tab, semicolon or comma. */
export function detectDelimiter(text: string): "," | ";" | "\t" {
  const counts: Record<string, number> = { "\t": 0, ";": 0, ",": 0 };
  let q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"') q = !q;
    else if (!q && (c === "\n" || c === "\r")) {
      if (counts["\t"] + counts[";"] + counts[","] > 0) break;
    } else if (!q && c in counts) counts[c]++;
  }
  if (counts["\t"] > 0) return "\t";
  return counts[";"] > counts[","] ? ";" : ",";
}

/**
 * Split delimited text into rows (quoted fields may hold delimiters, line breaks and "" escapes).
 * With a space delimiter, runs of spaces count as one separator and leading spaces are ignored.
 * Completely empty lines are dropped.
 */
export function splitText(text: string, delim: string): string[][] {
  text = text.replace(/^﻿/, "");
  const rows: string[][] = [];
  let row: string[] = [];
  let cur = "";
  let q = false;
  let started = false; // something (even an empty quoted field) in the current field
  const space = delim === " ";
  const endField = () => {
    if (space && !started && cur === "") return; // runs of spaces
    row.push(cur);
    cur = "";
    started = false;
  };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"' && text[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (c === '"') q = false;
      else cur += c;
    } else if (c === '"' && cur === "") {
      q = true;
      started = true;
    } else if (c === delim) endField();
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      if (!space || started || cur !== "") row.push(cur);
      rows.push(row);
      row = [];
      cur = "";
      started = false;
    } else {
      cur += c;
      started = true;
    }
  }
  if (cur !== "" || started || row.length) {
    if (!space || started || cur !== "") row.push(cur);
    rows.push(row);
  }
  return rows.filter((r) => r.some((c) => c.trim() !== ""));
}

/** Sheets of a workbook that hold data. */
export function workbookSheets(wb: XLSX.WorkBook): string[] {
  return wb.SheetNames.filter((n) => !!wb.Sheets[n]?.["!ref"]);
}

/** Read the bytes of an Excel file (keeps number formats, so dates come out as dates). */
export function readWorkbook(bytes: Uint8Array): XLSX.WorkBook {
  return XLSX.read(bytes, { type: "array", cellNF: true });
}

/** Normalise a range typed by the user ("b2 : f40", "B2-F40") or return null if it isn't one. */
export function parseRange(s: string | undefined): XLSX.Range | null {
  const t = (s ?? "").trim().toUpperCase().replace(/\s+/g, "").replace(/[-–]/, ":");
  if (!t) return null;
  if (!/^[A-Z]{1,3}\d{1,7}(:[A-Z]{1,3}\d{1,7})?$/.test(t)) return null;
  const r = XLSX.utils.decode_range(t.includes(":") ? t : `${t}:${t}`);
  return { s: { r: Math.min(r.s.r, r.e.r), c: Math.min(r.s.c, r.e.c) }, e: { r: Math.max(r.s.r, r.e.r), c: Math.max(r.s.c, r.e.c) } };
}

/** Rows of one sheet (optionally only a cell range). Empty rows are dropped; trailing empty cells trimmed. */
export function sheetRows(wb: XLSX.WorkBook, sheet: string, range?: string): string[][] {
  const ws = wb.Sheets[sheet];
  if (!ws || !ws["!ref"]) return [];
  const full = XLSX.utils.decode_range(ws["!ref"]);
  const want = parseRange(range);
  const r0 = want ? want.s.r : full.s.r;
  const r1 = want ? Math.min(want.e.r, full.e.r) : full.e.r;
  const c0 = want ? want.s.c : full.s.c;
  const c1 = want ? Math.min(want.e.c, full.e.c) : full.e.c;
  const rows: string[][] = [];
  for (let r = r0; r <= r1; r++) {
    const row: string[] = [];
    for (let c = c0; c <= c1; c++) row.push(xlsxCellText(ws[XLSX.utils.encode_cell({ r, c })]));
    while (row.length && row[row.length - 1] === "") row.pop();
    if (row.some((v) => v.trim() !== "")) rows.push(row);
  }
  return rows;
}

/** Raw rows of a text file under the given choices, and the delimiter that was used. */
export function textRows(bytes: Uint8Array, ch: Pick<ImportChoices, "encoding" | "delimiter">): { rows: string[][]; delimiter: string } {
  const text = decodeWith(bytes, ch.encoding);
  const delimiter = ch.delimiter === "auto" ? detectDelimiter(text) : ch.delimiter;
  return { rows: splitText(text, delimiter), delimiter };
}

/** First guesses for a file: semicolon files use decimal commas; the first row is a heading row when it has text. */
export function guessChoices(rows: string[][], delimiter: string): Pick<ImportChoices, "decimal" | "thousands" | "headerRow"> {
  const cells = rows.slice(0, 200).flat().map((c) => c.trim());
  // decimal commas: semicolon files, or numbers like "0,5" / "12,75" (a comma not followed by exactly three digits)
  const decimal: "." | "," = delimiter === ";" || (delimiter !== "," && cells.some((c) => /^[+-]?\d+,\d+$/.test(c) && !/^[+-]?\d{1,3},\d{3}$/.test(c))) ? "," : ".";
  const other = decimal === "," ? "." : ",";
  const thousands: ThousandsChoice = cells.some((c) => readNumber(c, decimal, "none") === null && readNumber(c, decimal, other) !== null) ? other : "none";
  const isNum = (c: string) => c.trim() === "" || numberReader({ decimal, thousands })(c) !== undefined;
  const headerRow = rows.length > 1 && rows[0].some((c) => !isNum(c)) ? 1 : 0;
  return { decimal, thousands, headerRow };
}

/**
 * A number written with the given decimal and thousands separators, or null. Thousands separators must
 * group exactly three digits ("1,234,567"). Plain numbers ("2.5", "1e-6", "-3") are always accepted when the
 * decimal separator is a dot; a trailing "*" (excluded value) is ignored here.
 */
export function readNumber(s: string, decimal: "." | ",", thousands: ThousandsChoice): number | null {
  let t = splitExcludedMark(s).text.trim();
  if (t === "") return null;
  if (thousands !== "none") {
    const sep = thousands === "." ? "\\." : thousands === " " ? "[   ]" : thousands;
    const dec = decimal === "." ? "\\." : ",";
    const re = new RegExp(`^[+-]?\\d{1,3}(${sep}\\d{3})+(${dec}\\d+)?$`);
    if (re.test(t)) t = t.replace(new RegExp(sep, "g"), "");
  }
  if (decimal === ",") {
    if (t.includes(".")) return null; // "1.5" is not a number when the decimal separator is a comma
    t = t.replace(",", ".");
  } else if (t.includes(",")) return null;
  if (/^[+-]?0[xob]/i.test(t) || /infinity/i.test(t)) return null;
  const v = parseNumberLoose(t);
  return v;
}

/** Rows from the heading row on (rows above the chosen heading row are skipped). */
export function prepareRows(raw: string[][], ch: Pick<ImportChoices, "headerRow">): string[][] {
  return raw.slice(Math.max(0, ch.headerRow - 1));
}

const MISSING = /^(na|n\/a|nan|null|none|missing|-|–|—|\.|#n\/a)$/i;

/** Number reader for the chosen separators, with the same rules as everywhere else for blanks, NA and TRUE / FALSE. */
export function numberReader(ch: Pick<ImportChoices, "decimal" | "thousands">): (s: string) => number | null | undefined {
  return (s: string) => {
    const t = s.trim();
    if (t === "" || MISSING.test(t)) return null;
    if (/^(true|false)$/i.test(t)) return /^true$/i.test(t) ? 1 : 0;
    const v = readNumber(t, ch.decimal, ch.thousands);
    return v === null ? undefined : v;
  };
}

export interface ImportPreview {
  /** Rows as they will be read (heading row first when there is one). */
  rows: string[][];
  result: ImportResult;
  /** Cells (indexes into `rows`) whose text is read as blank: "row:col". */
  blanks: Set<string>;
}

/** Build the table the dialog would create, and find the cells that will be read as blank. */
export function previewImport(raw: string[][], ch: ImportChoices, kind: TableKind, name: string, replicates: number): ImportPreview {
  const rows = prepareRows(raw, ch);
  const blanks = new Set<string>();
  const number = numberReader(ch);
  const result = importRowsToTable(rows, kind, name, replicates, { header: ch.headerRow > 0, decimalComma: ch.decimal === ",", number, onIgnored: (r, c) => blanks.add(`${r}:${c}`) });
  // the template layout ("A:Y1"…) is read by its own reader, which doesn't say which cells were left blank
  if (result.ignored.count && !blanks.size) {
    rows.forEach((r, i) => {
      if (i === 0 && ch.headerRow > 0) return;
      r.forEach((c, j) => {
        if (j === 0) return;
        const t = c.trim();
        if (number(t) === undefined) blanks.add(`${i}:${j}`);
      });
    });
  }
  return { rows, result, blanks };
}
