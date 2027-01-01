import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import ImportTransactionsPage, { tabAfterQueueLoad } from './ImportTransactionsPage';

const context = vi.hoisted(() => ({ path: '/new/imports', editor: true }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({}),
  usePathname: () => context.path,
}));
vi.mock('@/hooks/use-account-permissions', () => ({
  useAccountPermissions: () => ({ isEditor: context.editor, isLoading: false }),
}));
vi.mock('./TransactionPreview', () => ({ default: () => null }));
vi.mock('./FileUpload', () => ({ default: () => <div>File chooser</div> }));

describe('Import transactions', () => {
  beforeEach(() => {
    context.editor = true;
    context.path = '/new/imports';
  });

  it('opens the queue for any waiting batch and Upload for an empty result', () => {
    expect(tabAfterQueueLoad(null, 1)).toBe('queue');
    expect(tabAfterQueueLoad(null, 4)).toBe('queue');
    expect(tabAfterQueueLoad(null, 0)).toBe('upload');
  });

  it('keeps the chosen tab when a delayed load or refresh finishes', () => {
    expect(tabAfterQueueLoad('upload', 3)).toBe('upload');
    expect(tabAfterQueueLoad('queue', 0)).toBe('queue');
  });

  it('keeps the uploader mounted out of the way while checking the queue', () => {
    const html = renderToStaticMarkup(<ImportTransactionsPage />);
    expect(html.match(/role="tab"/g)).toHaveLength(2);
    expect(html.match(/role="tabpanel"/g)).toHaveLength(2);
    const [upload, queue] = html.split('role="tabpanel"').slice(1);
    expect(upload).toMatch(/^[^>]*hidden=""/);
    expect(upload).toContain('File chooser');
    expect(queue).not.toMatch(/^[^>]*hidden=""/);
    expect(queue).toContain('Loading queued imports');
    expect(html).not.toContain('No queued imports');
  });

  it('shows the access notice instead of waiting on an unavailable queue', () => {
    context.editor = false;
    const html = renderToStaticMarkup(<ImportTransactionsPage />);
    expect(html).toContain('You can only view this budget');
    expect(html).not.toContain('Loading queued imports');
    expect(html).not.toContain('File chooser');
  });

  it('keeps both sections together in Classic', () => {
    context.path = '/imports';
    const html = renderToStaticMarkup(<ImportTransactionsPage />);
    expect(html).toContain('File chooser');
    expect(html).toContain('Queued imports');
    expect(html).not.toContain('role="tab"');
  });
});
