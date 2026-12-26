import type { FileAccount } from "./accounts";
import { FileReadError } from "./errors";
import { FILE_LIMIT, shortFormats } from "./formats";
import { decodeText } from "./text";
import { readDelimited, tableScore, trimTable } from "./table";

export type FileReading =
  /** Columns that may need matching, from a CSV or a spreadsheet. */
  | { kind: "table"; format: "csv" | "excel"; rows: string[][]; /** Other sheets that also hold transactions. */ otherSheets: string[]; sheet: string | null }
  /** A bank download that already says what everything is. */
  | { kind: "accounts"; format: "ofx" | "qif" | "iif"; accounts: FileAccount[] }
  /** Read on the server, because it takes a much larger library. */
  | { kind: "pdf" };

const starts = (bytes: Uint8Array, text: string) => [...text].every((letter, index) => bytes[index] === letter.charCodeAt(0));

/**
 * Work out what a file really is and read it. Contents decide, not the name: banks save web pages
 * as .xls, QuickBooks files as .txt, and phones often drop the extension altogether.
 */
export async function readStatementFile(file: File): Promise<FileReading> {
  if (!file.size) throw new FileReadError("That file is empty. Try downloading it again.", "empty");
  if (file.size > FILE_LIMIT) throw new FileReadError("That file is larger than 15 MB. Try a shorter date range.", "too-large");
  const bytes = new Uint8Array(await file.arrayBuffer()), name = file.name.toLowerCase();
  if (starts(bytes, "%PDF") || new TextDecoder("latin1").decode(bytes.subarray(0, 1024)).includes("%PDF-")) return { kind: "pdf" };
  if (starts(bytes, "\x89PNG") || (bytes[0] === 0xff && bytes[1] === 0xd8) || starts(bytes, "GIF8") || /\.(?:png|jpe?g|heic|heif|webp|gif)$/.test(name))
    throw new FileReadError(`Photos and screenshots can’t be imported. Download your transactions from your bank as ${shortFormats}.`, "unsupported");
  const { isHtmlTable, isOldExcel, isXmlSpreadsheet, isZip, readSheets } = await import("./excel");
  const sheet = async (text?: string): Promise<FileReading> => {
    const sheets = await readSheets(bytes, text);
    if (!sheets.length) throw new FileReadError("That spreadsheet is empty.", "empty");
    return { kind: "table", format: "excel", rows: sheets[0].rows, sheet: sheets[0].name || null, otherSheets: sheets.slice(1).map((entry) => entry.name) };
  };
  if (isZip(bytes) || isOldExcel(bytes)) return sheet();

  const text = decodeText(bytes);
  const { isOfx, readOfx } = await import("./ofx");
  if (isOfx(text)) return { kind: "accounts", format: "ofx", accounts: withRows(readOfx(text)) };
  const { isQif, readQif } = await import("./qif");
  if (isQif(text)) return { kind: "accounts", format: "qif", accounts: withRows(readQif(text)) };
  const { isIif, readIif } = await import("./iif");
  if (isIif(text)) return { kind: "accounts", format: "iif", accounts: withRows(readIif(text)) };
  if (isXmlSpreadsheet(text) || isHtmlTable(text)) return sheet(text);
  if (/\.(?:docx?|pages|numbers|zip|json|xml|qdf|qbb|qbw|qbm)$/.test(name) || /\u0000/.test(text.slice(0, 2000)))
    throw new FileReadError(/\.qb[bwm]$/.test(name) ? "That’s a QuickBooks company file, which only QuickBooks can open. Export the account’s transactions as CSV, Excel or IIF instead."
      : /\.qdf$/.test(name) ? "That’s a Quicken data file, which only Quicken can open. In Quicken, export the account as QIF instead."
      : `We can’t read that kind of file. Use ${shortFormats}.`, "unsupported");
  const rows = trimTable(readDelimited(text));
  if (!rows.length) throw new FileReadError("That file is empty. Try downloading it again.", "empty");
  if (/^\s*</.test(text) || (!tableScore(rows) && rows.every((row) => row.length < 2))) throw new FileReadError(/^\s*</.test(text) ? "That’s a web page, not a list of transactions. Your bank may have signed you out; sign in and download the file again." : `We couldn’t find any transactions in that file. Use ${shortFormats} from your bank’s website.`, "unsupported");
  return { kind: "table", format: "csv", rows, sheet: null, otherSheets: [] };
}

function withRows(accounts: FileAccount[]) {
  const filled = accounts.filter((account) => account.transactions.length);
  if (!filled.length) throw new FileReadError("That file doesn’t have any transactions in it. Try downloading it again with a wider date range.", "empty");
  return filled;
}
export { FileReadError };
