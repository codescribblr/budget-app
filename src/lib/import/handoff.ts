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

/** The rest of what an import keeps in this tab. */
const steps = ["parsedTransactions", "parsedFileName", "importIsHistorical", "queuedBatchId", "queuedProcessedTransactions", "queuedBatchInfo"];

/** A file is being read or matched in this tab, and isn't in the review queue yet. */
export function importUnderway() {
  try { return !!held || [KEY, "parsedTransactions"].some((key) => sessionStorage.getItem(key)); } catch { return !!held; }
}

/** A file read for one budget must not be finished in another. What was already queued is saved with its budget. */
export function forgetImport() {
  clearHandoff();
  for (const key of steps) sessionStorage.removeItem(key);
}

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
