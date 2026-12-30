'use client';
import { ContentLoading } from "@/components/new-look/page-skeleton";
import { useResourceVersion } from "@/components/new-look/use-resource-version";
import { freshFetch as fetch } from "@/lib/view-freshness";

import { useAccountPermissions } from "@/hooks/use-account-permissions";
import { useInterfacePath } from "@/hooks/use-interface-path";

import { useState, useEffect, useRef, useMemo } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { toast } from 'sonner';
import { Loader2, Trash2, HardDrive, RotateCcw, Download, Upload, FileOutput } from 'lucide-react';
import { handleApiError } from '@/lib/api-error-handler';
import BackupTypeSelector, { ALL_BACKUP_DATA_TYPES, BACKUP_SELECTION_DIALOG_CLASS } from '@/components/settings/BackupTypeSelector';
import {
  type BackupContents,
  type BackupDataType,
  contentsOf,
  filterBackupDataByTypes,
  getBackupRecordCount,
  BACKUP_DATA_TYPE_INFO,
  BACKUP_DATA_TYPES,
  planRestore,
  RESTORED_TOGETHER,
  isFullBackupSelection,
  type RestorePlan,
  typesThatStay,
} from '@/lib/backup-data-types';
import { validateBackupJsonString } from '@/lib/backup-validation';
import { namesOf } from '@/lib/account-moves';
import { backupFacts, type RestoreCheck } from '@/lib/restore-check';
import type { LeftOut } from '@/lib/restore-backup';
import { useRestoreNotes } from './RestoreNotes';

interface Backup {
  id: number;
  created_at: string;
  /** What it was made for, when accounts moved right after it. */
  move?: string;
}

interface BackupPreview {
  contents: BackupContents;
  recordCounts: Partial<Record<BackupDataType, number>>;
  check: RestoreCheck;
}
/** The server has something to ask first, because accounts moved while the window was open. */
const askedAgain = async (response: Response): Promise<RestoreCheck | null> => {
  const body = response.status === 409 ? await response.clone().json().catch(() => null) : null;
  return body?.code === 'check' ? body.check : null;
};

export default function DataBackup() {
  const interfacePath = useInterfacePath();
  const {isEditor, isOwner, isLoading: permissionsLoading} = useAccountPermissions();
  const [backups, setBackups] = useState<Backup[]>([]);
  const [maxBackups, setMaxBackups] = useState(3);
  const [isPremium, setIsPremium] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError,setLoadError] = useState(false);
  const [isCreating, setIsCreating] = useState(false);
  const [isDeletingId, setIsDeletingId] = useState<number | null>(null);
  /** For a backup and for a file. The page opens Home when it's `done`. */
  const [restoring, setRestoring] = useState<'no' | 'busy' | 'done'>('no');
  const isRestoring = restoring !== 'no';
  /** What couldn't go back. Then the page waits until they've read that. */
  const [leftOut, setLeftOut] = useState<LeftOut>({});

  const [showRestoreDialog, setShowRestoreDialog] = useState(false);
  const [restoreBackupId, setRestoreBackupId] = useState<number | null>(null);
  const [restoreConfirmText, setRestoreConfirmText] = useState('');
  const [restoreSelectedTypes, setRestoreSelectedTypes] = useState<BackupDataType[]>([]);
  const [restorePreview, setRestorePreview] = useState<BackupPreview | null>(null);
  /** The backup or file each window is about, so an answer about another one that comes in late is ignored. */
  const asking = useRef<{ restore?: number; download?: number; file?: File }>({});
  const [isLoadingRestorePreview, setIsLoadingRestorePreview] = useState(false);

  const [showImportDialog, setShowImportDialog] = useState(false);
  const [importFile, setImportFile] = useState<File | null>(null);
  const [importConfirmText, setImportConfirmText] = useState('');
  const [importSelectedTypes, setImportSelectedTypes] = useState<BackupDataType[]>([]);
  const [importContents, setImportContents] = useState<BackupContents | null>(null);
  const [isCheckingImport, setIsCheckingImport] = useState(false);
  const [importRecordCounts, setImportRecordCounts] = useState<Partial<Record<BackupDataType, number>>>({});
  const [importCheck, setImportCheck] = useState<RestoreCheck | null>(null);
  const restorePlan = useMemo(() => restorePreview && planRestore(restorePreview.contents, restoreSelectedTypes), [restorePreview, restoreSelectedTypes]);
  const importPlan = useMemo(() => importContents && planRestore(importContents, importSelectedTypes), [importContents, importSelectedTypes]);
  const restoreNotes = useRestoreNotes(restorePreview?.check ?? null, restorePlan);
  const importNotes = useRestoreNotes(importCheck, importPlan);

  const [showExportDialog, setShowExportDialog] = useState(false);
  const [exportSelectedTypes, setExportSelectedTypes] = useState<BackupDataType[]>([...ALL_BACKUP_DATA_TYPES]);
  const [isExporting, setIsExporting] = useState(false);

  const [showDownloadDialog, setShowDownloadDialog] = useState(false);
  const [downloadBackupId, setDownloadBackupId] = useState<number | null>(null);
  const [downloadSelectedTypes, setDownloadSelectedTypes] = useState<BackupDataType[]>([]);
  const [downloadPreview, setDownloadPreview] = useState<BackupPreview | null>(null);
  const [isLoadingDownloadPreview, setIsLoadingDownloadPreview] = useState(false);
  const [isDownloading, setIsDownloading] = useState(false);

  const version=useResourceVersion("settings");
  const loaded=useRef(false), trailing=useRef(false);
  const fetchingRef = useRef(false);

  const fetchBackups = async () => {
    if (fetchingRef.current) {
      trailing.current=true; return;
    }
    fetchingRef.current = true;
    setIsLoading(!loaded.current);setLoadError(false);

    try {
      const response = await fetch('/api/backups');
      if (!response.ok) throw new Error('Failed to fetch backups');
      const data = await response.json();
      const firstLoad=!loaded.current; loaded.current=true;

      if (data && Array.isArray(data.backups)) {
        setBackups(data.backups);
      } else {
        console.error('Invalid backups data:', data);
        setBackups([]);
      }

      if (data.maxBackups !== undefined) {
        setMaxBackups(data.maxBackups);
      }
      if (data.isPremium !== undefined) {
        setIsPremium(data.isPremium);
      }
    } catch (error) {
      setLoadError(true);
      console.error('Error fetching backups:', error);
      toast.error('Failed to load backups');
    } finally {
      setIsLoading(false);
      fetchingRef.current = false;
      if(trailing.current){trailing.current=false;void fetchBackups();}
    }
  };

  useEffect(() => {
    void fetchBackups();
  }, [version]);

  const loadBackupPreview = async (backupId: number): Promise<BackupPreview> => {
    const response = await fetch(`/api/backups/${backupId}/preview`);
    if (!response.ok) {
      const errorMessage = await handleApiError(response, 'Failed to load backup details');
      throw new Error(errorMessage || 'Failed to load backup details');
    }
    return response.json();
  };

  const handleCreateBackup = async () => {
    setIsCreating(true);
    try {
      const response = await fetch('/api/backups', {
        method: 'POST',
      });

      if (!response.ok) {
        const errorMessage = await handleApiError(response, 'Failed to create backup');
        throw new Error(errorMessage || 'Failed to create backup');
      }

      toast.success('Backup created successfully');
      await fetchBackups();
    } catch (error) {
      console.error('Error creating backup:', error);
    } finally {
      setIsCreating(false);
    }
  };

  const handleDeleteBackup = async (id: number) => {
    setIsDeletingId(id);
    try {
      const response = await fetch(`/api/backups/${id}`, {
        method: 'DELETE',
      });

      if (!response.ok) {
        const errorMessage = await handleApiError(response, 'Failed to delete backup');
        throw new Error(errorMessage || 'Failed to delete backup');
      }

      toast.success('Backup deleted successfully');
      await fetchBackups();
    } catch (error) {
      console.error('Error deleting backup:', error);
    } finally {
      setIsDeletingId(null);
    }
  };

  const openRestoreDialog = async (id: number) => {
    asking.current.restore = id;
    setRestoreBackupId(id);
    setRestoreConfirmText('');
    setRestorePreview(null);
    setRestoreSelectedTypes([]);
    setShowRestoreDialog(true);
    setIsLoadingRestorePreview(true);

    try {
      const preview = await loadBackupPreview(id);
      if (asking.current.restore !== id) return;
      setRestorePreview(preview);
      setRestoreSelectedTypes(preview.contents.present);
    } catch (error) {
      if (asking.current.restore !== id) return;
      console.error('Error loading restore preview:', error);
      toast.error('Failed to load backup details');
      setShowRestoreDialog(false);
    } finally {
      if (asking.current.restore === id) setIsLoadingRestorePreview(false);
    }
  };

  const openBudget = () => { window.location.href = interfacePath("/dashboard"); };

  /** Sends a restore. `askAgain` gets what changed since the person answered, and nothing was restored then. */
  const restore = async (send: () => Promise<Response>, askAgain: (check: RestoreCheck) => void) => {
    setRestoring('busy');
    try {
      const response = await send();
      const check = await askedAgain(response);
      if (response.ok) {
        const { left = {} } = await response.json().catch(() => ({}));
        setLeftOut(left);
        setRestoring('done');
        if (!Object.keys(left).length) setTimeout(openBudget, 1500);
        return;
      }
      if (check) {
        askAgain(check);
        toast.info('Accounts moved since you opened this, so nothing was restored. Check it again.');
      } else {
        const { error } = await response.json().catch(() => ({}));
        toast.error(error ?? 'We couldn’t restore this backup. Please try again.', { duration: 12_000 });
      }
    } catch (error) {
      console.error('Error restoring backup:', error);
      toast.error('We lost the connection, so we can’t tell whether this was restored. Look over your budget before you try again.', { duration: 12_000 });
    }
    setRestoring('no');
  };

  const handleRestoreBackup = () => {
    setShowRestoreDialog(false);
    void restore(() => fetch(`/api/backups/${restoreBackupId}/restore`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ selectedTypes: restoreSelectedTypes, answer: restoreNotes.answer }),
    }), (check) => {
      setRestorePreview((preview) => preview && { ...preview, check });
      setShowRestoreDialog(true);
    });
  };

  const openDownloadDialog = async (id: number) => {
    asking.current.download = id;
    setDownloadBackupId(id);
    setDownloadPreview(null);
    setDownloadSelectedTypes([]);
    setShowDownloadDialog(true);
    setIsLoadingDownloadPreview(true);

    try {
      const preview = await loadBackupPreview(id);
      if (asking.current.download !== id) return;
      setDownloadPreview(preview);
      setDownloadSelectedTypes(preview.contents.present);
    } catch (error) {
      if (asking.current.download !== id) return;
      console.error('Error loading download preview:', error);
      toast.error('Failed to load backup details');
      setShowDownloadDialog(false);
    } finally {
      if (asking.current.download === id) setIsLoadingDownloadPreview(false);
    }
  };

  const handleDownloadBackup = async () => {
    if (!downloadBackupId || downloadSelectedTypes.length === 0) return;

    setIsDownloading(true);
    try {
      const response = await fetch(`/api/backups/${downloadBackupId}/export`);
      if (!response.ok) throw new Error('Failed to download backup');

      const backupData = await response.json();
      // With nothing left out, it's the backup itself. That one can put the whole budget back.
      const everything = isFullBackupSelection(downloadSelectedTypes, downloadPreview?.contents.present);
      const filteredBackup = everything ? backupData : filterBackupDataByTypes(backupData, downloadSelectedTypes);

      const blob = new Blob([JSON.stringify(filteredBackup, null, 2)], {
        type: 'application/json',
      });
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `budget-backup-${new Date().toISOString().split('T')[0]}.json`;
      document.body.appendChild(a);
      a.click();
      window.URL.revokeObjectURL(url);
      document.body.removeChild(a);

      toast.success('Backup downloaded successfully');
      setShowDownloadDialog(false);
    } catch (error) {
      console.error('Error downloading backup:', error);
      toast.error('Failed to download backup');
    } finally {
      setIsDownloading(false);
    }
  };

  const openExportDialog = () => {
    setExportSelectedTypes([...ALL_BACKUP_DATA_TYPES]);
    setShowExportDialog(true);
  };

  const handleExportToFile = async () => {
    if (exportSelectedTypes.length === 0) {
      toast.error('Select at least one data type to export');
      return;
    }

    setIsExporting(true);
    try {
      const isFullExport = exportSelectedTypes.length === ALL_BACKUP_DATA_TYPES.length;
      const response = await fetch('/api/backups/export', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(
          isFullExport ? {} : { selectedTypes: exportSelectedTypes }
        ),
      });

      if (!response.ok) {
        const errorMessage = await handleApiError(response, 'Failed to export backup');
        throw new Error(errorMessage || 'Failed to export backup');
      }

      const backupData = await response.json();
      const blob = new Blob([JSON.stringify(backupData, null, 2)], {
        type: 'application/json',
      });
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `budget-export-${new Date().toISOString().split('T')[0]}.json`;
      document.body.appendChild(a);
      a.click();
      window.URL.revokeObjectURL(url);
      document.body.removeChild(a);

      toast.success('Backup exported successfully');
      setShowExportDialog(false);
    } catch (error) {
      console.error('Error exporting backup:', error);
    } finally {
      setIsExporting(false);
    }
  };

  const forgetImportFile = () => {
    asking.current.file = undefined;
    setImportFile(null);
    setImportSelectedTypes([]);
    setImportContents(null);
    setImportRecordCounts({});
    setImportCheck(null);
    setIsCheckingImport(false);
  };

  const openImportDialog = () => {
    forgetImportFile();
    setImportConfirmText('');
    setShowImportDialog(true);
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const input = e.currentTarget, file = input.files?.[0];
    if (!file) return;
    forgetImportFile();
    asking.current.file = file;
    /** Lets them pick the same one again. */
    const refuse = (message: string) => {
      if (asking.current.file !== file) return;
      input.value = '';
      forgetImportFile();
      toast.error(message);
    };

    if (file.type !== 'application/json' && !file.name.endsWith('.json')) return refuse('Please select a JSON file');
    const validation = await file.text().then(validateBackupJsonString, () => null);
    if (!validation) return refuse('Failed to read backup file');
    if (!validation.valid) return refuse(validation.error);
    if (asking.current.file !== file) return;

    const backupData = validation.backup;
    setImportFile(file);
    setIsCheckingImport(true);
    try {
      const response = await fetch('/api/backups/check', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(backupFacts(backupData)),
      });
      if (!response.ok) throw new Error('The file could not be checked');
      const check: RestoreCheck = await response.json();
      if (asking.current.file !== file) return;

      const contents = contentsOf(backupData);
      setImportCheck(check);
      setImportContents(contents);
      setImportRecordCounts(Object.fromEntries(ALL_BACKUP_DATA_TYPES.map((type) => [type, getBackupRecordCount(backupData, type)])));
      setImportSelectedTypes(contents.present);
      setIsCheckingImport(false);
    } catch (error) {
      console.error('Error checking a backup file:', error);
      refuse('Your file is fine, but we couldn’t check it against your budgets. Please pick it again.');
    }
  };

  const handleImportFromFile = () => {
    const formData = new FormData();
    formData.append('file', importFile!);
    formData.append('selectedTypes', JSON.stringify(importSelectedTypes));
    formData.append('answer', JSON.stringify(importNotes.answer));
    setShowImportDialog(false);
    void restore(() => fetch('/api/backups/import', { method: 'POST', body: formData }), (check) => {
      setImportCheck(check);
      setShowImportDialog(true);
    });
  };

  const formatDate = (dateString: string) => {
    const date = new Date(dateString);
    return date.toLocaleString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
    });
  };

  if(loadError && !loaded.current) return <div role="alert" className="space-y-4"><p>We couldn’t load your backups.</p><Button onClick={fetchBackups}>Try again</Button></div>;

  const someLeft = restoring === 'done' && Object.keys(leftOut).length > 0;
  return (
    <>
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <HardDrive className="h-5 w-5" />
            Data Backup
          </CardTitle>
          <CardDescription>
            Create and manage backups of your budget data (maximum {maxBackups}{' '}
            {isPremium ? 'premium' : ''} backups)
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap gap-2">
            {(isOwner || permissionsLoading) && (
              <Button onClick={handleCreateBackup} disabled={isCreating || isLoading || permissionsLoading}>
                {isCreating && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                Create Backup
              </Button>
            )}
            <Button variant="outline" onClick={openExportDialog} disabled={isLoading}>
              <FileOutput className="mr-2 h-4 w-4" />
              Export to File
            </Button>
            <Button variant="outline" onClick={openImportDialog} disabled={isLoading || permissionsLoading || !isEditor}>
              <Upload className="mr-2 h-4 w-4" />
              Import from File
            </Button>
          </div>
          <p className="text-sm text-muted-foreground">
            {isOwner || permissionsLoading
              ? <>{backups.filter(({ move }) => !move).length}/{maxBackups} backups used{backups.some(({ move }) => move) && ', not counting the ones made when accounts moved'}.</>
              : 'Only the owner of this budget can save backups here and restore them.'}{' '}
            Use Export to File to choose which data types to include. Imports let you restore only the types present in your backup file.
          </p>

          {!isOwner && !permissionsLoading ? null : isLoading ? (
            <ContentLoading label="Loading saved records"><div className="flex items-center justify-center py-8">
              <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
            </div></ContentLoading>
          ) : backups.length === 0 ? (
            <div className="text-center py-8 text-muted-foreground">
              <p>No backups yet. Create your first backup to get started.</p>
            </div>
          ) : (
            <div className="space-y-3">
              {backups.map((backup) => (
                <div
                  key={backup.id}
                  className="flex flex-col gap-3 p-4 border rounded-lg sm:flex-row sm:items-center sm:justify-between"
                >
                  <div>
                    <p className="font-medium">{formatDate(backup.created_at)}</p>
                    <p className="text-sm text-muted-foreground">{backup.move ?? `Backup ID: ${backup.id}`}</p>
                  </div>
                  <div className="flex gap-2">
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => openDownloadDialog(backup.id)}
                    >
                      <Download className="h-4 w-4" />
                      Download
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => openRestoreDialog(backup.id)}
                      disabled={isRestoring || !isEditor}
                    >
                      <RotateCcw className="h-4 w-4" />
                      Restore
                    </Button>
                    <Button
                      variant="destructive"
                      size="sm"
                      onClick={() => handleDeleteBackup(backup.id)}
                      aria-label="Delete backup"
                      disabled={isDeletingId === backup.id || !isEditor}
                    >
                      {isDeletingId === backup.id ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <Trash2 className="h-4 w-4" />
                      )}
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      <Dialog open={showExportDialog} onOpenChange={setShowExportDialog}>
        <DialogContent className={BACKUP_SELECTION_DIALOG_CLASS}>
          <DialogHeader>
            <DialogTitle>Export to File</DialogTitle>
            <DialogDescription>
              Choose which data types to include. Related data is selected automatically when
              needed (for example, transactions require accounts and categories).
            </DialogDescription>
          </DialogHeader>
          <BackupTypeSelector
            availableTypes={[...ALL_BACKUP_DATA_TYPES]}
            selectedTypes={exportSelectedTypes}
            onChange={setExportSelectedTypes}
          />
          <DialogFooter>
            <Button variant="outline" onClick={() => setShowExportDialog(false)}>
              Cancel
            </Button>
            <Button onClick={handleExportToFile} disabled={isExporting || exportSelectedTypes.length === 0}>
              {isExporting && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Export
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={showDownloadDialog} onOpenChange={setShowDownloadDialog}>
        <DialogContent className={BACKUP_SELECTION_DIALOG_CLASS}>
          <DialogHeader>
            <DialogTitle>Download Backup</DialogTitle>
            <DialogDescription>
              Choose which data types from this stored backup to include in the download.
            </DialogDescription>
          </DialogHeader>
          {isLoadingDownloadPreview ? (
            <ContentLoading label="Loading saved records"><div className="flex items-center justify-center py-8">
              <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
            </div></ContentLoading>
          ) : downloadPreview ? (
            <BackupTypeSelector
              availableTypes={downloadPreview.contents.present}
              selectedTypes={downloadSelectedTypes}
              onChange={setDownloadSelectedTypes}
              recordCounts={downloadPreview.recordCounts}
            />
          ) : null}
          <DialogFooter>
            <Button variant="outline" onClick={() => setShowDownloadDialog(false)}>
              Cancel
            </Button>
            <Button
              onClick={handleDownloadBackup}
              disabled={isDownloading || downloadSelectedTypes.length === 0 || isLoadingDownloadPreview}
            >
              {isDownloading && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Download
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog open={showRestoreDialog} onOpenChange={setShowRestoreDialog}>
        <AlertDialogContent className={BACKUP_SELECTION_DIALOG_CLASS}>
          <AlertDialogHeader>
            <AlertDialogTitle>Restore Backup?</AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div>
                {restorePreview && restorePlan && <WhatChanges plan={restorePlan} contents={restorePreview.contents} check={restorePreview.check} />}
                <div className="mb-4 text-destructive font-semibold">
                  This action cannot be undone!
                </div>

                {isLoadingRestorePreview ? (
                  <ContentLoading label="Loading saved details"><div className="flex items-center justify-center py-6">
                    <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
                  </div></ContentLoading>
                ) : restorePreview ? (
                  <div className="mb-4">
                    <p className="text-sm font-medium mb-2">Data types to restore:</p>
                    <BackupTypeSelector
                      availableTypes={restorePreview.contents.present}
                      needs={RESTORED_TOGETHER}
                      selectedTypes={restoreSelectedTypes}
                      onChange={setRestoreSelectedTypes}
                      recordCounts={restorePreview.recordCounts}
                    />
                  </div>
                ) : null}
                {restoreNotes.notes}

                <div className="mb-2">
                  To confirm, please type <strong>restore</strong> below:
                </div>
                <Input
                  value={restoreConfirmText}
                  onChange={(e) => setRestoreConfirmText(e.target.value)}
                  placeholder="Type 'restore' to confirm"
                  className="mt-2"
                />
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={isRestoring || !isEditor}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={handleRestoreBackup}
              disabled={
                isRestoring ||
                restoreConfirmText.toLowerCase() !== 'restore' ||
                restoreSelectedTypes.length === 0 ||
                isLoadingRestorePreview ||
                !restoreNotes.ready
              }
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              {isRestoring && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Restore Backup
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={showImportDialog} onOpenChange={setShowImportDialog}>
        <AlertDialogContent className={BACKUP_SELECTION_DIALOG_CLASS}>
          <AlertDialogHeader>
            <AlertDialogTitle>Import Backup from File?</AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div>
                {importContents && importPlan && <WhatChanges plan={importPlan} contents={importContents} check={importCheck} />}
                <div className="mb-4 text-destructive font-semibold">
                  This action cannot be undone!
                </div>
                <div className="mb-4">
                  <Label htmlFor="backup-file">Select Backup File (JSON)</Label>
                  <Input
                    id="backup-file"
                    type="file"
                    accept=".json"
                    onChange={handleFileChange}
                    className="mt-2"
                  />
                  {importFile && (
                    <div className="flex items-center gap-2 text-sm text-muted-foreground mt-2" role="status">
                      {isCheckingImport && <Loader2 className="h-4 w-4 shrink-0 animate-spin" />}
                      {isCheckingImport ? 'Checking' : 'Selected:'} {importFile.name}
                    </div>
                  )}
                </div>

                {importContents && importContents.present.length > 0 && (
                  <div className="mb-4">
                    <p className="text-sm font-medium mb-2">Data types in this file:</p>
                    <BackupTypeSelector
                      availableTypes={importContents.present}
                      needs={RESTORED_TOGETHER}
                      selectedTypes={importSelectedTypes}
                      onChange={setImportSelectedTypes}
                      recordCounts={importRecordCounts}
                    />
                  </div>
                )}
                {importNotes.notes}

                <div className="mb-2">
                  To confirm, please type <strong>restore</strong> below:
                </div>
                <Input
                  value={importConfirmText}
                  onChange={(e) => setImportConfirmText(e.target.value)}
                  placeholder="Type 'restore' to confirm"
                  className="mt-2"
                />
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={isRestoring}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={handleImportFromFile}
              disabled={
                isRestoring ||
                !importFile ||
                importSelectedTypes.length === 0 ||
                importConfirmText.toLowerCase() !== 'restore' ||
                !importNotes.ready
              }
              className="bg-destructive text-white hover:bg-destructive/90"
            >
              {isRestoring && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Import Backup
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={isRestoring}>
        <AlertDialogContent className="max-w-md">
          <AlertDialogHeader>
            <AlertDialogTitle className="flex items-center gap-2">
              {!someLeft && <Loader2 className="h-5 w-5 animate-spin" />}
              {someLeft ? 'Restored, except for a few things' : restoring === 'done' ? 'Restored. Opening your budget…' : 'Restoring your data…'}
            </AlertDialogTitle>
            <AlertDialogDescription asChild>
              {someLeft ? <LeftOutList left={leftOut} />
                : <p>{restoring === 'done' ? 'Everything you picked is in place.' : 'This can take a minute with a lot of transactions. If anything goes wrong, your budget stays as it is.'}</p>}
            </AlertDialogDescription>
          </AlertDialogHeader>
          {someLeft && (
            <AlertDialogFooter>
              <AlertDialogAction onClick={openBudget}>Open your budget</AlertDialogAction>
            </AlertDialogFooter>
          )}
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

/** What a restore couldn't put back, by the names the person just picked from. */
function LeftOutList({ left }: { left: LeftOut }) {
  const types = BACKUP_DATA_TYPES.filter((type) => left[type] && type !== 'plaid_connections');
  return (
    <div className="space-y-3">
      {types.length > 0 && (
        <>
          <p>These couldn’t be restored, because something they need isn’t in this budget:</p>
          <ul className="list-disc space-y-1 pl-5">
            {types.map((type) => <li key={type}>{BACKUP_DATA_TYPE_INFO[type].label}: {left[type]!.toLocaleString('en-US')}</li>)}
          </ul>
          <p>To get them too, restore again and also pick what they need, such as {BACKUP_DATA_TYPE_INFO.categories.label}.</p>
        </>
      )}
      {!!left.plaid_connections && <p>Bank connections only work in the budget they were made in. To use one here, connect the bank again.</p>}
    </div>
  );
}

const labels = (types: BackupDataType[]) => namesOf(types.map((type) => BACKUP_DATA_TYPE_INFO[type].label), 4);

/** What a restore does to what's in the budget now. */
function WhatChanges({ plan, contents, check }: { plan: RestorePlan; contents: BackupContents; check: RestoreCheck | null }) {
  const stays = typesThatStay(plan, contents), emptied = plan.types.filter((type) => !contents.present.includes(type));
  if (plan.mode === 'some' && check?.other) return <p className="mb-4">This adds what you pick from another budget. <strong>Nothing that’s here changes.</strong></p>;
  if (plan.mode === 'some') return (
    <p className="mb-4">
      This puts back what you pick, the way it was in this backup. <strong>Anything you’ve added since stays</strong>, and so does the rest of your budget. If you’ve deleted something, it only comes back if you pick it.
    </p>
  );
  return (
    <p className="mb-4">
      This puts your budget back to how it was in this backup, and <strong>permanently deletes anything you’ve added since</strong>.
      {stays.length > 0 && ` These stay as they are, unless they’re about something that’s deleted: ${labels(stays)}.`}
      {plan.mode === 'most' && emptied.length > 0 && <> The backup has none of these, so <strong>yours will be deleted</strong>: {labels(emptied)}.</>}
    </p>
  );
}
