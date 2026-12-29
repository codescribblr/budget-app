const pending = new Set<symbol>();
export function registerUnsavedChanges() {
  const id = Symbol('unsaved'); pending.add(id);
  return () => { pending.delete(id); };
}
export function hasUnsavedChanges() { return pending.size > 0; }
/** The person said to let them go, so leaving the page doesn't ask again. */
export function discardUnsavedChanges() { pending.clear(); }
