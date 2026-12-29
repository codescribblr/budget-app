"use client";

import { useState, useEffect } from "react";
import { useRouter } from "next/navigation";
import { deleteLogin } from "@/lib/delete-login";
import { signOut } from "@/lib/sign-out";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { toast } from "sonner";
import { Loader2, Trash2, Edit2, Check, X, Copy } from "lucide-react";
import { useAccountPermissions } from "@/hooks/use-account-permissions";
import { budgetsChanged, clearBudgetAccountsCache } from "@/lib/budget-accounts-cache";

export default function AccountPage() {
  const router = useRouter();
  const { isOwner, isLoading: permissionsLoading } = useAccountPermissions();

  const [showDeleteAccountDialog, setShowDeleteAccountDialog] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [accountCount, setAccountCount] = useState<number | null>(null);
  const [activeAccountId, setActiveAccountId] = useState<number | null>(null);
  const [accountPublicId, setAccountPublicId] = useState<string | null>(null);
  const [accountName, setAccountName] = useState<string>("");
  const [editingName, setEditingName] = useState(false);
  const [newAccountName, setNewAccountName] = useState<string>("");
  const [isRenaming, setIsRenaming] = useState(false);
  const [loadingAccountInfo, setLoadingAccountInfo] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [accountIdCopied, setAccountIdCopied] = useState(false);

  useEffect(() => {
    fetchAccountInfo();
  }, []);

  const fetchAccountInfo = async () => {
    setLoadingAccountInfo(true);
    setLoadError(false);
    try {
      const response = await fetch("/api/budget-accounts");
      if (!response.ok) throw new Error("Couldn’t load this budget");
      {
        const data = await response.json();
        const accounts = data.accounts || [];
        setAccountCount(accounts.length);
        setActiveAccountId(data.activeAccountId);

        // Find the current account name
        if (data.activeAccountId) {
          const currentAccount = accounts.find(
            (acc: { accountId: number; accountPublicId?: string }) =>
              acc.accountId === data.activeAccountId,
          );
          if (currentAccount) {
            setAccountName(currentAccount.accountName || "");
            setNewAccountName(currentAccount.accountName || "");
            setAccountPublicId(currentAccount.accountPublicId ?? null);
          }
        }
      }
    } catch (error) {
      setLoadError(true);
      console.error("Error fetching account info:", error);
    } finally {
      setLoadingAccountInfo(false);
    }
  };

  const handleStartRename = () => {
    setNewAccountName(accountName);
    setEditingName(true);
  };

  const handleCancelRename = () => {
    setNewAccountName(accountName);
    setEditingName(false);
  };

  const handleCopyAccountId = async () => {
    if (!accountPublicId) return;

    try {
      await navigator.clipboard.writeText(accountPublicId);
      setAccountIdCopied(true);
      toast.success("Budget reference copied");
      setTimeout(() => setAccountIdCopied(false), 2000);
    } catch (error) {
      console.error("Error copying account ID:", error);
      toast.error("Couldn’t copy the budget reference");
    }
  };

  const handleSaveRename = async () => {
    if (!activeAccountId) {
      toast.error("No budget is open");
      return;
    }

    const trimmedName = newAccountName.trim();
    if (!trimmedName) {
      toast.error("Enter a budget name");
      return;
    }

    if (trimmedName === accountName) {
      setEditingName(false);
      return;
    }

    setIsRenaming(true);

    try {
      const response = await fetch(`/api/budget-accounts/${activeAccountId}`, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ name: trimmedName }),
      });

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}));
        throw new Error(errorData.error || "Couldn’t rename the budget");
      }

      const data = await response.json();
      setAccountName(data.account.name);
      setEditingName(false);
      toast.success("Budget renamed");

      budgetsChanged();

      router.refresh();
    } catch (error: any) {
      console.error("Error renaming account:", error);
      toast.error(error.message || "Couldn’t rename the budget");
      void fetchAccountInfo();
    } finally {
      setIsRenaming(false);
    }
  };

  const handleDeleteAccount = async () => {
    if (!activeAccountId) {
      toast.error("No budget is open");
      return;
    }

    setIsDeleting(true);

    try {
      // Delete the current budget account
      const response = await fetch(`/api/budget-accounts/${activeAccountId}`, {
        method: "DELETE",
      });

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}));
        throw new Error(errorData.error || "Couldn’t delete the budget");
      }

      const data = await response.json();
      const isOnlyAccount = data.isOnlyAccount;
      const remainingAccounts = data.remainingAccounts || 0;

      toast.success("Budget deleted");

      // Clear the budget accounts cache
      clearBudgetAccountsCache();

      if (isOnlyAccount) {
        // The login goes with somebody's only budget.
        try {
          await deleteLogin();
          toast.success("Your budget and login were deleted");
          router.push("/login");
        } catch (error: any) {
          toast.error("Couldn’t delete your login", { description: error.message });
          setIsDeleting(false);
          setShowDeleteAccountDialog(false);
        }
      } else if (remainingAccounts > 0) {
        // User has other accounts - redirect to account selection
        // The AccountSelectionGuard will handle showing the account chooser
        window.location.href = "/dashboard";
      } else {
        // No remaining accounts - redirect to login
        await signOut();
        router.push("/login");
      }
    } catch (error: any) {
      console.error("Error deleting account:", error);
      toast.error(error.message || "Couldn’t delete the budget");
      setIsDeleting(false);
    }
  };

  if (loadError)
    return (
      <div role="alert" className="space-y-4">
        <p>We couldn’t load this budget.</p>
        <Button onClick={fetchAccountInfo}>Try again</Button>
      </div>
    );

  return (
    <>
      <Card className="mb-6">
        <CardHeader>
          <CardTitle>Budget reference</CardTitle>
          <CardDescription>
            A unique reference for this budget. Share it with support or use it in admin scripts. It can’t be used to guess or open other budgets.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="flex items-center gap-2">
            <code className="flex-1 rounded-md border bg-muted px-3 py-2 text-sm font-mono break-all">
              {loadingAccountInfo
                ? "Loading..."
                : (accountPublicId ?? "No budget is open")}
            </code>
            <Button
              variant="outline"
              size="sm"
              onClick={handleCopyAccountId}
              disabled={loadingAccountInfo || !accountPublicId}
            >
              {accountIdCopied ? (
                <Check className="h-4 w-4" />
              ) : (
                <Copy className="h-4 w-4" />
              )}
              <span className="sr-only">Copy budget reference</span>
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* Account Name Section */}
      {isOwner && (
        <Card className="mb-6">
          <CardHeader>
            <CardTitle>Budget name</CardTitle>
            <CardDescription>
              Change the name of your budget
            </CardDescription>
          </CardHeader>
          <CardContent>
            {editingName ? (
              <div className="space-y-4">
                <div>
                  <Label htmlFor="account-name">Budget name</Label>
                  <Input
                    id="account-name"
                    value={newAccountName}
                    onChange={(e) => setNewAccountName(e.target.value)}
                    disabled={isRenaming || permissionsLoading}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        handleSaveRename();
                      } else if (e.key === "Escape") {
                        handleCancelRename();
                      }
                    }}
                    className="mt-2"
                  />
                </div>
                <div className="flex gap-2">
                  <Button
                    onClick={handleSaveRename}
                    disabled={
                      isRenaming || permissionsLoading || !newAccountName.trim()
                    }
                    size="sm"
                  >
                    {isRenaming && (
                      <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                    )}
                    <Check className="mr-2 h-4 w-4" />
                    Save
                  </Button>
                  <Button
                    onClick={handleCancelRename}
                    disabled={isRenaming || permissionsLoading}
                    variant="outline"
                    size="sm"
                  >
                    <X className="mr-2 h-4 w-4" />
                    Cancel
                  </Button>
                </div>
              </div>
            ) : (
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-sm font-medium">
                    {accountName || "Loading..."}
                  </p>
                  <p className="text-xs text-muted-foreground mt-1">
                    This name appears in the budget switcher and throughout the app
                  </p>
                </div>
                <Button
                  onClick={handleStartRename}
                  disabled={permissionsLoading || loadingAccountInfo}
                  variant="outline"
                  size="sm"
                >
                  <Edit2 className="mr-2 h-4 w-4" />
                  Rename
                </Button>
              </div>
            )}
          </CardContent>
        </Card>
      )}

      <Card className="border-destructive">
        <CardHeader>
          <CardTitle className="text-destructive">Danger Zone</CardTitle>
        </CardHeader>
        <CardContent>
          <div>
            <h3 className="font-semibold mb-2 text-destructive">
              Delete this budget
            </h3>
            <p className="text-sm text-muted-foreground mb-3">
              Delete this budget and everything in it.
            </p>
            <Button
              variant="destructive"
              onClick={() => setShowDeleteAccountDialog(true)}
              disabled={!isOwner || permissionsLoading || loadingAccountInfo}
            >
              <Trash2 className="mr-2 h-4 w-4" />
              Delete this budget
            </Button>
            {!isOwner && !permissionsLoading && (
              <p className="text-sm text-muted-foreground mt-2">
                Only budget owners can delete a budget
              </p>
            )}
          </div>
        </CardContent>
      </Card>

      {/* Delete budget confirmation */}
      <AlertDialog
        open={showDeleteAccountDialog}
        onOpenChange={setShowDeleteAccountDialog}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete this budget?</AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div>
                {accountCount === 1 ? (
                  <>
                    <p className="mb-2">
                      This will permanently delete your budget and everything in it.
                      Its bank connections, API keys, imports and alerts stop right away.
                    </p>
                    <p className="mb-2 font-semibold text-destructive">
                      This is your only budget, so your login will be deleted too.
                    </p>
                    <p className="text-sm text-muted-foreground">
                      This action cannot be undone. You will be logged out
                      immediately.
                    </p>
                  </>
                ) : (
                  <>
                    <p className="mb-2">
                      This deletes the budget and everything in it.
                      Its bank connections, API keys, imports and alerts stop right away.
                    </p>
                    <p className="mb-2 text-sm text-muted-foreground">
                      You have {accountCount} budget{accountCount !== 1 ? "s" : ""} in all.
                      After this one is deleted, you can choose another.
                    </p>
                    <p className="text-sm">
                      You can bring it back for 30 days, from Settings → Budgets in the new look.
                    </p>
                  </>
                )}
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={isDeleting}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={handleDeleteAccount}
              disabled={isDeleting}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              {isDeleting && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Delete this budget
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
