/** Older bank software still writes Windows text, and Excel can save "Unicode Text" as UTF-16. */
export function decodeText(bytes: Uint8Array): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return swapped(bytes);
  const sample = bytes.subarray(0, 400);
  let evenZeros = 0, oddZeros = 0;
  sample.forEach((byte, index) => { if (byte === 0) { if (index % 2) oddZeros++; else evenZeros++; } });
  if (oddZeros > sample.length / 4) return new TextDecoder("utf-16le").decode(bytes);
  if (evenZeros > sample.length / 4) return swapped(bytes);
  try { return new TextDecoder("utf-8", { fatal: true }).decode(bytes); }
  catch { return new TextDecoder("windows-1252").decode(bytes); }
}
function swapped(bytes: Uint8Array) {
  const copy = new Uint8Array(bytes.length - bytes.length % 2);
  for (let index = 0; index < copy.length; index += 2) { copy[index] = bytes[index + 1]; copy[index + 1] = bytes[index]; }
  return new TextDecoder("utf-16le").decode(copy);
}
