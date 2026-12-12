'use client';

import { useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { APP_NAME } from '@/lib/branding';
import { publicTheme } from '@/components/marketing/public-layout';
import { AccountLayout, AccountTitle } from "@/components/marketing/account-layout";
import { Action, AuthForm, EmailField, PasswordField } from "@/components/marketing/auth-controls";
import styles from "@/components/marketing/account.module.css";
import { createClient } from '@/lib/supabase/client';
import { safeReturnPath } from '@/lib/new-look';
import { TESTING_SUPABASE_URL } from '@/lib/deployment/staging-project';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';

export function LoginForm() {
  const smokeMode = process.env.NEXT_PUBLIC_DEPLOYMENT_MODE === 'smoke';
  const externalAuthDisabled = smokeMode || process.env.NEXT_PUBLIC_DEPLOYMENT_MODE === 'staging';
  const googleCheck = process.env.NEXT_PUBLIC_DEPLOYMENT_MODE === 'staging' && process.env.NEXT_PUBLIC_STAGING_GOOGLE_CHECK === '1' && process.env.NEXT_PUBLIC_SUPABASE_URL === TESTING_SUPABASE_URL;
  const googleAuthDisabled = externalAuthDisabled && !googleCheck;
  const router = useRouter();
  const searchParams = useSearchParams();
  const redirectTo = safeReturnPath(searchParams.get('redirectTo'), typeof document !== 'undefined' && document.cookie.split('; ').includes('budget-interface=new') ? '/new' : '/dashboard');

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [googleBusy, setGoogleBusy] = useState(false);

  // Forgot password dialog state
  const [showForgotPassword, setShowForgotPassword] = useState(false);
  const [resetEmail, setResetEmail] = useState('');
  const [resetLoading, setResetLoading] = useState(false);
  const [resetSuccess, setResetSuccess] = useState(false);
  const [resetFailed, setResetFailed] = useState(false);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (smokeMode || loading || googleBusy) return;
    setError('');
    setLoading(true);

    try {
      const supabase = createClient();
      const { error } = await supabase.auth.signInWithPassword({
        email,
        password,
      });

      if (error) {
        setError(error.message);
        setLoading(false);
        return;
      }

      // Always check for pending invitations sent to user's email first (unless already going to an invite)
      if (!redirectTo.startsWith('/invite/')) {
        try {
          const inviteResponse = await fetch('/api/invitations/my-invitations');
          if (inviteResponse.ok) {
            const inviteData = await inviteResponse.json();
            // If there are pending invitations, redirect to the first one
            if (inviteData.invitations && inviteData.invitations.length > 0) {
              const firstInvite = inviteData.invitations[0];
              router.push(`/invite/${firstInvite.token}`);
              router.refresh();
              return;
            }
          }
        } catch (err) {
          // If check fails, continue with normal redirect
          console.error('Error checking invitations:', err);
        }
      }

      // Redirect to the original page or dashboard
      router.push(redirectTo);
      router.refresh();
    } catch (err) {
      setError('An unexpected error occurred');
      setLoading(false);
    }
  };

  const handleForgotPasswordClick = () => {
    if (externalAuthDisabled) return;
    // Pre-fill the reset email with the current email if available
    setResetEmail(email);
    setResetSuccess(false);
    setResetFailed(false);
    setShowForgotPassword(true);
  };

  const handleSendResetLink = async (e: React.FormEvent) => {
    e.preventDefault();
    if (externalAuthDisabled || resetLoading) return;
    setResetFailed(false);
    setResetLoading(true);

    try {
      const supabase = createClient();

      // Send magic link - Supabase will handle whether the email exists
      // We don't reveal if the email is registered for security reasons
      const { error } = await supabase.auth.signInWithOtp({
        email: resetEmail,
        options: {
          // Redirect to password settings page to set a new password after magic link login
          emailRedirectTo: `${window.location.origin}/auth/callback?next=${encodeURIComponent('/settings/password')}`,
        },
      });

      // Report connection problems without disclosing whether an email is registered.
      if (error && (!error.status || error.status >= 500)) {
        setResetFailed(true);
      } else {
        setResetSuccess(true);
      }
    } catch {
      setResetFailed(true);
    } finally {
      setResetLoading(false);
    }
  };

  const handleGoogleSignIn = async () => {
    if (googleAuthDisabled || loading || googleBusy) return;
    setError('');
    setGoogleBusy(true);
    try {
      const supabase = createClient();
      const callbackUrl = redirectTo
        ? `${window.location.origin}/auth/callback?next=${encodeURIComponent(redirectTo)}`
        : `${window.location.origin}/auth/callback`;

      const { error } = await supabase.auth.signInWithOAuth({
        provider: 'google',
        options: {
          redirectTo: callbackUrl,
        },
      });

      if (error) {
        setGoogleBusy(false);
        setError(error.message);
      }
    } catch {
      setGoogleBusy(false);
      setError('Failed to sign in with Google');
    }
  };

  const handleCloseForgotPassword = () => {
    setShowForgotPassword(false);
    setResetEmail('');
    setResetSuccess(false);
  };

  const signupHref = searchParams.size ? `/signup?${searchParams}` : "/signup";
  return (
    <AccountLayout artwork="window" switchLink={externalAuthDisabled ? undefined : {
      hint: `New to ${APP_NAME}?`, label: "Sign up", href: signupHref,
    }}>
      <AccountTitle accent="back.">Welcome</AccountTitle>
      <p className={styles.lead}>
        {redirectTo.startsWith("/invite/") ? "Log in to review your budget invitation." : "Log in to see how your budget is doing."}
      </p>
      {smokeMode && <p role="status" className={styles.notice}>Staging deployment test. Sign-in and budget changes are disabled.</p>}
      <AuthForm busy={smokeMode || loading || googleBusy} error={error} onSubmit={handleLogin}
        googleBusy={googleBusy} googleDisabled={googleAuthDisabled} onGoogle={handleGoogleSignIn}>
        <EmailField value={email} onChange={event => setEmail(event.target.value)} />
        <PasswordField value={password} onChange={event => setPassword(event.target.value)}>
          <button type="button" disabled={externalAuthDisabled || resetLoading} onClick={handleForgotPasswordClick}>
            Forgot password?
          </button>
        </PasswordField>
        <Action busy={loading} pending="Logging in…">Log in</Action>
      </AuthForm>
      <Dialog open={showForgotPassword} onOpenChange={open => { if (!open) handleCloseForgotPassword(); }}>
        <DialogContent className={`${publicTheme} ${styles.dialog} sm:max-w-md`}>
          {resetSuccess ? (
            <>
              <div>
                <DialogTitle>Check your email</DialogTitle>
                <DialogDescription>
                  If there’s an account for <strong>{resetEmail}</strong>, you’ll get a link to log in and choose a new password.
                </DialogDescription>
              </div>
              <button type="button" className={styles.action} onClick={handleCloseForgotPassword}>Back to login</button>
            </>
          ) : (
            <>
              <div>
                <DialogTitle>Forgot your password?</DialogTitle>
                <DialogDescription>Enter your email to get a sign-in link. You can set a new password once you’re in.</DialogDescription>
              </div>
              <form onSubmit={handleSendResetLink} className={styles.form}>
                {resetFailed && <div role="alert" className={styles.error}>We couldn’t send the link. Check your connection and try again.</div>}
                <EmailField id="resetEmail" value={resetEmail} disabled={resetLoading} onChange={event => setResetEmail(event.target.value)} />
                <div className={styles.dialogActions}>
                  <button type="button" className={`${styles.action} ${styles.outline}`} onClick={handleCloseForgotPassword}>Cancel</button>
                  <Action busy={resetLoading} pending="Sending…">Send link</Action>
                </div>
              </form>
            </>
          )}
        </DialogContent>
      </Dialog>
    </AccountLayout>
  );
}
