/** A small reader for well-formed XML, enough for spreadsheets. It never loads anything or expands custom entities. */
export interface XmlNode { name: string; attributes: Record<string, string>; children: XmlNode[]; text: string }

const named: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
export const unescapeXml = (text: string) => text.replace(/&(?:#(\d{1,7})|#x([\da-f]{1,6})|(\w+));/gi, (whole, decimal, hex, name) => {
  if (name) return named[name.toLowerCase()] ?? whole;
  const code = decimal ? parseInt(decimal, 10) : parseInt(hex, 16);
  return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "";
});

export function parseXml(text: string): XmlNode {
  const root: XmlNode = { name: "", attributes: {}, children: [], text: "" }, stack = [root];
  const pattern = /<!--[\s\S]*?-->|<!\[CDATA\[([\s\S]*?)\]\]>|<[?!][^>]*>|<\/([^\s>]+)\s*>|<([^\s/>]+)((?:\s+[^\s=>/]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)/g;
  for (const [, cdata, close, open, attributes, empty, plain] of text.matchAll(pattern)) {
    const top = stack[stack.length - 1];
    if (cdata !== undefined) top.text += cdata;
    else if (plain !== undefined) top.text += unescapeXml(plain);
    else if (close) { if (stack.length > 1) stack.pop(); }
    else if (open) {
      const node: XmlNode = { name: open.replace(/^.*:/, ""), attributes: {}, children: [], text: "" };
      for (const [, key, double, single] of (attributes ?? "").matchAll(/([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) node.attributes[key.replace(/^.*:/, "")] = unescapeXml(double ?? single);
      top.children.push(node);
      if (!empty) stack.push(node);
    }
  }
  return root;
}
export function* findAll(node: XmlNode, name: string): Generator<XmlNode> {
  for (const child of node.children) { if (child.name === name) yield child; yield* findAll(child, name); }
}
export const child = (node: XmlNode | undefined, name: string) => node?.children.find((entry) => entry.name === name);
/** All the text inside, in order, such as a cell whose words are styled in pieces. */
export const innerText = (node: XmlNode): string => node.text + node.children.map(innerText).join("");
