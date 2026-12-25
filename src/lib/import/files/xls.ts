import { FileReadError } from "./errors";
import { isDateFormat, numberText, serialDate, type Sheet } from "./cells";

/**
 * Excel 97–2003 workbooks. The file is a small disk image holding a "Workbook" stream, and the
 * stream is a list of records. Only cell values, shared text and number formats are read.
 */
const damaged = () => new FileReadError("That spreadsheet looks damaged or only partly downloaded. Try downloading it again, or save it as CSV.");

function workbookStream(bytes: Uint8Array): Uint8Array {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const size = 1 << view.getUint16(30, true), small = 1 << view.getUint16(32, true), cutoff = view.getUint32(56, true), END = 0xfffffffa;
  if (size < 512 || size > 4096) throw damaged();
  const sector = (index: number) => (index + 1) * size, total = Math.ceil(bytes.length / size);
  const table: number[] = [], tableSectors: number[] = [];
  for (let index = 0; index < 109; index++) tableSectors.push(view.getUint32(76 + index * 4, true));
  for (let next = view.getUint32(68, true), count = 0; next < END && count < total; count++) {
    if (sector(next) + size > bytes.length) throw damaged();
    for (let index = 0; index < size / 4 - 1; index++) tableSectors.push(view.getUint32(sector(next) + index * 4, true));
    next = view.getUint32(sector(next) + size - 4, true);
  }
  for (const index of tableSectors) if (index < END && sector(index) + size <= bytes.length) for (let at = 0; at < size; at += 4) table.push(view.getUint32(sector(index) + at, true));
  const chain = (start: number, links: number[], unit: number, source: Uint8Array, offset: (index: number) => number) => {
    const parts: Uint8Array[] = [];
    for (let next = start, count = 0; next < END && next !== undefined && count <= links.length; next = links[next], count++) parts.push(source.subarray(offset(next), offset(next) + unit));
    const whole = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
    parts.reduce((at, part) => { whole.set(part, at); return at + part.length; }, 0);
    return whole;
  };
  const directory = chain(view.getUint32(48, true), table, size, bytes, sector), entries = new DataView(directory.buffer), names: string[] = [];
  let root: { start: number } | null = null, book: { start: number; length: number } | null = null;
  for (let at = 0; at + 128 <= directory.length; at += 128) {
    const length = entries.getUint16(at + 64, true), name = new TextDecoder("utf-16le").decode(directory.subarray(at, at + Math.max(0, Math.min(64, length) - 2)));
    const entry = { start: entries.getUint32(at + 116, true), length: entries.getUint32(at + 120, true) };
    names.push(name);
    if (directory[at + 66] === 5) root = entry;
    else if (/^(?:workbook|book)$/i.test(name) && (!book || /^workbook$/i.test(name))) book = entry;
  }
  if (names.some((name) => /^Encrypt/i.test(name))) throw new FileReadError("That spreadsheet is protected with a password. Save a copy without the password, or download a CSV.", "locked");
  if (!book) throw new FileReadError("That file isn’t a spreadsheet we can read. Save it as .xlsx or CSV and try again.", "unsupported");
  if (book.length >= cutoff || !root) return chain(book.start, table, size, bytes, sector).subarray(0, book.length);
  const store = chain(root.start, table, size, bytes, sector), smallTable = chain(view.getUint32(60, true), table, size, bytes, sector), links: number[] = [];
  const smallView = new DataView(smallTable.buffer);
  for (let at = 0; at + 4 <= smallTable.length; at += 4) links.push(smallView.getUint32(at, true));
  return chain(book.start, links, small, store, (index) => index * small).subarray(0, book.length);
}

/** Shared text can be cut anywhere by a CONTINUE record, and each piece restates whether letters take one byte or two. */
class TextReader {
  private part = 0; private at = 0;
  constructor(private readonly parts: Uint8Array[]) {}
  private byte() { while (this.part < this.parts.length && this.at >= this.parts[this.part].length) { this.part++; this.at = 0; } return this.parts[this.part]?.[this.at++] ?? 0; }
  private number(bytes: number) { let value = 0; for (let index = 0; index < bytes; index++) value += this.byte() * 256 ** index; return value; }
  skip(count: number) { for (let index = 0; index < count; index++) this.byte(); }
  get done() { return this.part >= this.parts.length || (this.part === this.parts.length - 1 && this.at >= this.parts[this.part].length); }
  text() {
    const length = this.number(2), flags = this.byte(), runs = flags & 8 ? this.number(2) : 0, extra = flags & 4 ? this.number(4) : 0;
    let wide = !!(flags & 1), out = "";
    for (let index = 0; index < length && !this.done; index++) {
      if (this.at >= this.parts[this.part].length) { this.part++; this.at = 0; wide = !!(this.byte() & 1); }
      out += String.fromCharCode(this.number(wide ? 2 : 1));
    }
    this.skip(runs * 4 + extra);
    return out;
  }
}

export function readBinarySheets(bytes: Uint8Array): Sheet[] {
  if (bytes.length < 1024) throw damaged();
  const stream = workbookStream(bytes), view = new DataView(stream.buffer, stream.byteOffset, stream.byteLength);
  const sheets: { name: string; start: number; visible: boolean }[] = [], formats = new Map<number, string>(), styles: number[] = [];
  let strings: string[] = [], from1904 = false;
  const records = function* (start: number) {
    for (let at = start; at + 4 <= stream.length;) {
      const type = view.getUint16(at, true), length = view.getUint16(at + 2, true);
      yield { type, at: at + 4, length, next: at + 4 + length };
      at += 4 + length;
    }
  };
  const shortText = (at: number, countBytes: 1 | 2) => {
    const count = countBytes === 1 ? stream[at] : view.getUint16(at, true), wide = stream[at + countBytes] & 1, from = at + countBytes + 1;
    return new TextDecoder(wide ? "utf-16le" : "windows-1252").decode(stream.subarray(from, from + count * (wide ? 2 : 1)));
  };
  let shared: Uint8Array[] | null = null, first = true;
  for (const { type, at, length } of records(0)) {
    if (first) { first = false; if (type !== 0x809 || view.getUint16(at, true) !== 0x600) throw new FileReadError("That spreadsheet was saved by a very old version of Excel. Save it as .xlsx or CSV and try again.", "unsupported"); }
    if (shared && type !== 0x3c) { const reader = new TextReader(shared), count = view.getUint32(shared[0].byteOffset - stream.byteOffset + 4, true); reader.skip(8); for (let index = 0; index < count && !reader.done; index++) strings.push(reader.text()); shared = null; }
    if (type === 0x0a) break;
    if (type === 0x2f) throw new FileReadError("That spreadsheet is protected with a password. Save a copy without the password, or download a CSV.", "locked");
    if (type === 0x22) from1904 = view.getUint16(at, true) === 1;
    else if (type === 0x85) { if (!(stream[at + 5] & 0x0f)) sheets.push({ start: view.getUint32(at, true), visible: !(stream[at + 4] & 3), name: shortText(at + 6, 1) }); }
    else if (type === 0x41e) formats.set(view.getUint16(at, true), shortText(at + 2, 2));
    else if (type === 0xe0) styles.push(view.getUint16(at + 2, true));
    else if (type === 0xfc) { shared = [stream.subarray(at, at + length)]; strings = []; }
    else if (type === 0x3c && shared) shared.push(stream.subarray(at, at + length));
  }
  const show = (value: number, style: number) => { const id = styles[style] ?? 0; return (isDateFormat(id, formats.get(id)) && serialDate(value, from1904)) || numberText(value); };
  /** A compact number: 30 bits that are either a whole number or the top of a decimal, maybe times 100. */
  const compact = (raw: number) => {
    let value: number;
    if (raw & 2) value = raw >> 2;
    else { const buffer = new DataView(new ArrayBuffer(8)); buffer.setInt32(0, raw & ~3); value = buffer.getFloat64(0); }
    return raw & 1 ? value / 100 : value;
  };
  return sheets.filter((sheet) => sheet.visible).map((sheet) => {
    const rows: string[][] = [];
    const put = (row: number, column: number, text: string) => { (rows[row] ??= [])[column] = text; };
    let waiting: { row: number; column: number } | null = null, depth = 0;
    for (const { type, at, length } of records(sheet.start)) {
      if (type === 0x809) { depth++; continue; }
      if (type === 0x0a) { if (--depth <= 0) break; continue; }
      if (depth > 1) continue; // A chart inside the sheet.
      const row = length >= 6 ? view.getUint16(at, true) : 0, column = length >= 6 ? view.getUint16(at + 2, true) : 0, style = length >= 6 ? view.getUint16(at + 4, true) : 0;
      if (type === 0xfd) put(row, column, strings[view.getUint32(at + 6, true)] ?? "");
      else if (type === 0x204) put(row, column, shortText(at + 6, 2));
      else if (type === 0x203) put(row, column, show(view.getFloat64(at + 6, true), style));
      else if (type === 0x27e) put(row, column, show(compact(view.getInt32(at + 6, true)), style));
      else if (type === 0xbd) for (let index = 0; index < (length - 6) / 6; index++) put(row, column + index, show(compact(view.getInt32(at + 6 + index * 6, true)), view.getUint16(at + 4 + index * 6, true)));
      else if (type === 0x06) {
        if (view.getUint16(at + 12, true) !== 0xffff) put(row, column, show(view.getFloat64(at + 6, true), style));
        else if (stream[at + 6] === 0) waiting = { row, column };
      } else if (type === 0x207 && waiting) { put(waiting.row, waiting.column, shortText(at, 2)); waiting = null; }
    }
    const width = rows.reduce((most, row) => Math.max(most, row?.length ?? 0), 0);
    return { name: sheet.name, rows: Array.from(rows, (row) => Array.from({ length: width }, (_, index) => row?.[index] ?? "")) };
  });
}
