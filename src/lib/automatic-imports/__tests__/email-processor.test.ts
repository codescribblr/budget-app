import { beforeEach, describe, expect, it, vi } from "vitest";
const queue = vi.hoisted(() => vi.fn());
vi.mock("../queue-manager", () => ({ queueTransactions: queue }));
import { processEmailAttachments } from "../email-processor";

const send = (attachments: { filename: string; contentType: string; content: string }[], extra = {}) =>
  processEmailAttachments({ importSetupId: 4, sourceBatchId: "email-1", accountId: 9, targetAccountId: 3, attachments: attachments.map((item) => ({ ...item, content: Buffer.from(item.content) })), ...extra });
const csv = "Date,Description,Amount\n01/02/2026,Payroll,900.00\n01/03/2026,Store,-9.00\n01/04/2026,Cafe,-4.00\n01/05/2026,Fuel,-30.00";
const qif = "!Type:Bank\nD01/02/2026\nT-9.00\nPStore\n^\n";

describe("statements that arrive by email", () => {
  beforeEach(() => { queue.mockReset(); queue.mockImplementation(async ({ transactions }) => transactions.length); });
  it("files them under the chosen account and keeps the original table", async () => {
    expect(await send([{ filename: "activity.csv", contentType: "text/csv", content: csv }])).toMatchObject({ queued: 4, errors: [] });
    const saved = queue.mock.calls[0][0];
    expect(saved.transactions.every((row: { account_id: number }) => row.account_id === 3)).toBe(true);
    expect(saved).toMatchObject({ sourceBatchId: "email-1", csvFileName: "activity.csv", processingTasks: { csv_mapping: true, duplicate_detection: false, import_defaults_assignment: true } });
    expect(saved.csvData).toHaveLength(5);
  });
  it("reads every supported format, and gives each file its own batch with a steady name", async () => {
    const files = [{ filename: "activity.csv", contentType: "text/csv", content: csv }, { filename: "bank.qif", contentType: "application/octet-stream", content: qif }];
    await send(files); await send(files);
    expect(queue.mock.calls.map(([call]) => call.sourceBatchId)).toEqual(["email-1", "email-1-2", "email-1", "email-1-2"]);
  });
  it("ignores the logo in the signature", async () => {
    const result = await send([{ filename: "logo.png", contentType: "image/png", content: "x" }, { filename: "activity.csv", contentType: "text/csv", content: csv }]);
    expect(result.errors).toEqual([]);
    expect((await send([{ filename: "logo.png", contentType: "image/png", content: "x" }])).errors).toHaveLength(1);
  });
  it("counts rows it could not read, so the review page can say so", async () => {
    await send([{ filename: "activity.csv", contentType: "text/csv", content: csv.replace("-9.00", "n/a?") }]);
    expect(queue.mock.calls[0][0]).toMatchObject({ csvAnalysis: { rowsToFix: 1 } });
    expect(queue.mock.calls[0][0].transactions).toHaveLength(3);
  });
  it("asks for the columns to be checked when it had to guess which way money went", async () => {
    await send([{ filename: "activity.csv", contentType: "text/csv", content: "Date,Description,Amount\n01/02/2026,Alpha Goods,40.00\n01/05/2026,Beta Goods,18.00\n01/09/2026,Gamma Goods,22.00" }]);
    expect(queue.mock.calls[0][0].processingTasks.csv_mapping).toBe(false);
  });
  it("reports a file it cannot read and still imports the others", async () => {
    const result = await send([{ filename: "notes.csv", contentType: "text/csv", content: "hello" }, { filename: "activity.csv", contentType: "text/csv", content: csv }]);
    expect(result.queued).toBe(4);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]).toContain("notes.csv");
  });
});
