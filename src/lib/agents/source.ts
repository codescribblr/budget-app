/** Where an agent's requests come from, in words. An app that signs in from a person's own computer has no web address. */
export function agentSource(host: string | null): string {
  if (!host) return "API key";
  return host === "localhost" || host === "127.0.0.1" ? "On your computer" : host;
}
