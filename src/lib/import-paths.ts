/** Both interfaces share the import pages, so each keeps people on its own addresses. */
export function importPaths(modern: boolean) {
  const base = modern ? "/new" : "";
  return {
    importPath: (suffix = "") => `${base}/imports${suffix}`,
    transactionsPath: `${base}/transactions`,
  };
}
