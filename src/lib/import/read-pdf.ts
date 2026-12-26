import { FileReadError } from "./files/errors";
import type { PdfReply } from "./statement";

/** PDFs are read on our server, because the reader is too large to send to a phone. */
export async function readPdfOnServer(file: File): Promise<PdfReply> {
  const body = new FormData();
  body.append("file", file);
  let response: Response;
  try { response = await fetch("/api/import/process-pdf", { method: "POST", body }); } catch { throw new FileReadError("We couldn’t send that PDF. Check your connection and try again."); }
  const reply = await response.json().catch(() => null);
  if (response.ok && reply?.account) return reply;
  if (response.status === 413) throw new FileReadError("That PDF is too large to upload. Try a shorter date range.", "too-large");
  throw new FileReadError(reply?.error ?? "We couldn’t read that PDF. If your bank offers a CSV or QuickBooks download, use that instead.");
}
