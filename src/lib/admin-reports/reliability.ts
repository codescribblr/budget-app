import { featureLabel, pageLabel } from "@/lib/usage/names";

type Category = "js" | "network" | "client" | "server" | "other";

interface Summary extends Record<Category, number> {
  writes: number;
  failedWrites: number;
  failedLoads: number;
  affectedPeople: number;
  slowWrites: number;
  timedWrites: number;
  feedback: Record<"problem" | "missing" | "suggestion" | "positive" | "helpful" | "unhelpful", number>;
}

interface Issue {
  page: string;
  target: string | null;
  category: Category;
  kind: string | null;
  status: number | null;
  count: number;
  previousCount: number;
  people: number;
  phone: number;
  lastSeen: string;
  lastRelease: string;
}

interface Breakdown {
  writes: number;
  failedWrites: number;
  issues: number;
  people: number;
  lastSeen: string;
}

export interface ReliabilityReport {
  current: Summary;
  previous: Summary;
  issues: Issue[];
  devices: (Breakdown & { device: "phone" | "desktop" })[];
  releases: (Breakdown & { release: string })[];
  slowActions: { target: string; timed: number; slow: number; people: number; p90Ms: number }[];
}

const percent = new Intl.NumberFormat("en-US", { style: "percent", maximumFractionDigits: 1 });

// The browser doesn't report successful GET requests, so only writes have a denominator.
export function writeFailureRate({ writes, failedWrites }: Pick<Summary, "writes" | "failedWrites">) {
  if (!writes) return "—";
  const rate = failedWrites / writes;
  if (rate > 0 && rate < 0.001) return "<0.1%";
  if (rate < 1 && rate > 0.999) return ">99.9%";
  return percent.format(rate);
}

export const issueNames: Record<Category, string> = {
  js: "JavaScript errors", network: "No response", client: "Request rejected (4xx)",
  server: "Server errors (5xx)", other: "Other failures",
};

export function issueName(issue: Issue) {
  if (issue.category === "js") {
    const names: Record<string, string> = {
      typeerror: "TypeError", rangeerror: "RangeError", referenceerror: "ReferenceError",
      syntaxerror: "SyntaxError", urierror: "URIError", chunkloaderror: "ChunkLoadError",
    };
    return names[issue.kind ?? ""] ?? "JavaScript error";
  }
  return issue.status ? `HTTP ${issue.status}` : issueNames[issue.category];
}

export function actionName(issue: Issue) {
  const page = pageLabel(issue.page);
  return issue.target ? `${featureLabel(issue.target)} on ${page}` : page;
}

function nextStep(issue: Issue) {
  if (issue.category === "js") {
    return issue.kind === "chunkloaderror"
      ? "Check whether older tabs can still load their files after a release."
      : "Try the page on the affected build and check the browser console.";
  }
  if (issue.category === "network") return "Try a dropped connection and check that retrying is safe.";
  if (issue.category === "server") return "Check server logs for this request around the last occurrence.";
  switch (issue.status) {
    case 401: return "Try the action after a session expires and check the sign-in prompt.";
    case 403: return "Check permissions and whether people can start actions they can’t finish.";
    case 404: return "Check for old links or items removed while the page was open.";
    case 409: return "Try editing in two tabs and check how the app handles a newer change.";
    case 429: return "Check for repeated requests and whether the app waits before retrying.";
    default: return "Try the action and check whether the page explains how to recover.";
  }
}

/** The database ranks issues by people affected, then frequency. */
export function followUp(report: ReliabilityReport) {
  const issue = report.issues[0];
  if (issue) {
    return `${actionName(issue)} (${issueName(issue)}) affected ${issue.people.toLocaleString("en-US")} ${issue.people === 1 ? "person" : "people"}. ${nextStep(issue)}`;
  }
  const feedback = report.current.feedback;
  if (feedback.problem || feedback.missing) return "Review the reported problems and missing features. People can get stuck even when requests succeed.";
  const slow = report.slowActions[0];
  if (slow) return `Time “${featureLabel(slow.target)}” and check what people see while they wait.`;
  if (feedback.unhelpful) return "Review the help articles people marked unhelpful and check for missing steps.";
  if (!report.current.writes) return "No writes were recorded. Check tracking coverage before drawing conclusions.";
  return "No failures or slow writes were recorded in this period.";
}
