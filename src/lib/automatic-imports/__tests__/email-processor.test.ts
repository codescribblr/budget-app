import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
const { queue, pdf, setup } = vi.hoisted(() => ({ queue: vi.fn(), pdf: vi.fn(), setup: { current: {} as Record<string, unknown> } }));
vi.mock("../queue-manager", () => ({ queueTransactions: queue }));
vi.mock("../../pdf-parser", () => ({ parsePDFFile: pdf }));
import { processEmailAttachments } from "../email-processor";

const supabase = { from: () => ({ select: () => ({ eq: () => ({ single: async () => ({ data: setup.current, error: null }) }) }) }) } as unknown as SupabaseClient;
const send = (attachments: { filename: string; contentType: string; content: string }[]) =>
  processEmailAttachments({ importSetupId: 4, sourceBatchId: "email-1", supabase, attachments: attachments.map((item) => ({ ...item, content: Buffer.from(item.content) })) });
const csv = "Date,Description,Amount\n01/02/2026,Payroll,900.00\n01/03/2026,Store,-9.00\n01/04/2026,Cafe,-4.00\n01/05/2026,Fuel,-30.00";
const qif = "!Type:Bank\nD01/02/2026\nT-9.00\nPStore\n^\n";

describe("statements that arrive by email", () => {
  beforeEach(() => { setup.current = { account_id: 9, target_account_id: 3, target_credit_card_id: null, is_historical: false, csv_mapping_template_id: null }; queue.mockReset(); queue.mockImplementation(async ({ transactions }) => transactions.length); });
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
  it("files them in the budget the account is in by the time a long statement is read", async () => {
    pdf.mockImplementation(async () => {
      setup.current = { ...setup.current, account_id: 12 };
      return { account: { key: "a", label: null, kind: "bank", last4: null, balance: null, rows: csv.split("\n").map((line) => line.split(",")), issues: [], accepted: [], warnings: [] } };
    });
    expect(await send([{ filename: "statement.pdf", contentType: "application/pdf", content: "%PDF-1.4" }])).toMatchObject({ queued: 4, errors: [] });
    expect(queue.mock.calls[0][0]).toMatchObject({ accountId: 12, transactions: [{ account_id: 3 }, {}, {}, {}] });
  });
});
