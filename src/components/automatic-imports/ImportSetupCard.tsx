'use client';
import { freshFetch as fetch } from "@/lib/view-freshness";

import { useInterfacePath } from "@/hooks/use-interface-path";

import { useState, useEffect, useRef } from 'react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Switch } from '@/components/ui/switch';
import { Label } from '@/components/ui/label';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Trash2, Mail, AlertCircle, CheckCircle2, RefreshCw, CreditCard, Loader2, ExternalLink } from 'lucide-react';
import { usePathname } from 'next/navigation';
import { guardedMetadata } from '@/components/new-look/record-guard';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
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

interface ImportSetup {
  revision?: string;
  account_id?: number;
  id: number;
  source_type: string;
  integration_name: string | null;
  bank_name: string | null;
  is_active: boolean;
  is_historical: boolean; // Deprecated, kept for backwards compatibility
  last_successful_fetch_at: string | null;
  last_error: string | null;
  error_count: number;
  estimated_monthly_cost: number | null;
}

interface ImportSetupCardProps {
  setup: ImportSetup;
  onDeleted: () => void;
  onUpdated: () => void;
}

export default function ImportSetupCard({ setup, onDeleted, onUpdated }: ImportSetupCardProps) {
  const interfacePath = useInterfacePath();
  const modern = usePathname().startsWith("/new");
  const deleteSnapshot = useRef<ImportSetup | null>(null);
  const metadata = (record: ImportSetup) => modern ? guardedMetadata(record, record.account_id!) : {};
  useEffect(() => { setIsActive(setup.is_active); }, [setup.is_active]);
  const router = useRouter();
  const [showDeleteDialog, setShowDeleteDialog] = useState(false);
  const [isActive, setIsActive] = useState(setup.is_active);
  const [updating, setUpdating] = useState(false);
  const [findingBatch, setFindingBatch] = useState(false);
  const handleToggleActive = async (checked: boolean) => {
    setUpdating(true);
    try {
      const response = await fetch(`/api/automatic-imports/setups/${setup.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ is_active: checked, ...metadata(setup) }),
      });

      if (!response.ok) { onUpdated(); throw new Error((await response.json()).error || 'Failed to update setup'); }
      setIsActive(checked);
      onUpdated();
    } catch (error) {
      console.error('Error updating setup:', error);
      toast.error(error instanceof Error ? error.message : 'Failed to update setup');
    } finally {
      setUpdating(false);
    }
  };


  const handleDelete = async () => {
    try {
      const response = await fetch(`/api/automatic-imports/setups/${setup.id}`, {
        method: 'DELETE', headers: {'Content-Type':'application/json'}, body: JSON.stringify(metadata(deleteSnapshot.current ?? setup)),
      });

      if (!response.ok) { onUpdated(); throw new Error((await response.json()).error || 'Failed to delete setup'); }
      setShowDeleteDialog(false);
      onDeleted();
    } catch (error) {
      console.error('Error deleting setup:', error);
      toast.error(error instanceof Error ? error.message : 'Failed to delete setup');
    }
  };

  const handleRemapLatestBatch = async () => {
    setFindingBatch(true);
    try {
      // Find the latest pending/reviewing batch for this setup
      const response = await fetch(`/api/automatic-imports/queue?importSetupId=${setup.id}&status=pending&limit=1`);
      if (!response.ok) throw new Error('Failed to fetch batches');
      
      const data = await response.json();
      const imports = data.imports || [];
      
      if (imports.length === 0) {
        // Try reviewing status
        const reviewingResponse = await fetch(`/api/automatic-imports/queue?importSetupId=${setup.id}&status=reviewing&limit=1`);
        if (reviewingResponse.ok) {
          const reviewingData = await reviewingResponse.json();
          const reviewingImports = reviewingData.imports || [];
          if (reviewingImports.length > 0) {
            const batchId = reviewingImports[0].source_batch_id;
            if (batchId) {
              router.push(interfacePath(`/imports/map-columns?remap=true&batchId=${encodeURIComponent(batchId)}`));
              return;
            }
          }
        }
        alert('No pending batches found for this import setup. All transactions may have already been imported.');
        return;
      }
      
      const batchId = imports[0].source_batch_id;
      if (batchId) {
        router.push(interfacePath(`/imports/map-columns?remap=true&batchId=${encodeURIComponent(batchId)}`));
      } else {
        alert('No batch ID found');
      }
    } catch (error: any) {
      console.error('Error finding batch:', error);
      alert(error.message || 'Failed to find batch');
    } finally {
      setFindingBatch(false);
    }
  };

  const getSourceIcon = () => {
    switch (setup.source_type) {
      case 'email':
        return <Mail className="h-5 w-5" />;
      default:
        return <CreditCard className="h-5 w-5" />;
    }
  };

  const getSourceBadge = () => {
    const colors: Record<string, string> = {
      email: 'bg-blue-100 text-blue-800 dark:bg-blue-900 dark:text-blue-200',
      plaid: 'bg-purple-100 text-purple-800 dark:bg-purple-900 dark:text-purple-200',
      finicity: 'bg-green-100 text-green-800 dark:bg-green-900 dark:text-green-200',
      mx: 'bg-orange-100 text-orange-800 dark:bg-orange-900 dark:text-orange-200',
    };
    return colors[setup.source_type] || 'bg-gray-100 text-gray-800 dark:bg-gray-800 dark:text-gray-200';
  };

  const formatDate = (dateString: string | null) => {
    if (!dateString) return 'Never';
    return new Date(dateString).toLocaleString();
  };

  return (
    <>
      <Card>
        <CardHeader>
          <div className="flex items-start justify-between">
            <div className="flex items-center gap-3">
              {getSourceIcon()}
              <div>
                <CardTitle className="text-lg">
                  {setup.integration_name || `${setup.source_type} Import`}
                </CardTitle>
                <CardDescription>
                  {setup.bank_name && `${setup.bank_name} • `}
                  <Badge className={getSourceBadge()}>{setup.source_type}</Badge>
                </CardDescription>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <div className="flex items-center gap-2">
                <Label htmlFor={`active-${setup.id}`} className="text-sm">
                  Active
                </Label>
                <Switch
                  id={`active-${setup.id}`}
                  checked={isActive}
                  onCheckedChange={handleToggleActive}
                  disabled={updating}
                />
              </div>
              <Button
                variant="ghost"
                size="icon"
                onClick={() => { deleteSnapshot.current = setup; setShowDeleteDialog(true); }}
              >
                <Trash2 className="h-4 w-4" />
              </Button>
            </div>
          </div>
        </CardHeader>
        <CardContent>
          <div className="space-y-4">
            {setup.is_historical && (
              <div className="theme-text-warning flex items-center gap-2 text-sm text-amber-600 dark:text-amber-400">
                <span className="font-medium">Historical transactions</span>
                <span className="text-muted-foreground">(won't affect current budget)</span>
              </div>
            )}

              <div className="flex items-center gap-2 pt-2 border-t">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={handleRemapLatestBatch}
                  disabled={findingBatch}
                >
                  {findingBatch ? (
                    <>
                      <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                      Finding...
                    </>
                  ) : (
                    <>
                      <RefreshCw className="h-4 w-4 mr-2" />
                      Remap Latest Batch
                    </>
                  )}
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => router.push(interfacePath('/imports'))}
                >
                  <ExternalLink className="h-4 w-4 mr-2" />
                  View Imports
                </Button>
              </div>
            {/* Global status info */}
            <div className="flex items-center justify-between text-sm pt-2">
              <span className="text-muted-foreground">Last successful fetch:</span>
              <span>{setup.last_successful_fetch_at ? formatDate(setup.last_successful_fetch_at) : 'Never'}</span>
            </div>
            
            {setup.error_count > 0 && setup.last_error && (
              <Alert variant="destructive">
                <AlertCircle className="h-4 w-4" />
                <AlertTitle>
                  Import error{setup.error_count > 1 ? ` (${setup.error_count} recent failures)` : ''}
                </AlertTitle>
                <AlertDescription className="space-y-3">
                  <p>{setup.last_error}</p>
                </AlertDescription>
              </Alert>
            )}

            {setup.error_count === 0 && setup.last_successful_fetch_at && (
              <div className="theme-text-accent flex items-center gap-2 text-sm text-green-600">
                <CheckCircle2 className="h-4 w-4" />
                <span>Working correctly</span>
              </div>
            )}

            {setup.estimated_monthly_cost && (
              <div className="flex items-center justify-between text-sm">
                <span className="text-muted-foreground">Estimated monthly cost:</span>
                <span>${setup.estimated_monthly_cost.toFixed(2)}</span>
              </div>
            )}
          </div>
        </CardContent>
      </Card>

      <AlertDialog open={showDeleteDialog} onOpenChange={setShowDeleteDialog}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete Import Setup?</AlertDialogTitle>
            <AlertDialogDescription>
              This will permanently delete this import setup. Any queued transactions from this setup will also be deleted.
              This action cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={handleDelete} className="bg-destructive text-destructive-foreground">
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

    </>
  );
}

