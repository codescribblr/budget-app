import { tabStorage } from "./tab-storage";

/** What somebody picked to move out of a budget. The tab keeps it, so reloading or leaving the page loses nothing. */
export interface MovePicks {
  /** What they ticked or unticked. The rest follows from it. */
  chosen: [key: string, on: boolean][];
  /** What they went on to check. Nothing gets added to it unless they say so there. */
  checked: string[] | null;
}
const kept = tabStorage<Record<number, MovePicks>>("move-picks");
const none: MovePicks = { chosen: [], checked: null };

export const movePicks = {
  subscribe: kept.subscribe,
  get: (from: number | undefined): MovePicks => (from !== undefined && kept.get()?.[from]) || none,
  set: (from: number, picks: MovePicks) => kept.set({ ...kept.get(), [from]: picks }),
  forget: (from: number) => kept.set({ ...kept.get(), [from]: none }),
};
