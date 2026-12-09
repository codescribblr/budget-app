import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, expect, it, vi } from 'vitest';
import { useVersionCheck } from '@/hooks/use-version-check';
import { registerUnsavedChanges } from '../unsaved-changes';

afterEach(() => vi.unstubAllGlobals());

it('reloads a clean page without a prompt and protects active drafts until cleared', () => {
  const reload = vi.fn();
  const confirm = vi.fn();
  vi.stubGlobal('window', { location: { reload }, confirm });
  let refresh!: () => boolean;
  function UpdateBanner() {
    refresh = useVersionCheck().refreshPage;
    return null;
  }
  renderToStaticMarkup(createElement(UpdateBanner));
  expect(refresh()).toBe(true);
  const clearDraft = registerUnsavedChanges();
  try {
    expect(refresh()).toBe(false);
    expect(reload).toHaveBeenCalledTimes(1);
  } finally {
    clearDraft();
  }
  expect(refresh()).toBe(true);
  expect(reload).toHaveBeenCalledTimes(2);
  expect(confirm).not.toHaveBeenCalled();
});
