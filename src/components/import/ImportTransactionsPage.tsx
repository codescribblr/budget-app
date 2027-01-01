'use client';
import { useImportPaths } from './use-import-paths';

import { useCallback, useState, useEffect } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import * as Tabs from '@radix-ui/react-tabs';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import FileUpload, { type UploadResult } from './FileUpload';
import TransactionPreview from './TransactionPreview';
import ImportQueueList from './ImportQueueList';
import type { ParsedTransaction } from '@/lib/import-types';
import { useAccountPermissions } from '@/hooks/use-account-permissions';

type ImportTab = 'upload' | 'queue';

// The queue contains both new batches and those already being reviewed.
// Only the first result can set the default, and a prior choice always wins.
export function tabAfterQueueLoad(current: ImportTab | null, batchCount: number): ImportTab {
  return current ?? (batchCount > 0 ? 'queue' : 'upload');
}

export default function ImportTransactionsPage() {
  const router = useRouter();
  const { transactionsPath } = useImportPaths();
  const { isEditor, isLoading: permissionsLoading } = useAccountPermissions();
  const [parsedTransactions, setParsedTransactions] = useState<ParsedTransaction[]>([]);
  const [fileName, setFileName] = useState<string>('');
  const modern = usePathname().startsWith('/new/');
  const [queueRefreshKey, setQueueRefreshKey] = useState(0);
  const [tab, setTab] = useState<ImportTab | null>(null);
  const [batchCount, setBatchCount] = useState<number | null>(null);

  const queueLoaded = useCallback((count: number) => {
    setBatchCount(count);
    setTab(current => tabAfterQueueLoad(current, count));
  }, []);
  const showUpload = useCallback(() => setTab('upload'), []);

  useEffect(() => {
    const storedTransactions = sessionStorage.getItem('parsedTransactions');
    const storedFileName = sessionStorage.getItem('parsedFileName');

    if (storedTransactions && storedFileName) {
      try {
        const transactions = JSON.parse(storedTransactions);
        setParsedTransactions(transactions);
        setFileName(storedFileName);
        sessionStorage.removeItem('parsedTransactions');
        sessionStorage.removeItem('parsedFileName');
      } catch (err) {
        console.error('Error loading parsed transactions:', err);
      }
    }
  }, []);

  const handleFileUploaded = (transactions: ParsedTransaction[], file: string) => {
    setParsedTransactions(transactions);
    setFileName(file);
  };

  const handleClearImport = () => {
    setParsedTransactions([]);
    setFileName('');
    sessionStorage.removeItem('parsedTransactions');
    sessionStorage.removeItem('parsedFileName');
    sessionStorage.removeItem('csvDateFormat');
    sessionStorage.removeItem('csvTemplateId');
    sessionStorage.removeItem('importIsHistorical');
  };

  const handleImportComplete = () => {
    setParsedTransactions([]);
    setFileName('');
    sessionStorage.removeItem('csvDateFormat');
    sessionStorage.removeItem('csvTemplateId');
    sessionStorage.removeItem('csvData');
    sessionStorage.removeItem('csvFileName');
    sessionStorage.removeItem('csvFingerprint');
    sessionStorage.removeItem('importIsHistorical');
    router.push(transactionsPath);
  };

  const handleBatchQueued = (result: UploadResult) => {
    setQueueRefreshKey(k => k + 1);
    if (result === 'multiple') setTab('queue');
  };

  if (parsedTransactions.length > 0) {
    return (
      <div>
        <div className="nl-import-upload-heading mb-4 flex justify-between items-center">
          <div>
            <h2 className="text-xl font-semibold">Preview: {fileName}</h2>
            <p className="text-sm text-muted-foreground">
              {parsedTransactions.length} transaction{parsedTransactions.length !== 1 ? 's' : ''} found
            </p>
          </div>
          <Button variant="outline" onClick={handleClearImport}>
            Cancel Import
          </Button>
        </div>
        <TransactionPreview
          transactions={parsedTransactions}
          onImportComplete={handleImportComplete}
        />
      </div>
    );
  }

  const active = tab ?? (!permissionsLoading && !isEditor ? 'upload' : 'queue');
  const upload = (
    <Card>
      {!modern && (
        <CardHeader className="pb-3">
          <CardTitle className="text-base">Upload transactions</CardTitle>
        </CardHeader>
      )}
      <CardContent className="pt-0">
        {!isEditor && !permissionsLoading ? (
          <div className="p-3 bg-yellow-50 theme-surface-warning dark:bg-yellow-950 border border-yellow-200 theme-border-warning dark:border-yellow-800 rounded-md">
            <p className="text-sm text-yellow-800 theme-text-warning dark:text-yellow-200">
              You can only view this budget. Only budget owners and editors can import transactions.
            </p>
          </div>
        ) : (
          <FileUpload
            onFileUploaded={handleFileUploaded}
            disabled={!isEditor || permissionsLoading}
            checkingAccess={permissionsLoading}
            active={!modern || active === 'upload'}
            compact
            onBatchQueued={handleBatchQueued}
            onFilesDropped={modern ? showUpload : undefined}
          />
        )}
      </CardContent>
    </Card>
  );

  if (!modern) {
    return (
      <div className="space-y-6">
        {upload}
        <div><ImportQueueList refreshKey={queueRefreshKey} /></div>
      </div>
    );
  }

  return (
    <Tabs.Root value={active} onValueChange={value => setTab(value === 'upload' ? 'upload' : 'queue')}>
      <Tabs.List className="nl-tabs nl-import-tabs" aria-label="Transaction imports">
        <Tabs.Trigger value="upload">Upload</Tabs.Trigger>
        {/* Clicking the provisional queue during loading is an explicit choice too. */}
        <Tabs.Trigger value="queue" onClick={() => setTab('queue')}>
          Queued imports
          {isEditor && batchCount !== null && (
            <span className="nl-tag">
              {batchCount}<span className="sr-only">{batchCount === 1 ? ' batch' : ' batches'}</span>
            </span>
          )}
        </Tabs.Trigger>
      </Tabs.List>
      {/* Preserve file choices and the live queue across tab changes. */}
      <Tabs.Content value="upload" forceMount hidden={active !== 'upload'}>
        {upload}
      </Tabs.Content>
      <Tabs.Content value="queue" forceMount hidden={active !== 'queue'}>
        <ImportQueueList refreshKey={queueRefreshKey} onLoaded={queueLoaded} onUpload={showUpload} />
      </Tabs.Content>
    </Tabs.Root>
  );
}
