import Link from "next/link";
import {
  actionName, followUp, issueName, issueNames, writeFailureRate, type ReliabilityReport,
} from "@/lib/admin-reports/reliability";
import { featureLabel } from "@/lib/usage/names";

const count = new Intl.NumberFormat("en-US").format;
const seen = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", year: "numeric", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
const lastSeen = (iso: string) => <time dateTime={iso}>{seen.format(new Date(iso))}</time>;
const release = (value: string) => value === "unknown" ? "Unknown" : <code style={{ overflowWrap: "anywhere" }}>{value}</code>;

function Comparison({ title, rows }: { title: string; rows: [string, number, number][] }) {
  return (
    <div className="ar-scroll">
      <table className="ar-table" aria-label={title}>
        <thead><tr><th>{title}</th><th>Selected</th><th>Previous</th></tr></thead>
        <tbody>{rows.map(([name, current, previous]) => (
          <tr key={name}><th scope="row">{name}</th><td>{count(current)}</td><td>{count(previous)}</td></tr>
        ))}</tbody>
      </table>
    </div>
  );
}

function Breakdown({ rows }: { rows: ReliabilityReport["devices"] | ReliabilityReport["releases"] }) {
  if (!rows.length) return <p>No requests or errors recorded.</p>;
  const devices = "device" in rows[0];
  return (
    <div className="ar-scroll">
      <table className="ar-table" aria-label={devices ? "Reliability by screen size" : "Reliability by release"}>
        <thead><tr><th>{devices ? "Screen" : "Release"}</th><th>Failed writes</th><th>All issues</th><th>People affected</th></tr></thead>
        <tbody>{rows.map(row => {
          const device = "device" in row;
          return (
            <tr key={device ? row.device : row.release}>
              <th scope="row">
                {device ? (row.device === "phone" ? "Phone" : "Desktop") : release(row.release)}
                {!device && <div className="nl-muted">Last seen {lastSeen(row.lastSeen)} UTC</div>}
              </th>
              <td>{writeFailureRate(row)}<div className="nl-muted">{count(row.failedWrites)} of {count(row.writes)}</div></td>
              <td>{count(row.issues)}</td><td>{count(row.people)}</td>
            </tr>
          );
        })}</tbody>
      </table>
    </div>
  );
}

export function Reliability({ report }: { report: ReliabilityReport }) {
  const { current, previous, issues, devices, releases, slowActions } = report;
  const types = Object.keys(issueNames) as (keyof typeof issueNames)[];
  const feedback = {
    problem: "Problems", missing: "Missing features", suggestion: "Suggestions",
    positive: "Positive feedback", helpful: "Helpful votes", unhelpful: "Unhelpful votes",
  };
  const feedbackTypes = Object.keys(feedback) as (keyof typeof feedback)[];
  return (
    <>
      <div className="ar-cards">
        <article className="ar-stat">
          <span>Failed writes</span><strong>{writeFailureRate(current)}</strong>
          <p>{count(current.failedWrites)} of {count(current.writes)} attempts. Previously {count(previous.failedWrites)} of {count(previous.writes)} ({writeFailureRate(previous)}).</p>
        </article>
        <article className="ar-stat">
          <span>People affected</span><strong>{count(current.affectedPeople)}</strong>
          <p>Any recorded failure. Previously {count(previous.affectedPeople)}.</p>
        </article>
        <article className="ar-stat">
          <span>Failed loads</span><strong>{count(current.failedLoads)}</strong>
          <p>Successful loads aren’t tracked. Previously {count(previous.failedLoads)} failures.</p>
        </article>
        <article className="ar-stat">
          <span>Writes taking 2s or more</span><strong>{count(current.slowWrites)}</strong>
          <p>Of {count(current.timedWrites)} timed successes. Previously {count(previous.slowWrites)} of {count(previous.timedWrites)}.</p>
        </article>
      </div>

      <section className="nl-panel ar-panel">
        <h2>Where to start</h2>
        <p>{followUp(report)}</p>
        {issues.length > 0 && (
          <>
            <div className="ar-scroll">
              <table className="ar-table" aria-label="Most widespread issues">
                <thead><tr><th>Issue</th><th>People</th><th>Failures</th><th>Previous</th><th>On phones</th><th>Last seen (UTC)</th></tr></thead>
                <tbody>{issues.map(issue => (
                  <tr key={[issue.page, issue.target, issue.category, issue.status, issue.kind].join("|")}>
                    <th scope="row">{actionName(issue)}<div className="nl-muted">{issueName(issue)}</div></th>
                    <td>{count(issue.people)}</td><td>{count(issue.count)}</td><td>{count(issue.previousCount)}</td>
                    <td>{count(issue.phone)}</td>
                    <td>{lastSeen(issue.lastSeen)}<div className="nl-muted">{release(issue.lastRelease)}</div></td>
                  </tr>
                ))}</tbody>
              </table>
            </div>
            <p>Up to 12 issues ranked by people affected. The last release shown is where the issue was most recently seen.</p>
          </>
        )}
      </section>

      <div className="ar-grid">
        <section className="nl-panel ar-panel">
          <h2>What went wrong?</h2>
          <Comparison title="Failure type" rows={types.map(key => [issueNames[key], current[key], previous[key]])} />
          <p>Writes include all observed POST, PUT, PATCH and DELETE requests, including background work. Some rejections are expected, such as an expired login.</p>
          <p>Browser errors count once per error type and page in each tab. Blocked or lost reports can leave gaps.</p>
        </section>
        <section className="nl-panel ar-panel">
          <h2>What did people report?</h2>
          <Comparison title="Feedback" rows={feedbackTypes.map(key => [feedback[key], current.feedback[key], previous.feedback[key]])} />
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: 12 }}>
            <Link href="/admin/interface-feedback" className="nl-secondary">New look feedback</Link>
            <Link href="/admin/help-feedback" className="nl-secondary">Help feedback</Link>
          </div>
        </section>
      </div>

      <div className="ar-grid">
        <section className="nl-panel ar-panel">
          <h2>By screen size</h2>
          <Breakdown rows={devices} />
          <p>Phone means a window up to 700 pixels wide. All issues include failed writes, failed loads and browser errors.</p>
        </section>
        <section className="nl-panel ar-panel">
          <h2>Recent releases</h2>
          <Breakdown rows={releases} />
          <p>Up to six builds seen most recently in these requests and errors. People can appear in more than one row.</p>
        </section>
      </div>

      <section className="nl-panel ar-panel">
        <h2>Which actions kept people waiting?</h2>
        {slowActions.length ? (
          <>
            <p>Up to eight actions with successful writes taking at least two seconds. The time shown covers 90% of timed successes for each action.</p>
            <div className="ar-scroll">
              <table className="ar-table" aria-label="Slow actions">
                <thead><tr><th>Action</th><th>People waiting</th><th>Slow writes</th><th>90% finished within</th></tr></thead>
                <tbody>{slowActions.map(row => (
                  <tr key={row.target}>
                    <th scope="row">{featureLabel(row.target)}</th>
                    <td>{count(row.people)}</td><td>{count(row.slow)} of {count(row.timed)}</td>
                    <td>{count(row.p90Ms)} ms</td>
                  </tr>
                ))}</tbody>
              </table>
            </div>
          </>
        ) : <p>{current.timedWrites ? "All timed writes finished in under two seconds." : "No successful writes were timed."}</p>}
      </section>
    </>
  );
}
