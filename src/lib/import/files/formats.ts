/** What people can upload, in one place, so every screen offers and names the same files. */
export const statementFormats = [
  { id: "bank", title: "QuickBooks or Quicken", files: "QBO, QFX, OFX, QIF or IIF", help: "the most reliable choice. Your bank may call it “Web Connect”.", extensions: [".qbo", ".qfx", ".ofx", ".qif", ".iif"] },
  { id: "sheet", title: "CSV or Excel", files: "CSV, TSV, XLSX or XLS", help: "works with nearly every bank and can go back further than statements.", extensions: [".csv", ".tsv", ".txt", ".tab", ".xlsx", ".xls", ".xlsm"] },
  { id: "pdf", title: "PDF statement", files: "PDF", help: "use this if it’s all your bank offers. Scanned copies can’t be read.", extensions: [".pdf"] },
] as const;
/** Phones hide files whose type they do not know, so the usual types are listed next to the extensions. */
export const acceptedFiles = [...statementFormats.flatMap((format) => [...format.extensions]),
  "text/csv", "text/plain", "text/tab-separated-values", "application/pdf", "application/vnd.ms-excel", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/x-ofx", "application/ofx", "application/vnd.intu.qbo", "application/vnd.intu.qfx", "application/x-qif", "application/qif"].join(",");
export const shortFormats = "CSV, Excel, PDF, QuickBooks (QBO) or Quicken (QFX, QIF)";
export const FILE_LIMIT = 15_000_000;
