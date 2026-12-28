import { describe, expect, it } from "vitest";
import { buildNotificationMessageHtml } from "@/lib/notifications/email-message-formatter";
import { noAdvisor, type Advisor, type MerchantAnswer } from "../ai";
import { alertRules, changeAlert, defaultSettings, upcomingAlert, wants, weekToSend } from "../alerts";
import { findRecurringCharges } from "../find";
import { messageFor, toNotification } from "../message";
import { planMove, systemThatAlerts } from "../old-system";
import { checkBudget, type Person, type RecurringStore } from "../run";
import { sampleOldItems, samplePurchases } from "../sample";
import { addDays, addMonths } from "../schedule";
import type { Purchase } from "../types";
import { changeWords } from "../words";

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
    expect(changeWords(alert, netflix)).toEqual({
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

describe("the weekly roundup", () => {
  // 2026-12-27 is a Sunday.
  it("goes out once a week, a day or two late if the job missed it", () => {
    expect(weekToSend("2026-12-27", 0, "2026-12-20")).toBe("2026-12-27");
    expect(weekToSend("2026-12-28", 0, "2026-12-20")).toBe("2026-12-27");
    expect(weekToSend("2026-12-28", 0, "2026-12-27")).toBeNull();
    expect(weekToSend("2026-12-30", 0, "2026-12-20")).toBeNull();
    expect(weekToSend("2027-01-01", 5, null)).toBe("2027-01-01");
  });
  it("has each monthly charge in exactly one week", () => {
    const power = charge("Riverbend Electric", [100, 104, 98, 101], { latest: "2026-12-05" });
    const weeks = ["2026-12-27", "2027-01-03", "2027-01-10"];
    expect(weeks.filter((week) => upcomingAlert(power, week, week))).toEqual(["2027-01-03"]);
    // Nobody needs to hear on Wednesday about something from Tuesday.
    expect(upcomingAlert(power, "2027-01-06", "2027-01-03")).toBeNull();
  });
  it.each([0, 1, 2, 3, 4, 5, 6])("mentions a yearly charge once two weeks ahead and once when it's due (day %i)", (shift) => {
    const costco = charge("Costco annual membership", [65, 65], { latest: "2026-01-20", every: 12 });
    const told = [0, 1, 2, 3, 4, 5].map((n) => addDays(today, shift + n * 7))
      .map((week) => upcomingAlert(costco, week, week)).filter((alert) => alert);
    expect(told.map((alert) => !!alert!.early)).toEqual([true, false]);
  });
  it("can be off except for one charge, or on except for one", () => {
    expect(wants("upcoming", { ...defaultSettings, upcoming: false }, { upcoming: true })).toBe(true);
    expect(wants("upcoming", defaultSettings, { upcoming: false })).toBe(false);
  });

  const charges = findRecurringCharges({ purchases: samplePurchases(today), today });
  const someone = { settings: defaultSettings, own: new Map(), lastRoundup: null };
  const key = (name: string) => charges.find((item) => item.name === name)!.key;
  it("puts the week, a yearly renewal and price changes in one message", () => {
    const { title, message, actionUrl, metadata } = toNotification(messageFor(charges, someone, today)!, charges, 7, "https://example.test");
    expect(title).toBe("3 due this week, about $1,559, and 2 price changes");
    expect(metadata.intro).toBe("Here’s what we expect from Sun, Dec 27 to Sat, Jan 2.");
    expect(metadata.week).toEqual([
      { name: "Lakeside Water District", when: "Wed, Dec 30", amount: "About $64" },
      { name: "Maple Court Apartments", when: "Fri, Jan 1", amount: "$1,480.00" },
      { name: "Planet Fitness", when: "Sat, Jan 2", amount: "$15.00" },
    ]);
    expect(metadata.early).toEqual([{ name: "Costco membership", when: "Wed, Jan 13", amount: "$65.00" }]);
    expect(metadata.changes.map((change) => change.title).sort()).toEqual(["Netflix went up $2.00", "Riverbend Electric was higher than usual"]);
    expect(metadata.chooseUrl).toBe("https://example.test/new/subscriptions/alerts/7");
    expect(actionUrl).toBe("https://example.test/new/subscriptions");
    expect(message.split("\n")).toHaveLength(6);
  });
  it("leaves out what a person switched off", () => {
    const own = new Map([[key("Planet Fitness"), { upcoming: false }], [key("Netflix"), { increased: false }]]);
    const names = messageFor(charges, { ...someone, own }, today)!.alerts.map((alert) => alert.name);
    expect(names).not.toContain("Planet Fitness");
    expect(names).not.toContain("Netflix");
    expect(names).toContain("Lakeside Water District");
  });
  it("says a price change plainly when that's all there is", () => {
    const own = new Map([[key("Riverbend Electric"), { unusual: false }]]);
    const found = messageFor(charges, { ...someone, own, lastRoundup: today }, today)!;
    expect(found.weekOf).toBeNull();
    expect(toNotification(found, charges, 7, "")).toMatchObject({
      notificationTypeId: "recurring_charge_increased",
      title: "Netflix went up $2.00",
      message: "Now $17.99 a month, up from $15.99. That’s $24.00 more a year.",
    });
  });
  it("sends nothing in a week with nothing due", () => {
    expect(messageFor([charge("Netflix", [15.99, 15.99, 15.99])], someone, today)).toBeNull();
  });
  it("makes an email with a way to turn things off, and never trusts a name as HTML", () => {
    const html = (details: object) => buildNotificationMessageHtml("recurring_charge_upcoming", "", {
      intro: "", week: [], early: [], changes: [], chooseUrl: "https://example.test/new/subscriptions/alerts/7", ...details,
    });
    const one = html({ week: [{ name: "<b>Bills & Co</b>", when: "Wed, Dec 30", amount: "$5.00" }] });
    expect(one).toContain("&lt;b&gt;Bills &amp; Co&lt;/b&gt;");
    expect(one).toContain('href="https://example.test/new/subscriptions/alerts/7"');
    expect(one).toContain("Turn it off here");
    expect(html({ week: Array(2).fill({ name: "A", when: "B", amount: "C" }) })).toContain("Choose which ones you get");
  });
});

describe("a budget's daily check", () => {
  function setup({ firstLook = false, alertedBy = "new" as Person["alertedBy"], isNew = true } = {}) {
    const told = new Set<string>();
    const days = new Set<string>();
    const sent: { person: string; title: string }[] = [];
    const saved: MerchantAnswer[] = [];
    let lastRoundup: string | null = null;
    const store: RecurringStore = {
      siteUrl: "https://example.test",
      open: async () => (isNew ? { firstLook, questionsLeft: 20, everyoneLeft: 100 } : null),
      purchases: async () => samplePurchases(today),
      choices: async () => new Map(),
      answers: async () => new Map(saved.map((answer) => [answer.key, answer])),
      saveAnswers: async (_, answers) => { saved.push(...answers); },
      saveCharges: async () => {},
      people: async () => [{ id: "sam", alertedBy, settings: defaultSettings, own: new Map([["netflix", { increased: false }]]), lastRoundup }],
      claim: async (_, person, message) => {
        const alerts = message.alerts.filter((alert) => {
          const key = [person, alert.type, alert.chargeKey, alert.occasion].join();
          return !told.has(key) && !!told.add(key);
        });
        if (!alerts.length || days.has(message.day)) return null;
        days.add(message.day);
        lastRoundup = message.weekOf ?? lastRoundup;
        return { ...message, alerts, id: days.size };
      },
      send: async (_, person, { title }) => { sent.push({ person: person.id, title }); },
    };
    return { store, sent, saved };
  }

  it("sends one message, never twice, and follows each charge's own settings", async () => {
    const { store, sent } = setup();
    for (const day of [today, today, addDays(today, 1)]) await checkBudget(store, noAdvisor, 1, day);
    expect(sent).toEqual([{ person: "sam", title: "3 due this week, about $1,559, and 1 price change" }]);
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
