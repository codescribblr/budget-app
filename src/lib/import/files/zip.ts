import { FileReadError } from "./errors";

/** Opens the zip an .xlsx file really is, using the browser's own decompressor. */
const LIMIT = 80_000_000;
export interface ZipEntry { name: string; read: () => Promise<Uint8Array> }

export function openZip(bytes: Uint8Array): Map<string, ZipEntry> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), entries = new Map<string, ZipEntry>();
  let end = -1;
  for (let at = bytes.length - 22; at >= Math.max(0, bytes.length - 65_557); at--) if (view.getUint32(at, true) === 0x06054b50) { end = at; break; }
  if (end < 0) throw new FileReadError("That spreadsheet looks damaged or only partly downloaded. Try downloading it again.");
  let at = view.getUint32(end + 16, true);
  for (let count = view.getUint16(end + 10, true); count > 0 && at + 46 <= bytes.length && view.getUint32(at, true) === 0x02014b50; count--) {
    const method = view.getUint16(at + 10, true), size = view.getUint32(at + 20, true), nameLength = view.getUint16(at + 28, true), start = view.getUint32(at + 42, true);
    const name = new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + nameLength)).replace(/\\/g, "/").replace(/^\//, "");
    entries.set(name.toLowerCase(), { name, read: async () => {
      const from = start + 30 + view.getUint16(start + 26, true) + view.getUint16(start + 28, true), data = bytes.subarray(from, from + size);
      if (method === 0) return data;
      if (method !== 8) throw new FileReadError("That spreadsheet is saved in a way we can’t open. Save it as CSV and try again.", "unsupported");
      return inflate(data);
    } });
    at += 46 + nameLength + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
  }
  return entries;
}

async function inflate(data: Uint8Array): Promise<Uint8Array> {
  const reader = new Blob([data as BlobPart]).stream().pipeThrough(new DecompressionStream("deflate-raw")).getReader(), parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    // A tiny file can unpack into gigabytes. No bank statement does.
    if (size > LIMIT) { await reader.cancel(); throw new FileReadError("That spreadsheet is too large to read here. Save the sheet with your transactions as CSV.", "too-large"); }
    parts.push(value);
  }
  const whole = new Uint8Array(size);
  let at = 0;
  for (const part of parts) { whole.set(part, at); at += part.length; }
  return whole;
}
