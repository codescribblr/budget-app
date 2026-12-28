#!/usr/bin/env node
/**
 * Reads the app's own code and lists every page, every address it sends to, and
 * the words written on its buttons, links and headings. Usage tracking may only
 * save something that's on this list, so a new page or button is covered as soon
 * as it's built, and a name or an amount never is. See docs/USAGE_TRACKING.md.
 *
 * Runs before every build and writes public/app-words.json, which isn't committed.
 */
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import ts from "typescript";

/** Stands for a part of the text that isn't written in the code, like someone's envelope. */
const GAP = "\u0000";
const LONGEST = 50;

// Not seen while signed in, or full of made-up names and example budgets.
const skipped = /(__tests__|\.test\.|^src\/app\/(api|admin|test)\/|^src\/app\/[^(]|^src\/components\/(admin|marketing)\/|^src\/lib\/(external-api|setup\/catalog|setup\/ai|budget-setup|ai\/|recurring-charges\/(sample|merchants)|import\/budget-apps)|preview)/;
const wordProps = /^(aria-?label|title|label|heading|placeholder|text|cta|action|actionLabel|submitLabel|confirmLabel|buttonText)$/i;
const wordCalls = /^(setTitle|setLabel)$/;
/** Text only counts inside something people tap, or a heading or label. Paragraphs would double the list for nothing. */
const wordTags = /^(a|button|summary|legend|label|th|option|h[1-6])$|Button|Link|Tab|Trigger|Item|Option|Title|Heading|Label|Badge|Chip|Toggle|Pill|Tile|Crumb|Action|Close|Cancel/;
/** The envelopes we suggest to new people. Those are names, even when our own code wrote them. */
const suggestions = ["src/lib/setup/catalog.ts", "src/lib/budget-setup.ts"];

const entities = { amp: "&", quot: "\"", apos: "'", nbsp: " ", rsquo: "’", lsquo: "‘", ldquo: "“", rdquo: "”", mdash: "—", ndash: "–", hellip: "…", larr: "←", rarr: "→", lt: "<", gt: ">" };
const decode = (text) => text.replace(/&(\w+);/g, (whole, name) => entities[name] ?? whole).replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)));
const tidy = (text) => text.replace(/\s+/g, " ").replace(/\u0000(?: ?\u0000)+/g, GAP).trim();

/** Money, long numbers and email signs never belong here, not even from our own code. */
const allowed = (text) => {
  const written = text.replaceAll(GAP, "").trim();
  return text.length <= LONGEST && /\p{L}{2}/u.test(written) && !/[$€£¥@<>{}=\\]|\d{4}|\d[.,]\d/.test(written)
    && (!text.includes(GAP) || (written.match(/\p{L}/gu) ?? []).length >= 4);
};

function readWords(source, name, found) {
  const file = ts.createSourceFile(name, source, ts.ScriptTarget.Latest, true, name.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const keep = (text) => { const clean = tidy(text); if (allowed(clean)) found.add(clean); };
  const template = (node) => node.head.text + node.templateSpans.map((span) => GAP + span.literal.text).join("");
  /** Every way a value could be written: a plain string, a template, or either side of a choice. */
  const texts = (node) => {
    if (!node) return [];
    if (ts.isStringLiteralLike(node)) return [node.text];
    if (ts.isTemplateExpression(node)) return [template(node)];
    if (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isJsxExpression(node)) return texts(node.expression);
    if (ts.isConditionalExpression(node)) return [...texts(node.whenTrue), ...texts(node.whenFalse)];
    if (ts.isBinaryExpression(node)) return [...texts(node.left), ...texts(node.right)];
    return [];
  };
  const visit = (node, tappable = false) => {
    if (ts.isJsxElement(node)) tappable ||= wordTags.test(node.openingElement.tagName.getText());
    if (tappable && (ts.isJsxElement(node) || ts.isJsxFragment(node))) {
      let whole = "";
      for (const child of node.children) {
        if (ts.isJsxText(child)) whole += /^\s*$/.test(child.text) && child.text.includes("\n") ? "" : decode(child.text);
        else if (ts.isJsxExpression(child) && child.expression) {
          const written = texts(child.expression);
          whole += written.length === 1 && ts.isStringLiteralLike(child.expression) ? written[0] : GAP;
          written.forEach(keep);
        }
      }
      keep(whole);
    }
    if (ts.isJsxAttribute(node) && wordProps.test(node.name.getText())) texts(node.initializer).forEach(keep);
    if (ts.isPropertyAssignment(node) && wordProps.test(node.name.getText().replace(/['"]/g, ""))) texts(node.initializer).forEach(keep);
    if (ts.isCallExpression(node) && wordCalls.test(node.expression.getText())) node.arguments.forEach((item) => texts(item).forEach(keep));
    // Lists like [["7", "Last 7 days"], …], which is how most menus here are written.
    if (ts.isArrayLiteralExpression(node) && node.elements.length >= 2 && ts.isStringLiteralLike(node.elements[0]) && name.endsWith("x"))
      node.elements.forEach((item) => { if (ts.isStringLiteralLike(item) && /^[A-Z][^/_]*$/.test(item.text)) keep(item.text); });
    ts.forEachChild(node, (child) => visit(child, tappable));
  };
  visit(file);
}

/** A folder like src/app/(dashboard)/new/budget/[id] is the address /new/budget/[id]. */
const address = (file) => `/${file.replace(/^src\/app\//, "").split("/").slice(0, -1).filter((part) => !/^\(.*\)$/.test(part)).join("/")}`;

export function readApp(root) {
  const files = readdirSync(join(root, "src"), { recursive: true, encoding: "utf8" }).map((file) => `src/${file.replaceAll("\\", "/")}`).sort();
  const under = (pattern) => [...new Set(files.filter((file) => pattern.test(file)).map(address))].sort();
  const found = new Set();
  for (const file of files) if (/^src\/(app|components|contexts|hooks|lib)\/.*\.tsx?$/.test(file) && !skipped.test(file)) readWords(readFileSync(join(root, file), "utf8"), file, found);
  for (const file of suggestions) for (const [, name] of readFileSync(join(root, file), "utf8").matchAll(/["'`]([^"'`\n]+)["'`]/g)) found.delete(name);
  const all = [...found].sort();
  return {
    pages: under(/^src\/app\/.*\bpage\.tsx$/),
    sends: under(/^src\/app\/api\/.*\broute\.tsx?$/),
    words: all.filter((text) => !text.includes(GAP)),
    // The written parts on each side of a gap: ["Edit ", ""] is any "Edit" button.
    parts: all.filter((text) => text.includes(GAP)).map((text) => text.split(GAP)),
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const root = fileURLToPath(new URL("..", import.meta.url));
  const app = readApp(root);
  mkdirSync(join(root, "public"), { recursive: true });
  writeFileSync(join(root, "public/app-words.json"), JSON.stringify(app));
  console.log(`Listed ${app.pages.length} pages, ${app.sends.length} addresses and ${app.words.length + app.parts.length} words for usage tracking`);
}
