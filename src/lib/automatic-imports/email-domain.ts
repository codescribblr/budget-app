// Only the primary domain is advertised for new forwarding rules. During a
// domain change, signed Resend events may still be sent to an existing alias.
function normalize(domain: string) {
  const value = domain.trim().toLowerCase();
  return value.length <= 253 && value.includes('.') &&
    value.split('.').every(label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))
    ? value : null;
}

export function receivingDomain() {
  return normalize(process.env.RESEND_RECEIVING_DOMAIN || '');
}

export function acceptedReceivingDomains() {
  const primary = receivingDomain();
  if (!primary) return null;
  const domains = new Set([primary]);
  for (const value of (process.env.RESEND_RECEIVING_DOMAIN_ALIASES || '').split(',')) {
    const alias = normalize(value);
    if (alias) domains.add(alias);
  }
  return domains;
}
