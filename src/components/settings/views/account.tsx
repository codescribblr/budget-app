"use client";

import { useState, useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import { deleteLogin } from "@/lib/delete-login";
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
import { useSubscription } from "@/contexts/SubscriptionContext";
import { budgetsChanged, clearBudgetAccountsCache, type DeletedEntry } from "@/lib/budget-accounts-cache";

export default function AccountPage() {
  const router = useRouter();
  const { isOwner, isLoading: permissionsLoading } = useAccountPermissions();
  const { planEnds, loading: planLoading } = useSubscription();

  const [showDeleteAccountDialog, setShowDeleteAccountDialog] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [accountCount, setAccountCount] = useState<number | null>(null);
  /** Deleted budgets that would go for good with the login. Only looked up for somebody's only budget. */
  const [alsoLosing, setAlsoLosing] = useState<DeletedEntry[]>([]);
  const [checking, setChecking] = useState(false);
  /** Set once the budget is gone, with what goes with the login. Only the login is left to try again. */
  const goingWithLogin = useRef<number[] | null>(null);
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

  /** Looks again before saying what would go, because another tab or device may have deleted a budget since. */
  const askToDelete = async () => {
    // The budget went already, and only the login is left to delete. The window still says that.
    if (goingWithLogin.current) return setShowDeleteAccountDialog(true);
    setChecking(true);
    try {
      const response = await fetch("/api/budget-accounts");
      if (!response.ok) throw new Error();
      const { accounts } = await response.json();
      let deleted: DeletedEntry[] = [];
      if (accounts.length === 1) {
        const extra = await fetch("/api/budget-accounts/manage");
        if (!extra.ok) throw new Error();
        deleted = (await extra.json()).deleted;
      }
      setAccountCount(accounts.length);
      setAlsoLosing(deleted);
      setDeleteError(null);
      setShowDeleteAccountDialog(true);
    } catch {
      toast.error("We couldn’t check what would be deleted. Please try again.");
    } finally {
      setChecking(false);
    }
  };

  const finishWithLogin = async (losing: number[]) => {
    try {
      await deleteLogin(losing);
    } catch (error: any) {
      throw new Error(`Your budget was deleted, but your login wasn’t. ${error.message}`);
    }
    toast.success("Your budget and login were deleted");
    router.push("/login");
  };

  const handleDeleteAccount = async () => {
    if (!activeAccountId) {
      toast.error("No budget is open");
      return;
    }

    const withLogin = accountCount === 1, losing = alsoLosing.map(({ id }) => id);
    setIsDeleting(true);
    setDeleteError(null);

    try {
      if (goingWithLogin.current) return await finishWithLogin(goingWithLogin.current);
      // The server checks that what this window said is still true, and deletes nothing when it isn't.
      const response = await fetch(`/api/budget-accounts/${activeAccountId}`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(withLogin ? { deleteLogin: true, losing } : {}),
      });

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}));
        const message = errorData.error || "Couldn’t delete the budget";
        // What the window says isn't true anymore. Opening it again looks everything up.
        if (errorData.code === "changed") {
          setShowDeleteAccountDialog(false);
          toast.error(message);
          setIsDeleting(false);
          return;
        }
        throw new Error(message);
      }

      // Clear the budget accounts cache
      clearBudgetAccountsCache();

      if (withLogin) {
        goingWithLogin.current = [activeAccountId, ...losing];
        await finishWithLogin(goingWithLogin.current);
      } else {
        toast.success("Budget deleted");
        // The AccountSelectionGuard shows the account chooser when it's needed.
        window.location.href = "/dashboard";
      }
    } catch (error: any) {
      console.error("Error deleting account:", error);
      setDeleteError(error.message || "Couldn’t delete the budget");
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
              onClick={() => void askToDelete()}
              disabled={!isOwner || permissionsLoading || loadingAccountInfo || checking || isDeleting || planLoading}
              aria-busy={checking || isDeleting}
            >
              {checking || isDeleting ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Trash2 className="mr-2 h-4 w-4" />}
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
        onOpenChange={(open) => { if (!isDeleting) setShowDeleteAccountDialog(open); }}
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
                      {planEnds && ` ${planEnds}`}
                    </p>
                    {alsoLosing.length > 0 && (
                      <p className="mb-2 font-semibold text-destructive">
                        You could still bring back {new Intl.ListFormat("en-US").format(alsoLosing.map(({ name }) => `“${name}”`))}, from Settings → Budgets in the new look.
                        {alsoLosing.length === 1 ? " It goes" : " They go"} for good too.
                      </p>
                    )}
                    <p className="text-sm text-muted-foreground">
                      This can’t be undone. You will be logged out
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
            {deleteError && (
              <p role="alert" className="text-sm font-medium text-destructive">
                {deleteError}
              </p>
            )}
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={isDeleting}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              // The dialog stays up while this runs, so a failure can be read and tried again.
              onClick={(event) => { event.preventDefault(); void handleDeleteAccount(); }}
              disabled={isDeleting}
              aria-busy={isDeleting}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              {isDeleting && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              {isDeleting ? "Deleting…" : "Delete this budget"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
