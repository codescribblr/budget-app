'use client';
import { PageSkeleton } from "@/components/new-look/page-skeleton";
import { TransactionFlowAmount } from "@/components/new-look/transaction-flow-amount";
import { freshFetch as fetch } from "@/lib/view-freshness";
import { useImportPaths } from './use-import-paths';

import { useState, useEffect, useMemo, useRef } from 'react';
import { useRouter, useSearchParams, usePathname } from 'next/navigation';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Badge } from '@/components/ui/badge';
import { OptionToggle } from '@/components/ui/option-toggle';
import { Label } from '@/components/ui/label';
import { Input } from '@/components/ui/input';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import type { CSVAnalysisResult, ColumnAnalysis } from '@/lib/column-analyzer';
import type { ColumnMapping } from '@/lib/mapping-templates';
import { CheckCircle2, AlertCircle, XCircle, ArrowLeft, Info } from 'lucide-react';
import { saveTemplate } from '@/lib/mapping-templates';
import { resolveStatusColumnIndex } from '@/lib/csv-parser-helpers';
import { detectMapping } from '@/lib/import/detect-mapping';
import { clearHandoff, takeHandoff } from '@/lib/import/handoff';
import { noteFeature } from '@/lib/usage/client';
import type { RowFixes } from '@/lib/import/issues';
import { applyFixes, readRows, type RowReading } from '@/lib/import/read-rows';
import RowIssues, { importCount } from './RowIssues';
import { useAccountPermissions } from '@/hooks/use-account-permissions';
import { toast } from 'sonner';
import { formatCurrency } from '@/lib/utils';

type FieldType = 'date' | 'amount' | 'description' | 'debit' | 'credit' | 'status' | 'ignore';

export default function MapColumnsPage() {
  const router = useRouter();
  const { importPath } = useImportPaths();
  const searchParams = useSearchParams();
  const isRemap = searchParams.get('remap') === 'true';
  const batchIdFromUrl = searchParams.get('batchId'); // Get batchId from URL for remap
  const { isEditor, isLoading: permissionsLoading } = useAccountPermissions();
  const [mappings, setMappings] = useState<Record<number, FieldType>>({});
  const [shouldSaveTemplate, setShouldSaveTemplate] = useState(false);
  const [templateName, setTemplateName] = useState('');
  const [isProcessing, setIsProcessing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [analysis, setAnalysis] = useState<CSVAnalysisResult | null>(null);
  const [sampleData, setSampleData] = useState<string[][]>([]);
  const [tableRows, setTableRows] = useState<string[][]>([]);
  const [fixes, setFixes] = useState<RowFixes>({});
  const [isHistorical, setIsHistorical] = useState(false);
  const [fileName, setFileName] = useState<string>('');
  const [transactionTypeColumn, setTransactionTypeColumn] = useState<number | null>(null);
  const [statusColumn, setStatusColumn] = useState<number | null>(null);
  const [amountSignConvention, setAmountSignConvention] = useState<'positive_is_expense' | 'positive_is_income' | 'separate_column' | 'separate_debit_credit'>('positive_is_expense');
  const modern=usePathname().startsWith('/new');
  const [remapGuard,setRemapGuard]=useState<Record<string,unknown>|null>(null);
  const remapOperation=useRef<string|null>(null);
  const getRemapGuard=()=>{
    if(!modern)return {};
    if(!remapGuard)throw new Error('Reload this mapping before saving safely.');
    remapOperation.current??=crypto.randomUUID();
    return {...remapGuard,operationId:remapOperation.current};
  };
  const [remapBatchId, setRemapBatchId] = useState<string | null>(null);
  const [currentTemplateId, setCurrentTemplateId] = useState<number | null>(null);
  const [currentTemplateName, setCurrentTemplateName] = useState<string | null>(null);
  const [templateSaveMode, setTemplateSaveMode] = useState<'none' | 'overwrite' | 'new'>('none');
  const [deleteOldTemplate, setDeleteOldTemplate] = useState(false);
  const [targetAccountId, setTargetAccountId] = useState<number | null>(null);
  const [targetCreditCardId, setTargetCreditCardId] = useState<number | null>(null);

  useEffect(() => {
    // Check permissions - redirect if read-only user
    if (!permissionsLoading && !isEditor) {
      router.push(importPath());
      return;
    }
  }, [isEditor, permissionsLoading, router]);

  useEffect(() => {
    // Load the table from the upload page or from a saved import
    // Loading again once access was known used to undo choices made in the meantime.
    if (permissionsLoading || !isEditor) return;
    const loadData = async () => {
      try {
        let analysisData: CSVAnalysisResult;
        let csvData: string[][];
        let fileNameStr: string;
        let currentMapping: ColumnMapping | null = null;
        let templateId: number | null = null;
        let templateName: string | null = null;
        let batchId: string | null = null;
        let targetKind: 'bank' | 'card' | null = null;

        if (isRemap) {
          // Load from remap API - prefer batchId from URL, fallback to sessionStorage
          batchId = batchIdFromUrl || sessionStorage.getItem('remapBatchId');
          if (!batchId) {
            throw new Error('Remap batch ID not found. Please use the Re-map Fields button from the import batch review page.');
          }

          // Store batchId in sessionStorage for backward compatibility
          if (batchIdFromUrl) {
            sessionStorage.setItem('remapBatchId', batchId);
          }

          const response = await fetch(`/api/import/queue/${encodeURIComponent(batchId)}/remap`);
          if (!response.ok) {
            if (response.status === 404) {
              throw new Error('CSV data not available for this import. Re-mapping is only available for CSV files that were mapped during upload.');
            }
            const errorData = await response.json().catch(() => ({ error: 'Failed to load remap data' }));
            throw new Error(errorData.error || 'Failed to load remap data');
          }

          const remapData = await response.json();
          if (remapData.plaidItem) {
            const base = location.pathname.startsWith('/new/') ? '/new/settings/automatic-imports' : '/settings/automatic-imports';
            router.replace(base+'?'+new URLSearchParams({plaidRemap:remapData.plaidItem,target:remapData.target}));
            return;
          }
          setRemapGuard({expectedBudgetId:remapData.expectedBudgetId,expectedRevisions:remapData.expectedRevisions,expectedTemplateRevisions:remapData.expectedTemplateRevisions,expectedSetupRevision:remapData.expectedSetupRevision});
          analysisData = remapData.csvAnalysis;
          csvData = remapData.csvData;
          fileNameStr = remapData.csvFileName;
          currentMapping = remapData.currentMapping || null;
          templateId = remapData.currentTemplateId || null;
          templateName = remapData.currentTemplateName || null;
          setRemapBatchId(batchId);
          setCurrentTemplateId(templateId);
          setCurrentTemplateName(templateName);
          setTargetAccountId(remapData.targetAccountId ?? null);
          setTargetCreditCardId(remapData.targetCreditCardId ?? null);
          targetKind = remapData.targetCreditCardId ? 'card' : remapData.targetAccountId ? 'bank' : null;
        } else {
          // Handed over by the upload page
          const handoff = takeHandoff();
          if (!handoff) {
            router.push(importPath());
            return;
          }
          analysisData = handoff.analysis;
          csvData = handoff.rows;
          fileNameStr = handoff.fileName;
          setTargetAccountId(handoff.accountId);
          setTargetCreditCardId(handoff.cardId);
          setIsHistorical(handoff.historical);
          targetKind = handoff.cardId ? 'card' : handoff.accountId ? 'bank' : null;
        }

        // Validate data structure
        if (!analysisData || typeof analysisData !== 'object') {
          throw new Error('Invalid analysis data');
        }
        if (!Array.isArray(csvData)) {
          throw new Error('Invalid CSV data');
        }

        setAnalysis(analysisData);
        setSampleData(csvData.slice(0, 5));
        setTableRows(csvData);
        setFixes({});
        setFileName(fileNameStr);

        // Initialize mappings from current mapping or analysis
        const initialMappings: Record<number, FieldType> = {};

        if (currentMapping) {
          // Use existing mapping
          if (currentMapping.dateColumn !== null) initialMappings[currentMapping.dateColumn] = 'date';
          if (currentMapping.amountColumn !== null) initialMappings[currentMapping.amountColumn] = 'amount';
          if (currentMapping.descriptionColumn !== null) initialMappings[currentMapping.descriptionColumn] = 'description';
          if (currentMapping.debitColumn !== null) initialMappings[currentMapping.debitColumn] = 'debit';
          if (currentMapping.creditColumn !== null) initialMappings[currentMapping.creditColumn] = 'credit';
          setAmountSignConvention(currentMapping.amountSignConvention);
          setTransactionTypeColumn(currentMapping.transactionTypeColumn);
          const savedStatus = resolveStatusColumnIndex(csvData, currentMapping);
          setStatusColumn(savedStatus);
          if (savedStatus !== null) initialMappings[savedStatus] = 'status';
        } else {
          // The same detection every other screen uses, so the answers always agree.
          const { mapping } = detectMapping(csvData, analysisData, targetKind);
          (analysisData.columns ?? []).forEach((col: ColumnAnalysis) => { initialMappings[col.columnIndex] = 'ignore'; });
          if (mapping.dateColumn !== null) initialMappings[mapping.dateColumn] = 'date';
          if (mapping.descriptionColumn !== null) initialMappings[mapping.descriptionColumn] = 'description';
          if (mapping.amountColumn !== null) initialMappings[mapping.amountColumn] = 'amount';
          if (mapping.debitColumn !== null) initialMappings[mapping.debitColumn] = 'debit';
          if (mapping.creditColumn !== null) initialMappings[mapping.creditColumn] = 'credit';
          setAmountSignConvention(mapping.amountSignConvention);
          setTransactionTypeColumn(mapping.transactionTypeColumn);
          setStatusColumn(mapping.statusColumn);
          if (mapping.statusColumn !== null) initialMappings[mapping.statusColumn] = 'status';
        }

        setMappings(initialMappings);
      } catch (err) {
        console.error('Error loading CSV data:', err);
        toast.error(err instanceof Error ? err.message : 'Failed to load CSV data');
        router.push(importPath());
      }
    };

    loadData();
  }, [router, isRemap, permissionsLoading, isEditor]);

  const handleMappingChange = (columnIndex: number, fieldType: FieldType) => {
    setMappings((prev) => {
      const newMappings = { ...prev };

      // Remove any existing mappings for this field type (only one column per field)
      if (fieldType !== 'ignore') {
        Object.keys(newMappings).forEach((key) => {
          const idx = parseInt(key);
          if (newMappings[idx] === fieldType && idx !== columnIndex) {
            delete newMappings[idx];
          }
        });
      }

      if (fieldType === 'ignore') {
        delete newMappings[columnIndex];
        if (statusColumn === columnIndex) {
          setStatusColumn(null);
        }
      } else {
        newMappings[columnIndex] = fieldType;
        if (fieldType === 'status') {
          setStatusColumn(columnIndex);
        }
      }

      return newMappings;
    });
  };

  const handleCancel = () => {
    toast.dismiss('csv-template-mapping');
    clearHandoff();
    router.push(importPath());
  };

  const handleConfirm = async () => {
    if (!analysis) return;

    const mapping = currentChoice;
    if (!mapping) return;

    // Validate required fields
    if (mapping.dateColumn === null || mapping.descriptionColumn === null) {
      setError('Please map Date and Description columns before continuing.');
      return;
    }

    // Validate amount/convention requirements
    if (amountSignConvention === 'separate_debit_credit') {
      if (mapping.debitColumn === null || mapping.creditColumn === null) {
        setError('For separate debit/credit columns, both Debit and Credit columns must be mapped.');
        return;
      }
    } else if (amountSignConvention === 'separate_column') {
      if (mapping.transactionTypeColumn === null) {
        setError('Please select a Transaction Type column when using separate column convention.');
        return;
      }
      if (mapping.amountColumn === null) {
        setError('Please map Amount column when using separate column convention.');
        return;
      }
    } else {
      // positive_is_expense or positive_is_income
      if (mapping.amountColumn === null) {
        setError('Please map Amount column.');
        return;
      }
    }

    setIsProcessing(true);
    setError(null);

    try {
      // Corrections are written into the table, so they survive any later re-mapping.
      const { data: csvData, accepted } = applyFixes(tableRows, mapping, reading.issues, fixes, acceptedRows);
      const { transactions } = readRows(csvData, mapping, { accepted });
      const savedAnalysis = { ...analysis, acceptedRows: accepted };

      if (transactions.length === 0) {
        setError('No transactions found in the file');
        setIsProcessing(false);
        return;
      }

      // Handle remap flow
      if (isRemap && remapBatchId) {
        // Save the template choices already made on this page, then open review.
        const remapResponse = await fetch(`/api/import/queue/${remapBatchId}/apply-remap`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            mapping,
            csvData: Object.keys(fixes).length ? csvData : undefined,
            acceptedRows: Object.keys(fixes).length ? accepted : undefined,
            saveAsTemplate: templateSaveMode !== 'none',
            ...getRemapGuard(),
            templateName: templateSaveMode === 'new' ? (templateName || undefined) : undefined,
            overwriteTemplateId: templateSaveMode === 'overwrite' ? (currentTemplateId || undefined) : undefined,
            deleteOldTemplate: templateSaveMode === 'new' && deleteOldTemplate,
          }),
        });

        if (!remapResponse.ok) {
          const errorData = await remapResponse.json().catch(() => ({ error: 'Failed to apply remap' }));
          throw new Error(errorData.error || 'Failed to apply remap');
        }

        openBatchReview(remapBatchId);
        return;
      }

      // Normal flow: queue transactions
      let savedTemplateId: number | undefined;
      let mappingName: string | undefined;
      if (shouldSaveTemplate) {
        try {
          const savedTemplate = await saveTemplate({
            userId: '', // Will be set by API
            templateName: templateName || undefined,
            fingerprint: analysis.fingerprint,
            columnCount: analysis.columns.length,
            mapping,
            targetAccountId: targetAccountId ?? undefined,
            targetCreditCardId: targetCreditCardId ?? undefined,
          });
          savedTemplateId = savedTemplate.id;
          mappingName = savedTemplate.templateName || templateName || 'Saved Template';
        } catch (err) {
          console.warn('Failed to save template:', err);
          // Non-critical error, continue with import
        }
      }

      // If no template was saved, generate automatic mapping name
      if (!mappingName) {
        const { generateAutomaticMappingName } = await import('@/lib/mapping-name-generator');
        mappingName = generateAutomaticMappingName(analysis, fileName);
      }

      // Queue transactions (NOT processed - let queue handle that)
      const queueResponse = await fetch('/api/import/queue-manual', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          transactions, // Raw parsed transactions, NOT processed
          fileName,
          targetAccountId: targetAccountId ?? undefined,
          targetCreditCardId: targetCreditCardId ?? undefined,
          isHistorical,
          csvData,
          csvAnalysis: savedAnalysis,
          csvFingerprint: analysis.fingerprint,
          csvMappingTemplateId: savedTemplateId,
          csvMappingName: mappingName,
        }),
      });

      if (!queueResponse.ok) {
        const errorData = await queueResponse.json().catch(() => ({ error: 'Failed to queue import' }));
        throw new Error(errorData.error || 'Failed to queue import');
      }

      const result = await queueResponse.json();
      if (!result.batchId) throw new Error('The import was saved without a batch ID. Return to imports to find it.');
      noteFeature('save_import');
      openBatchReview(result.batchId);
    } catch (err) {
      console.error('Error processing file with mapping:', err);
      setError(err instanceof Error ? err.message : 'Failed to process file');
      setIsProcessing(false);
    }
  };

  const openBatchReview = (batchId: string) => {
    toast.dismiss('csv-template-mapping');
    clearHandoff();
    sessionStorage.setItem('queuedBatchId', batchId);
    router.push(importPath(`/${encodeURIComponent(batchId)}`));
  };

  const findColumnForField = (fieldType: FieldType): number | null => {
    const entry = Object.entries(mappings).find(([_, type]) => type === fieldType);
    return entry ? parseInt(entry[0]) : null;
  };

  const getConfidenceBadge = (column: ColumnAnalysis) => {
    if (column.confidence >= 0.85) {
      return (
        <Badge variant="default" className="bg-green-500 theme-fill-accent">
          <CheckCircle2 className="size-3 mr-1" />
          {Math.round(column.confidence * 100)}%
        </Badge>
      );
    } else if (column.confidence >= 0.5) {
      return (
        <Badge variant="outline" className="border-yellow-500 theme-border-warning text-yellow-700 theme-text-warning dark:text-yellow-400">
          <AlertCircle className="size-3 mr-1" />
          {Math.round(column.confidence * 100)}%
        </Badge>
      );
    } else {
      return (
        <Badge variant="outline" className="border-gray-400 theme-border-muted text-gray-600 theme-text-muted dark:text-gray-400">
          <XCircle className="size-3 mr-1" />
          {Math.round(column.confidence * 100)}%
        </Badge>
      );
    }
  };

  const acceptedRows = useMemo(() => (analysis as { acceptedRows?: number[] } | null)?.acceptedRows ?? [], [analysis]);
  const currentChoice = useMemo<ColumnMapping | null>(() => analysis && {
    dateColumn: findColumnForField('date'),
    amountColumn: findColumnForField('amount'),
    descriptionColumn: findColumnForField('description'),
    debitColumn: findColumnForField('debit'),
    creditColumn: findColumnForField('credit'),
    transactionTypeColumn: amountSignConvention === 'separate_column' ? transactionTypeColumn : null,
    statusColumn: statusColumn ?? findColumnForField('status'),
    amountSignConvention,
    dateFormat: analysis.dateFormat,
    hasHeaders: analysis.hasHeaders,
  }, [analysis, mappings, amountSignConvention, transactionTypeColumn, statusColumn]);
  // Exactly what the import will do with these choices, for the whole file.
  const reading = useMemo<RowReading>(() => {
    const none = { transactions: [], issues: [], warnings: [] };
    if (!currentChoice || currentChoice.dateColumn === null || currentChoice.descriptionColumn === null) return none;
    if (currentChoice.amountSignConvention === 'separate_debit_credit' ? currentChoice.debitColumn === null || currentChoice.creditColumn === null : currentChoice.amountColumn === null) return none;
    if (currentChoice.amountSignConvention === 'separate_column' && currentChoice.transactionTypeColumn === null) return none;
    try { return readRows(tableRows, currentChoice, { accepted: acceptedRows }); } catch { return none; }
  }, [currentChoice, tableRows, acceptedRows]);
  // Corrections answered a question about one way of reading the file. A new mapping asks different ones.
  useEffect(() => { setFixes({}); }, [currentChoice]);
  const readyCount = importCount(reading.transactions.length, reading.issues, fixes);
  // One of each kind, so it is easy to see whether money in and money out are the right way around.
  const previews = useMemo(() => {
    const expense = reading.transactions.find((row) => row.transaction_type === 'expense'), income = reading.transactions.find((row) => row.transaction_type === 'income');
    return [...new Set([expense, income, ...reading.transactions].filter((row) => !!row))].slice(0, expense && income ? 2 : 3);
  }, [reading]);

  if (!analysis) {
    if (modern) return <PageSkeleton view="import-mapping" />;
    return (
      <div className="container mx-auto p-6">
        <div className="flex items-center justify-center min-h-[400px]">
          <p>Loading...</p>
        </div>
      </div>
    );
  }

  const previewRows = sampleData.slice(0, 3);

  return (
    <div className="space-y-6">
      <h1 className="text-2xl md:text-3xl font-bold">Match your columns</h1>

      <Card>
        <CardHeader>
          <CardTitle>Which column is which?</CardTitle>
          <CardDescription>
            These are our best guesses. Every file needs a date, a description and an amount.
          </CardDescription>
          {/* Show helpful message for API imports */}
          {fileName.includes('Account Transactions') && (
            <div className="mt-4 flex items-start gap-2 p-3 bg-blue-50 theme-surface-accent dark:bg-blue-950 border border-blue-200 theme-border-accent dark:border-blue-800 rounded-md">
              <Info className="h-5 w-5 text-blue-600 theme-text-accent dark:text-blue-400 mt-0.5 flex-shrink-0" />
              <div className="text-sm text-blue-800 theme-text-accent dark:text-blue-200">
                <p className="font-medium mb-1">This is an automatic import from your bank account.</p>
                <p>The most important setting is the <strong>Amount Sign Convention</strong> below. If transactions are showing as the wrong type (income vs expense), adjust this setting.</p>
              </div>
            </div>
          )}
        </CardHeader>
        <CardContent className="space-y-6">
          <div className="border rounded-lg overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-[200px]">Column</TableHead>
                  <TableHead className="w-[180px]">Field Type</TableHead>
                  <TableHead className="w-[120px]">Confidence</TableHead>
                  <TableHead>Sample Values</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {analysis.columns.map((column) => {
                  const currentMapping = mappings[column.columnIndex] || 'ignore';

                  return (
                    <TableRow key={column.columnIndex}>
                      <TableCell className="font-medium">
                        {column.headerName}
                      </TableCell>
                      <TableCell>
                        <Select
                          value={currentMapping}
                          onValueChange={(value) => handleMappingChange(column.columnIndex, value as FieldType)}
                        >
                          <SelectTrigger className="w-full">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="ignore">Ignore</SelectItem>
                            <SelectItem value="date">Date {findColumnForField('date') === column.columnIndex && '✓'}</SelectItem>
                            <SelectItem value="amount">Amount {findColumnForField('amount') === column.columnIndex && '✓'}</SelectItem>
                            <SelectItem value="description">Description {findColumnForField('description') === column.columnIndex && '✓'}</SelectItem>
                            <SelectItem value="debit">Debit {findColumnForField('debit') === column.columnIndex && '✓'}</SelectItem>
                            <SelectItem value="credit">Credit {findColumnForField('credit') === column.columnIndex && '✓'}</SelectItem>
                            <SelectItem value="status">Status {findColumnForField('status') === column.columnIndex && '✓'}</SelectItem>
                          </SelectContent>
                        </Select>
                      </TableCell>
                      <TableCell>
                        {getConfidenceBadge(column)}
                      </TableCell>
                      <TableCell>
                        <div className="space-y-1">
                          {previewRows.map((row, idx) => (
                            <div key={idx} className="text-xs text-muted-foreground truncate max-w-[400px]">
                              {row[column.columnIndex] || '(empty)'}
                            </div>
                          ))}
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>

          {/* Transaction Type Configuration */}
          <Card>
            <CardHeader>
              <CardTitle className="text-lg">Transaction Type Configuration</CardTitle>
              <CardDescription>
                Configure how to determine if transactions are income or expense
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div>
                <Label htmlFor="amount-sign-convention">Amount Sign Convention</Label>
                <Select
                  value={amountSignConvention}
                  onValueChange={(value) => setAmountSignConvention(value as typeof amountSignConvention)}
                >
                  <SelectTrigger id="amount-sign-convention">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="positive_is_expense">Positive amounts are expenses (most common)</SelectItem>
                    <SelectItem value="positive_is_income">Positive amounts are income</SelectItem>
                    <SelectItem value="separate_column">Use separate transaction type column</SelectItem>
                    <SelectItem value="separate_debit_credit">Use separate debit and credit columns</SelectItem>
                  </SelectContent>
                </Select>
                <p className="text-xs text-muted-foreground mt-1">
                  {amountSignConvention === 'separate_debit_credit' && 'Debit amounts = expenses, Credit amounts = income'}
                  {amountSignConvention === 'separate_column' && 'Select a column that contains "INCOME", "EXPENSE", "DEBIT", "CREDIT", etc.'}
                  {amountSignConvention === 'positive_is_expense' && 'Positive amounts are expenses, negative amounts are income'}
                  {amountSignConvention === 'positive_is_income' && 'Positive amounts are income, negative amounts are expenses'}
                </p>
              </div>

              {amountSignConvention === 'separate_column' && (
                <div>
                  <Label htmlFor="transaction-type-column">Transaction Type Column</Label>
                  <Select
                    value={transactionTypeColumn?.toString() || ''}
                    onValueChange={(value) => setTransactionTypeColumn(value ? parseInt(value) : null)}
                  >
                    <SelectTrigger id="transaction-type-column">
                      <SelectValue placeholder="Select column" />
                    </SelectTrigger>
                    <SelectContent>
                      {analysis.columns.map((col) => (
                        <SelectItem key={col.columnIndex} value={col.columnIndex.toString()}>
                          {col.headerName}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              )}

              {amountSignConvention === 'separate_debit_credit' && (
                <div className="p-3 bg-blue-50 theme-surface-accent dark:bg-blue-950 rounded-md">
                  <p className="text-sm text-blue-900 theme-text-accent dark:text-blue-100">
                    <strong>Note:</strong> Both Debit and Credit columns must be mapped above.
                    Debit amounts will be treated as expenses, Credit amounts as income.
                  </p>
                </div>
              )}
            </CardContent>
          </Card>

          {/* Status Column Configuration */}
          <Card>
            <CardHeader>
              <CardTitle className="text-lg">Status Column (Optional)</CardTitle>
              <CardDescription>
                Map the column that contains transaction status (e.g. &quot;Posted&quot;, &quot;Declined&quot;, &quot;Pending&quot;). Declined and pending rows are excluded from import.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div>
                <Label htmlFor="status-column">Status Column</Label>
                <Select
                  value={statusColumn?.toString() || 'none'}
                  onValueChange={(value) => setStatusColumn(value === 'none' ? null : parseInt(value))}
                >
                  <SelectTrigger id="status-column">
                    <SelectValue placeholder="Select column (optional)" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">None (don't filter by status)</SelectItem>
                    {analysis.columns.map((col) => (
                      <SelectItem key={col.columnIndex} value={col.columnIndex.toString()}>
                        {col.headerName}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <p className="text-xs text-muted-foreground mt-1">
                  If mapped, transactions with status &quot;Declined&quot;, &quot;Pending&quot;, &quot;Processing&quot;, etc. are excluded.
                  Only completed transactions like &quot;Posted&quot; or &quot;Cleared&quot; are imported. Merchant/description text is never used for this filter.
                </p>
              </div>
            </CardContent>
          </Card>

          {/* Preview Rows */}
          <Card>
            <CardHeader>
              <CardTitle className="text-lg">Preview</CardTitle>
              <CardDescription>
                {readyCount ? `${readyCount} ${readyCount === 1 ? 'transaction is' : 'transactions are'} ready with these choices. Check that money in and money out are the right way around.` : 'No transactions yet. Choose the columns for the date, description and amount above.'}
              </CardDescription>
            </CardHeader>
            {(previews.length > 0 || reading.issues.length > 0) && (
              <CardContent className="space-y-4">
                {previews.length > 0 && <div className="border rounded-md overflow-x-auto">
                  <Table>
                    <TableHeader>
                      <TableRow className="border-border">
                        <TableHead className="whitespace-nowrap">Date</TableHead>
                        <TableHead className="whitespace-nowrap">Description</TableHead>
                        <TableHead className="text-right whitespace-nowrap">Amount</TableHead>
                        {!modern && <TableHead className="whitespace-nowrap">Type</TableHead>}
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {previews.map((preview) => (
                        <TableRow key={preview.hash}>
                          <TableCell className="whitespace-nowrap text-xs">{preview.date}</TableCell>
                          <TableCell className="font-medium text-sm max-w-[250px] truncate">{preview.description}</TableCell>
                          <TableCell className={`text-right font-semibold text-sm whitespace-nowrap ${
                            preview.transaction_type === 'income'
                              ? 'text-green-600 theme-text-accent dark:text-green-400'
                              : 'text-red-600 theme-text-danger dark:text-red-400'
                          }`}>
                            {modern ? (
                              <TransactionFlowAmount amount={preview.amount} transactionType={preview.transaction_type} />
                            ) : (
                              <>{preview.transaction_type === 'income' ? '+' : '-'}{formatCurrency(preview.amount)}</>
                            )}
                          </TableCell>
                          {!modern && <TableCell className="whitespace-nowrap">
                            <Badge variant={preview.transaction_type === 'income' ? 'default' : 'secondary'} className="text-xs">
                              {preview.transaction_type === 'income' ? 'Income' : 'Expense'}
                            </Badge>
                          </TableCell>}
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>}
                {reading.warnings.map((warning) => (
                  <div key={warning} className="p-3 bg-amber-50 theme-surface-warning dark:bg-amber-950 border border-amber-200 theme-border-warning dark:border-amber-800 rounded text-sm text-amber-800 theme-text-warning dark:text-amber-200">{warning}</div>
                ))}
                <RowIssues issues={reading.issues} fixes={fixes} onChange={setFixes} disabled={isProcessing} />
              </CardContent>
            )}
          </Card>

          {/* Only show this checkbox for non-remap flows */}
          {!isRemap && (
            <>
              <div className="flex items-center space-x-2 p-4 bg-muted/50 rounded-lg">
                <OptionToggle
                  id="save-template"
                  checked={shouldSaveTemplate}
                  onCheckedChange={(checked) => setShouldSaveTemplate(checked === true)}
                />
                <Label htmlFor="save-template" className="cursor-pointer">
                  Save this mapping as a template for future imports
                </Label>
              </div>

              {shouldSaveTemplate && (
                <div className="space-y-2">
                  <Label htmlFor="template-name">Template Name (optional)</Label>
                  <Input
                    id="template-name"
                    placeholder="e.g., Bank of America Checking"
                    value={templateName}
                    onChange={(e) => setTemplateName(e.target.value)}
                  />
                </div>
              )}
            </>
          )}

          {isRemap && (
            <div className="space-y-4 p-4 bg-blue-50 theme-surface-accent dark:bg-blue-950 rounded-lg">
              <div className="flex items-center space-x-2">
                <OptionToggle
                  id="remap-save-template"
                  checked={templateSaveMode !== 'none'}
                  onCheckedChange={(checked) => setTemplateSaveMode(checked ? 'new' : 'none')}
                />
                <Label htmlFor="remap-save-template" className="cursor-pointer">
                  Save this mapping as a template
                </Label>
              </div>

              {templateSaveMode !== 'none' && (
                <div className="space-y-4 ml-6">
                  <div>
                    <Label>Save Option</Label>
                    <Select
                      value={templateSaveMode}
                      onValueChange={(value) => setTemplateSaveMode(value as typeof templateSaveMode)}
                    >
                      <SelectTrigger>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {currentTemplateId && (
                          <SelectItem value="overwrite">Overwrite existing template</SelectItem>
                        )}
                        <SelectItem value="new">Create new template</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>

                  {templateSaveMode === 'overwrite' && currentTemplateId && (
                    <div className="p-2 bg-yellow-50 theme-surface-warning dark:bg-yellow-950 rounded">
                      <p className="text-sm">
                        Will overwrite: <strong>{currentTemplateName || 'Current Template'}</strong>
                      </p>
                    </div>
                  )}

                  {templateSaveMode === 'new' && (
                    <>
                      <div>
                        <Label htmlFor="remap-template-name">Template Name</Label>
                        <Input
                          id="remap-template-name"
                          placeholder="e.g., Bank of America Checking (Updated)"
                          value={templateName}
                          onChange={(e) => setTemplateName(e.target.value)}
                        />
                      </div>
                      {currentTemplateId && (
                        <div className="flex items-center space-x-2">
                          <OptionToggle
                            id="delete-old-template"
                            checked={deleteOldTemplate}
                            onCheckedChange={(checked) => setDeleteOldTemplate(checked === true)}
                          />
                          <Label htmlFor="delete-old-template" className="cursor-pointer text-sm">
                            Delete old template: {currentTemplateName || 'Current Template'}
                          </Label>
                        </div>
                      )}
                    </>
                  )}
                </div>
              )}
            </div>
          )}

          <div className="text-sm text-muted-foreground space-y-1">
            <p className="font-medium">Required fields:</p>
            <ul className="list-disc list-inside space-y-1 ml-2">
              <li className={findColumnForField('date') !== null ? 'text-green-600 theme-text-accent dark:text-green-400' : 'text-red-600 theme-text-danger dark:text-red-400'}>
                Date {findColumnForField('date') !== null && '✓'}
              </li>
              {(amountSignConvention !== 'separate_debit_credit' && (
                <li className={findColumnForField('amount') !== null ? 'text-green-600 theme-text-accent dark:text-green-400' : 'text-red-600 theme-text-danger dark:text-red-400'}>
                  Amount {findColumnForField('amount') !== null && '✓'}
                </li>
              ))}
              {amountSignConvention === 'separate_debit_credit' && (
                <>
                  <li className={findColumnForField('debit') !== null ? 'text-green-600 theme-text-accent dark:text-green-400' : 'text-red-600 theme-text-danger dark:text-red-400'}>
                    Debit Column {findColumnForField('debit') !== null && '✓'}
                  </li>
                  <li className={findColumnForField('credit') !== null ? 'text-green-600 theme-text-accent dark:text-green-400' : 'text-red-600 theme-text-danger dark:text-red-400'}>
                    Credit Column {findColumnForField('credit') !== null && '✓'}
                  </li>
                </>
              )}
              <li className={findColumnForField('description') !== null ? 'text-green-600 theme-text-accent dark:text-green-400' : 'text-red-600 theme-text-danger dark:text-red-400'}>
                Description {findColumnForField('description') !== null && '✓'}
              </li>
            </ul>
          </div>

          {error && (
            <div className="p-4 bg-red-50 theme-surface-danger dark:bg-red-950 border border-red-200 theme-border-danger dark:border-red-800 rounded-md">
              <p className="text-sm text-red-800 theme-text-danger dark:text-red-200">{error}</p>
            </div>
          )}

          <p className="text-sm text-muted-foreground">
            Next, we’ll check for duplicates and suggest envelopes, then open your transactions for review.
          </p>
          <div className="flex justify-between">
            <Button variant="outline" onClick={handleCancel} disabled={isProcessing}>
              <ArrowLeft className="size-4 mr-2" />
              Cancel
            </Button>
            <Button onClick={handleConfirm} disabled={isProcessing}>
              {isProcessing ? 'Processing...' : isRemap ? 'Apply Re-mapping' : 'Continue Import'}
            </Button>
          </div>
        </CardContent>
      </Card>


    </div>
  );
}
