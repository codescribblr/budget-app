import { isDateFormat, numberText, serialDate, type Sheet } from "./cells";
import { FileReadError } from "./errors";
import { tableScore, trimTable } from "./table";
import { decodeText } from "./text";
import { child, findAll, innerText, parseXml, unescapeXml, type XmlNode } from "./xml";
import { readBinarySheets } from "./xls";
import { openZip } from "./zip";

const column = (reference: string) => [...(reference.match(/^[A-Z]+/i)?.[0].toUpperCase() ?? "A")].reduce((sum, letter) => sum * 26 + letter.charCodeAt(0) - 64, 0) - 1;
const square = (rows: string[][]) => { const width = rows.reduce((most, row) => Math.max(most, row.length), 0); return rows.map((row) => Array.from({ length: width }, (_, index) => row[index] ?? "")); };

async function readXlsx(bytes: Uint8Array): Promise<Sheet[]> {
  const zip = openZip(bytes);
  const open = async (path: string) => { const entry = zip.get(path.toLowerCase()); return entry ? parseXml(decodeText(await entry.read())) : null; };
  if (zip.has("xl/workbook.bin")) throw new FileReadError("That’s an Excel binary workbook (.xlsb). Save it as .xlsx or CSV and try again.", "unsupported");
  if ([...zip.keys()].some((name) => name.startsWith("index/") || name.endsWith(".iwa"))) throw new FileReadError("That’s an Apple Numbers file. In Numbers, choose File, Export To, CSV, then upload the CSV.", "unsupported");
  const workbook = await open("xl/workbook.xml");
  if (!workbook) throw new FileReadError("That doesn’t look like a spreadsheet we can read. Save it as CSV and try again.", "unsupported");

  const strings = [...findAll(await open("xl/sharedStrings.xml") ?? parseXml(""), "si")].map(sharedText);
  const styles = await open("xl/styles.xml"), codes = new Map<number, string>();
  for (const format of findAll(styles ?? parseXml(""), "numFmt")) codes.set(Number(format.attributes.numFmtId), format.attributes.formatCode ?? "");
  const cellFormats = [...findAll(styles ?? parseXml(""), "cellXfs")][0];
  const dates = (cellFormats?.children ?? []).filter((node) => node.name === "xf").map((node) => { const id = Number(node.attributes.numFmtId); return isDateFormat(id, codes.get(id)); });
  const from1904 = [...findAll(workbook, "workbookPr")].some((node) => /^(1|true)$/.test(node.attributes.date1904 ?? ""));
  const links = new Map([...findAll(await open("xl/_rels/workbook.xml.rels") ?? parseXml(""), "Relationship")].map((node) => [node.attributes.Id, node.attributes.Target]));

  const sheets: Sheet[] = [];
  for (const sheet of findAll(workbook, "sheet")) {
    if (sheet.attributes.state && sheet.attributes.state !== "visible") continue;
    const target = links.get(sheet.attributes.id) ?? "";
    const page = target && await open(target.startsWith("/") ? target.slice(1) : `xl/${target.replace(/^\.\//, "")}`);
    if (!page) continue;
    const rows: string[][] = [];
    for (const row of findAll(page, "row")) {
      const cells: string[] = [];
      for (const cell of row.children) {
        if (cell.name !== "c") continue;
        cells[cell.attributes.r ? column(cell.attributes.r) : cells.length] = cellText(cell, strings, dates, from1904);
      }
      rows.push(Array.from(cells, (value) => value ?? ""));
    }
    sheets.push({ name: sheet.attributes.name ?? "", rows: square(rows) });
  }
  return sheets;
}
/** Phonetic guides (rPh) repeat the text in another script, so they are not part of it. */
const sharedText = (node: XmlNode): string => node.children.map((part) => part.name === "t" ? part.text : part.name === "r" ? child(part, "t")?.text ?? "" : "").join("");
function cellText(cell: XmlNode, strings: string[], dates: boolean[], from1904: boolean) {
  const value = child(cell, "v")?.text ?? "", type = cell.attributes.t ?? "n";
  if (type === "s") return strings[Number(value)] ?? "";
  if (type === "inlineStr") { const inline = child(cell, "is"); return inline ? sharedText(inline) : ""; }
  if (type === "str") return value;
  if (type === "b") return value === "1" ? "TRUE" : "FALSE";
  if (type === "e" || !value.trim()) return "";
  if (type === "d") return value.slice(0, 10);
  const number = Number(value);
  if (!Number.isFinite(number)) return value;
  return (dates[Number(cell.attributes.s ?? 0)] && serialDate(number, from1904)) || numberText(number);
}

/** Many banks' ".xls" is a web page with a table in it. */
function readHtml(text: string): Sheet[] {
  const clean = text.replace(/<!--[\s\S]*?-->|<(script|style)\b[\s\S]*?<\/\1>/gi, "");
  const tables = clean.split(/<table\b/i).slice(1);
  return tables.map((table, index) => ({ name: `Table ${index + 1}`, rows: square(table.split(/<\/table>/i)[0].split(/<tr\b[^>]*>/i).slice(1).map((row) =>
    row.split(/<t[dh]\b/i).slice(1).map((cell) => unescapeXml(cell.replace(/^[^>]*>/, "").replace(/<br\s*\/?>/gi, " ").replace(/<[^>]*>/g, "")).replace(/\s+/g, " ").trim()))) }));
}
/** Excel 2003's XML format. */
function readXmlSheets(text: string): Sheet[] {
  return [...findAll(parseXml(text), "Worksheet")].map((sheet) => ({ name: sheet.attributes.Name ?? "", rows: square([...findAll(sheet, "Row")].map((row) => {
    const cells: string[] = [];
    for (const cell of row.children) {
      if (cell.name !== "Cell") continue;
      const data = child(cell, "Data"), value = data ? innerText(data).trim() : "";
      cells[cell.attributes.Index ? Number(cell.attributes.Index) - 1 : cells.length] = data?.attributes.Type === "DateTime" ? value.slice(0, 10) : value;
    }
    return Array.from(cells, (value) => value ?? "");
  })) }));
}

export const isZip = (bytes: Uint8Array) => bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] <= 8;
export const isOldExcel = (bytes: Uint8Array) => [0xd0, 0xcf, 0x11, 0xe0].every((byte, index) => bytes[index] === byte);
export const isHtmlTable = (text: string) => /^\s*(?:<!doctype html|<html|<table|<meta|<style|<head|<body|<div|<!--)/i.test(text) && /<t[dh]\b/i.test(text);
export const isXmlSpreadsheet = (text: string) => /<(?:\w+:)?Workbook\b[^>]*urn:schemas-microsoft-com:office:spreadsheet/i.test(text.slice(0, 4000));

/** Every sheet that holds transactions, best first, already trimmed to its table. */
export async function readSheets(bytes: Uint8Array, text?: string): Promise<Sheet[]> {
  const sheets = isZip(bytes) ? await readXlsx(bytes) : isOldExcel(bytes) ? readBinarySheets(bytes)
    : isXmlSpreadsheet(text ?? "") ? readXmlSheets(text ?? "") : readHtml(text ?? "");
  const ranked = sheets.map((sheet) => ({ ...sheet, rows: trimTable(sheet.rows) })).map((sheet) => ({ sheet, score: tableScore(sheet.rows) }))
    .filter((entry) => entry.sheet.rows.length).sort((a, b) => b.score - a.score);
  const useful = ranked.filter((entry) => entry.score > 0);
  return (useful.length ? useful : ranked.slice(0, 1)).map((entry) => entry.sheet);
}
