import type { CSVAnalysisResult } from "../column-analyzer";

/**
 * Carries a file from the upload page to the column mapping page. Memory comes first, because a
 * year of transactions can be more than the browser's session storage holds. The stored copy only
 * lets a refresh keep its place.
 */
export interface MappingHandoff { rows: string[][]; analysis: CSVAnalysisResult; fileName: string; accountId: number | null; cardId: number | null; historical: boolean }
const KEY = "importMapping";
/** Left by earlier versions of the upload page. Stale ones used to leak into the next upload. */
const oldKeys = ["csvAnalysis", "csvData", "csvFileName", "csvTargetAccountId", "csvTargetCreditCardId", "csvIsHistorical", "csvTemplateId", "csvMappingName", "csvFingerprint", "csvDateFormat", "remapBatchId"];
let held: MappingHandoff | null = null;

export function clearHandoff() {
  held = null;
  for (const key of [KEY, ...oldKeys]) sessionStorage.removeItem(key);
}
export function handOff(file: MappingHandoff) {
  clearHandoff();
  held = file;
  try { sessionStorage.setItem(KEY, JSON.stringify(file)); } catch { /* Too large to store. It is still held in memory. */ }
}
export function takeHandoff(): MappingHandoff | null {
  if (held) return held;
  try { return JSON.parse(sessionStorage.getItem(KEY) ?? "null"); } catch { return null; }
}
