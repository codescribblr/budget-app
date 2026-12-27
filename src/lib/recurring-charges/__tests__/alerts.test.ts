import { describe, expect, it } from "vitest";
import { noAdvisor, type Advisor, type MerchantAnswer } from "../ai";
import { alertRules, changeAlert, defaultSettings, upcomingAlert, wantsUpcoming } from "../alerts";
import { findRecurringCharges } from "../find";
import { planMove, systemThatAlerts } from "../old-system";
import { checkBudget, type Person, type RecurringStore } from "../run";
import { sampleOldItems, samplePurchases } from "../sample";
import { addDays, addMonths } from "../schedule";
import type { Alert, Purchase } from "../types";
import { alertWords } from "../words";

const today = "2026-12-27";
let id = 0;
/** Latest amount first. */
const charge = (merchant: string, amounts: number[], { latest = "2026-12-20", every = 1 } = {}) => {
  const purchases = amounts.map((amount, i): Purchase => ({
    id: ++id, date: addMonths(latest, -i * every), merchant, merchantKey: merchant.toLowerCase(),
    description: merchant.toUpperCase(), cents: Math.round(amount * 100), envelope: null, paidFrom: "card",
  }));
  return findRecurringCharges({ purchases, today })[0];
};
const change = (...args: Parameters<typeof charge>) => changeAlert(charge(...args), today);

describe("increased", () => {
  it("catches Netflix going up $2, even with only one earlier charge", () => {
    const netflix = charge("Netflix", [17.99, 15.99]);
    const alert = changeAlert(netflix, today)!;
    expect(alert).toMatchObject({ type: "increased", cents: 1799, usualCents: 1599 });
    expect(alertWords(alert, netflix, today)).toEqual({
      title: "Netflix went up $2.00",
      detail: "Now $17.99 a month, up from $15.99. That’s $24.00 more a year.",
    });
  });
  it("catches a few dollars year over year", () => {
    expect(change("Costco annual membership", [70, 65], { every: 12 })).toMatchObject({ type: "increased", usualCents: 6500 });
  });
  it("says nothing about a normal month, a price drop or a one-time discount ending", () => {
    expect(change("Netflix", [15.99, 15.99, 15.99])).toBeNull();
    expect(change("Netflix", [13.99, 15.99, 15.99])).toBeNull();
    expect(change("Netflix", [15.99, 7.99, 15.99, 15.99])).toBeNull();
  });
  it("ignores small moves in a price charged in another currency", () => {
    expect(change("Spotify", [11.75, 11.2, 11.62, 11.15, 11.6, 11.1])).toBeNull();
    expect(change("Spotify", [14.2, 11.2, 11.62, 11.15, 11.6, 11.1])?.type).toBe("increased");
  });
  it("calls a large jump significant", () => {
    expect(change("T-Mobile", [140, 85, 85, 85])?.type).toBe("unusual");
  });
  it("doesn't report old charges from an import", () => {
    expect(change("Netflix", [17.99, 15.99], { latest: addDays(today, -alertRules.newChargeDays - 1) })).toBeNull();
  });
});

describe("significantly increased", () => {
  const lastYear = [118, 101, 90, 105, 127, 135, 118];
  const winter = [120, 104, 92, 108, 131, 138, 121, 97, 94, 99, 112, 121, ...lastYear];
  it("catches a power bill $75 above last December", () => {
    expect(change("Riverbend Electric", [193, ...winter.slice(1)])).toMatchObject({ type: "unusual", lastYear: { cents: 11800 }, lastTime: { cents: 10400 } });
  });
  it("expects a high bill when last year had one too", () => {
    const seasonal = [195, 110, 95, 104, 110, 108, 104, 100, 98, 101, 120, 150, 188, 108, 93, 101, 109, 106, 103];
    expect(change("Riverbend Electric", seasonal)).toBeNull();
  });
  it("stops reporting a rate increase once bills have settled at it", () => {
    const higher = lastYear.slice(0, 6).map((amount) => amount * 1.45);
    expect(change("Riverbend Electric", [...higher, ...winter.slice(6)])).toBeNull();
  });
  it("needs more proof without last year, and says nothing from two bills", () => {
    expect(change("Riverbend Electric", [125, 100, 104, 98])).toBeNull();
    expect(change("Riverbend Electric", [175, 100, 104, 98])?.type).toBe("unusual");
    expect(change("Riverbend Electric", [175, 100])).toBeNull();
  });
  it("allows for bills that jump around", () => {
    expect(change("Riverbend Electric", [210, 90, 170, 60, 180, 80, 160])).toBeNull();
  });
});

describe("upcoming", () => {
  it("gives a yearly charge two weeks and a monthly bill three days", () => {
    const costco = charge("Costco annual membership", [65, 65], { latest: "2026-01-09", every: 12 });
    expect(upcomingAlert(costco, today, 3)).toMatchObject({ date: "2027-01-09" });
    const power = charge("Riverbend Electric", [100, 104, 98, 101], { latest: "2026-12-05" });
    expect(upcomingAlert(power, today, 3)).toBeNull();
    expect(upcomingAlert(power, "2027-01-03", 3)).toMatchObject({ date: "2027-01-05" });
  });
  it("skips small charges that never change, unless asked", () => {
    const spotify = charge("Spotify", [11.99, 11.99, 11.99]);
    expect(wantsUpcoming(spotify, defaultSettings)).toBe(false);
    expect(wantsUpcoming(spotify, { ...defaultSettings, upcomingFor: "all" })).toBe(true);
    expect(wantsUpcoming(spotify, defaultSettings, { upcoming: true })).toBe(true);
    expect(wantsUpcoming(spotify, { ...defaultSettings, upcoming: false }, { upcoming: true })).toBe(true);
    expect(wantsUpcoming(charge("Riverbend Electric", [100, 104, 98, 101]), defaultSettings, { upcoming: false })).toBe(false);
  });
});

describe("a budget's daily check", () => {
  function setup({ firstLook = false, alertedBy = "new" as Person["alertedBy"], isNew = true } = {}) {
    const claimed = new Set<string>();
    const sent: { person: string; alerts: Alert[] }[] = [];
    const saved: MerchantAnswer[] = [];
    const store: RecurringStore = {
      open: async () => (isNew ? { firstLook, questionsLeft: 20, everyoneLeft: 100 } : null),
      purchases: async () => samplePurchases(today),
      choices: async () => new Map(),
      answers: async () => new Map(saved.map((answer) => [answer.key, answer])),
      saveAnswers: async (_, answers) => { saved.push(...answers); },
      saveCharges: async () => {},
      people: async () => [{ id: "sam", alertedBy, settings: defaultSettings, own: new Map([["netflix", { increased: false }]]) }],
      claim: async (_, person, alert) => {
        const key = [person, alert.type, alert.chargeKey, alert.occasion].join();
        return !claimed.has(key) && !!claimed.add(key);
      },
      send: async (_, person, alerts) => { sent.push({ person: person.id, alerts }); },
    };
    return { store, sent, saved };
  }
  const told = (alerts: Alert[]) => alerts.map((alert) => `${alert.type} ${alert.name}`).sort();

  it("sends one message, never twice, and follows each charge's own settings", async () => {
    const { store, sent } = setup();
    await checkBudget(store, noAdvisor, 1, today);
    await checkBudget(store, noAdvisor, 1, today);
    expect(sent).toHaveLength(1);
    expect(told(sent[0].alerts)).toEqual(["unusual Riverbend Electric", "upcoming Costco membership", "upcoming Lakeside Water District"]);
  });
  it.each([
    ["on the first look", { firstLook: true }],
    ["while the old system still alerts this person", { alertedBy: "old" as const }],
    ["when the budget hasn't moved", { isNew: false }],
  ])("sends nothing %s", async (_, options) => {
    const { store, sent } = setup(options);
    await checkBudget(store, noAdvisor, 1, today);
    expect(sent).toEqual([]);
  });
  it("asks the AI once and uses only answers to its own questions", async () => {
    const { store, saved } = setup();
    let calls = 0;
    const advisor: Advisor = {
      ask: async (questions) => {
        calls++;
        return [...questions.map(({ key }) => ({ key, recurring: "unsure" as const })), { key: "netflix", recurring: "no" as const }];
      },
    };
    await checkBudget(store, advisor, 1, today);
    await checkBudget(store, advisor, 1, today);
    expect(calls).toBe(1);
    expect(saved.map((answer) => answer.key)).not.toContain("netflix");
  });
});

describe("moving from the old system", () => {
  it("keeps what the person decided and checks the rest again", () => {
    const plan = planMove(sampleOldItems);
    expect([plan.comesOver.length, plan.staysHidden.length, plan.checkedAgain.length]).toEqual([7, 2, 2]);
  });
  it("never lets both systems alert one person", () => {
    expect(systemThatAlerts([{ system: "new", hasOldAlerts: true }, { system: "old", hasOldAlerts: true }])).toBe("old");
    expect(systemThatAlerts([{ system: "new", hasOldAlerts: true }, { system: "old", hasOldAlerts: false }])).toBe("new");
  });
});
