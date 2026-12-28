import { describe, expect, it } from "vitest";
import { byWeek, everyDay, featureLabel, pageLabel, setupStep, startedAndFinished, unusedFeatures } from "../report";

describe("the admin page's numbers", () => {
  it("fills in quiet days and adds up weeks", () => {
    const days = everyDay({ firstDay: "2026-02-26", days: [{ day: "2026-03-01", phone: 2, desktop: 1 }] }, 10);
    expect(days.map((day) => day.day)).toEqual(["2026-02-26", "2026-02-27", "2026-02-28", "2026-03-01", "2026-03-02", "2026-03-03", "2026-03-04", "2026-03-05", "2026-03-06", "2026-03-07"]);
    expect(days[3]).toEqual({ day: "2026-03-01", phone: 2, desktop: 1 });
    expect(byWeek(days)).toEqual([{ day: "2026-02-26", phone: 2, desktop: 1 }, { day: "2026-03-05", phone: 0, desktop: 0 }]);
    expect(days[0]).toEqual({ day: "2026-02-26", phone: 0, desktop: 0 });
  });

  it("says how many finished and where the rest stopped", () => {
    const rows = startedAndFinished({
      flows: { fund: [4, 3], import: [2, 2], review: [0, 0] },
      setups: [{ status: "complete", step: null, times: 3 }, { status: "draft", step: "bills", times: 2 }, { status: "draft", step: "someday", times: 1 }, { status: "skipped", step: null, times: 9 }],
      checkins: [{ cadence: "weekly", done: true, lastStep: null, times: 5 }, { cadence: "weekly", done: false, lastStep: "reports", times: 2 }],
    });
    expect(rows.map((row) => [row.name, row.finished, row.started])).toEqual([
      ["Set up a budget", 3, 6], ["Import a file", 2, 2], ["Review purchases", 0, 0], ["Put money in envelopes", 3, 4],
      ["Daily check-in", 0, 0], ["Weekly check-in", 5, 7], ["Monthly check-in", 0, 0],
    ]);
    expect(rows[0].stopped).toEqual([{ at: "Bills", times: 2 }, { at: "Another step", times: 1 }]);
    expect(rows[5].stopped).toEqual([{ at: "Spending", times: 2 }]);
  });

  it("lists what nobody used, and shows plain names", () => {
    const unused = unusedFeatures({ features: [{ feature: "move_money", uses: 1, people: 1, cameBack: 0 }, { feature: "assistant", uses: 1, people: 1, cameBack: 0 }] });
    expect(unused).not.toContain("Move money between envelopes");
    expect(unused).not.toContain("Ask the assistant");
    expect(unused).toContain("Have AI pick envelopes");
    expect([pageLabel("home"), pageLabel("retired_page"), featureLabel("ai_envelope_picks"), setupStep(null)]).toEqual(["Home", "retired_page", "Have AI pick envelopes", "Another step"]);
  });
});
