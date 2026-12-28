/**
 * Rows whose import hash is already linked to a saved charge are duplicates,
 * even when that charge was later merged onto a different day.
 */
export function hashesLinkedToSavedCharges(
  records: Array<{ id: number; hash: string }>,
  linkedImportedIds: ReadonlySet<number>
): string[] {
  const hashes: string[] = [];
  for (const record of records) {
    if (linkedImportedIds.has(record.id)) {
      hashes.push(record.hash);
    }
  }
  return hashes;
}
