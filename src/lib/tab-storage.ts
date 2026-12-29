/** Keeps something for as long as the tab is open. Storage can be off, and then memory covers it until the page reloads. */
export function tabStorage<T>(key: string) {
  let held: T | null | undefined;
  const listeners = new Set<() => void>();
  return {
    get(): T | null {
      if (held === undefined) try { held = JSON.parse(sessionStorage.getItem(key) ?? "null") as T | null; } catch { held = null; }
      return held ?? null;
    },
    set(value: T | null) {
      held = value;
      try { if (value === null) sessionStorage.removeItem(key); else sessionStorage.setItem(key, JSON.stringify(value)); } catch { /* It's still held in memory. */ }
      listeners.forEach((listener) => listener());
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
  };
}
