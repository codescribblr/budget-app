'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { Checkbox } from '@/components/ui/checkbox';
import { useBudgets } from '@/hooks/use-budgets';
import { namesOf } from '@/lib/account-moves';
import type { RestorePlan } from '@/lib/backup-data-types';
import { checkFor, checkKey, needsAnswer, onlyInDeleted, recordNames, type BackupRecord, type RestoreAnswer, type RestoreCheck } from '@/lib/restore-check';

const inNetWorth = ({ type }: { type: string }) => ['accounts', 'credit_cards', 'loans', 'non_cash_assets'].includes(type);
const NO_ANSWER = { picked: undefined as RestoreAnswer['moved'], agreed: '' };

/** What restoring would bring back twice or lose, and the person's answer to it. It isn't `ready` until they agree to losing what's nowhere else. */
export function useRestoreNotes(check: RestoreCheck | null, plan: RestorePlan | null) {
  const { current } = useBudgets();
  const now = useMemo(() => check && plan && checkFor(check, plan), [check, plan]);
  const [given, setGiven] = useState({ ...NO_ANSWER, about: check });
  // An answer is only for the backup it was given for. What they agreed to is kept too, so picking other data asks again.
  const { picked, agreed } = given.about === check ? given : NO_ANSWER;
  const give = (part: Partial<typeof NO_ANSWER>) => setGiven({ picked, agreed, ...part, about: check });
  // What's in a deleted budget would be nowhere to be seen when it's left out.
  const hidden = !!now && onlyInDeleted(now), moved = picked ?? (hidden ? 'bring' : 'leave');
  const key = now ? checkKey(now) : '';
  const mustAgree = !!now && !!(now.other || now.lost.length);
  const answer: RestoreAnswer = { seen: key, moved };
  if (!now || !plan) return { ready: false, answer, notes: null };
  const after = <Afterward {...now} />;
  if (!needsAnswer(now)) return { ready: true, answer, notes: after };

  const here = current?.accountName ?? 'this budget', isOwner = current?.isOwner ?? false, { elsewhere, lost, other } = now;
  const adds = plan.mode === 'some', addsMoney = !adds || plan.types.some((type) => inNetWorth({ type }));
  const where = [...new Set(elsewhere.map(({ budget }) => budget ?? 'another budget'))];
  const one = elsewhere.length === 1, them = one ? 'it' : 'them', counts = elsewhere.some(inNetWorth);
  // Only in the new look, and the page opens there from classic too.
  const manage = <Link href="/new/settings/account" className="font-medium underline underline-offset-2">Manage budgets</Link>;
  const notes = (
    <div className="mb-4 space-y-3 text-sm text-foreground">
      {other && (
        <Note title={`This backup is from ${other.name}`}>
          You’re in {here}. {adds ? `What you pick from ${other.name} is added, and nothing that’s here changes. Where there can only be one, like a setting or a store’s name, yours stays.` : `Restoring replaces what’s here with what was in ${other.name}.`}
          {other.stays && addsMoney && ` ${other.name} is still one of your budgets, so ${adds ? 'it' : 'everything'} would count twice in your net worth.`}
        </Note>
      )}
      {elsewhere.length > 0 && (
        <Note title={`${recordNames(elsewhere)} moved to ${namesOf(where)}`}>
          <fieldset className="space-y-1">
            <legend className="mb-2">{one ? 'It moved' : 'They moved'} after this backup was made. What should happen to {them}?</legend>
            {(hidden ? [
              ['bring', `Bring ${them} back here`, `Recommended. A deleted budget doesn’t show ${them} anymore.`],
              ['leave', `Leave ${them} out`, `${one ? 'It stays' : 'They stay'} in ${namesOf(where)}, where you can’t see ${them}.`],
            ] as const : [
              ['leave', `Leave ${them} out`, `Recommended. ${one ? 'It stays' : 'They stay'} in ${namesOf(where)}${counts ? ', and nothing counts twice' : ''}.`],
              ['bring', `Bring ${them} back here too`, `${one ? 'It' : 'They'} would be in both budgets${counts ? ', and count twice in your net worth' : ''}.`],
            ] as const).map(([value, label, help]) => (
              <label key={value} className="flex min-h-11 cursor-pointer items-start gap-3 py-1">
                <input type="radio" name="restore-moved" className="mt-1 size-4 shrink-0 accent-[var(--primary)]" checked={moved === value} onChange={() => give({ picked: value })} />
                <span><span className="font-medium">{label}</span><span className="block text-muted-foreground">{help}</span></span>
              </label>
            ))}
          </fieldset>
          {!other && !hidden && <p className="mt-2">To have {them} only here again, {isOwner ? <>go to {manage} first and undo the move, or move {them} back when it can’t be undone</> : <>ask the owner to undo the move or move {them} back first</>}. Then restore this backup.</p>}
        </Note>
      )}
      {lost.length > 0 && (
        <Note title={`${recordNames(lost)} would be deleted`}>
          {lost.length === 1 ? 'It moved' : 'They moved'} into {here} after this backup was made, so the backup doesn’t have {lost.length === 1 ? 'it' : 'them'}, and neither does any other budget. To keep {lost.length === 1 ? 'it' : 'them'}, {isOwner ? <>undo the move or move {lost.length === 1 ? 'it' : 'them'} back under {manage} first</> : 'ask the owner to undo the move first'}.
        </Note>
      )}
      {mustAgree && (
        <label className="flex min-h-11 cursor-pointer items-center gap-3 font-medium">
          <Checkbox checked={agreed === key} onCheckedChange={(on) => give({ agreed: on === true ? key : '' })} />
          {other ? adds ? `Add it to ${here} anyway` : `Replace ${here} with ${other.name} anyway` : 'Restore anyway, and delete what isn’t in the backup'}
        </label>
      )}
      {after}
    </div>
  );
  return { ready: !mustAgree || agreed === key, answer, notes };
}

/** What they'll have to do once it's restored. */
function Afterward({ banks, newAddress }: Pick<RestoreCheck, 'banks' | 'newAddress'>) {
  if (!banks && !newAddress) return null;
  return (
    <div className="mb-4 space-y-2 text-sm">
      {banks && <p><strong>Your bank connections start over.</strong> Your bank sends its transactions again, and the ones that aren’t in this backup come in as new, so you’d sort those again.</p>}
      {newAddress && <p><strong>You’ll have a new address for emailed statements.</strong> The one in this backup was deleted, and it can’t come back the same. Copy the new one from Automatic Imports and send your statements there.</p>}
    </div>
  );
}

function Note({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="rounded-md border border-yellow-200 bg-yellow-50 p-3 text-yellow-900 theme-surface-warning theme-border-warning theme-text-warning dark:border-yellow-800 dark:bg-yellow-950 dark:text-yellow-100">
      <p className="mb-1 font-semibold">{title}</p>
      <div>{children}</div>
    </div>
  );
}
