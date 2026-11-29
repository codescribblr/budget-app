export function plaidAccountLabel(
  institution: string,
  account: { name: string; mask: string | null },
) {
  // Wells Fargo can send replacement characters in place of the Way2Save® mark.
  const name =
    institution === "Wells Fargo"
      ? account.name.replace(/^Way2Save\uFFFD+(?= Savings\b)/, "Way2Save®")
      : account.name;

  return account.mask && !name.endsWith(account.mask)
    ? name + " ••" + account.mask
    : name;
}
