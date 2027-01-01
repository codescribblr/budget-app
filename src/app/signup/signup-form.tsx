'use client';

import { useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { AccountLayout, AccountTitle } from "@/components/marketing/account-layout";
import { Action, AuthForm, EmailField, PasswordField } from "@/components/marketing/auth-controls";
import styles from "@/components/marketing/account.module.css";
import { createClient } from '@/lib/supabase/client';
import { recordVisit } from '@/components/marketing/campaign-visit';
import { safeReturnPath } from "@/lib/new-look";

export function SignupForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const plan = searchParams.get('plan'); // 'premium' or null (free)
  const redirectTo = safeReturnPath(searchParams.get('redirectTo'), '');
  const inviteEmail = searchParams.get('email'); // Pre-fill email from invite
  const isInviteSignup = redirectTo?.startsWith('/invite/');

  const [email, setEmail] = useState(inviteEmail || '');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState('');
  const [success, setSuccess] = useState(false);
  const [loading, setLoading] = useState(false);
  const [googleBusy, setGoogleBusy] = useState(false);

  const handleSignup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (loading || googleBusy) return;
    setError('');
    setLoading(true);

    // Validate passwords match
    if (password !== confirmPassword) {
      setError('Passwords do not match');
      setLoading(false);
      return;
    }

    // Validate password strength
    if (password.length < 6) {
      setError('Password must be at least 6 characters');
      setLoading(false);
      return;
    }

    try {
      recordVisit();
      const supabase = createClient();

      // If signing up from invite link, use special endpoint that bypasses email verification
      if (isInviteSignup && redirectTo) {
        // Extract invite token from redirectTo
        const inviteTokenMatch = redirectTo.match(/\/invite\/([^/?]+)/);
        const inviteToken = inviteTokenMatch ? inviteTokenMatch[1] : null;

        if (!inviteToken) {
          setError('Invalid invitation link');
          setLoading(false);
          return;
        }

        // Use invite-based signup endpoint (bypasses email verification)
        const signupResponse = await fetch('/api/auth/signup-with-invite', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            email,
            password,
            inviteToken,
          }),
        });

        const signupData = await signupResponse.json();

        if (!signupResponse.ok) {
          setError(signupData.error || 'Couldn’t create your login');
          setLoading(false);
          return;
        }

        // Sign in the newly created user
        const { error: signInError } = await supabase.auth.signInWithPassword({
          email,
          password,
        });

        if (signInError) {
          setError(signInError.message || 'Your login was created, but we couldn’t sign you in. Please try signing in.');
          setLoading(false);
          return;
        }

        // Successfully signed in - redirect to accept invitation
        router.push(redirectTo);
        router.refresh();
        return;
      }

      // Regular signup flow (requires email verification)
      // Preserve redirectTo through email confirmation
      const next = redirectTo || (plan === 'premium' ? '/settings/subscription?checkout=premium' : '');
      const callbackUrl = next
        ? `${window.location.origin}/auth/callback?next=${encodeURIComponent(next)}`
        : `${window.location.origin}/auth/callback`;

      const { data, error } = await supabase.auth.signUp({
        email,
        password,
        options: {
          emailRedirectTo: callbackUrl,
        },
      });

      if (error) {
        setError(error.message);
        setLoading(false);
        return;
      }

      // Check if email confirmation is required
      if (data.user && !data.session) {
        setSuccess(true);
        setLoading(false);
      } else {
        // Auto-login successful
        if (data.session) recordVisit(true);
        // Always check for pending invitations sent to user's email first (unless already going to an invite)
        if (!redirectTo || !redirectTo.startsWith('/invite/')) {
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

        // If coming from invite and no pending invites found, redirect to accept invitation
        if (isInviteSignup && redirectTo) {
          router.push(redirectTo);
          router.refresh();
          return;
        }

        // If premium plan selected, redirect to checkout
        if (plan === 'premium') {
          // Create checkout session
          const checkoutResponse = await fetch('/api/subscription/create-checkout-session', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              successUrl: `${window.location.origin}/dashboard?checkout=success`,
              cancelUrl: `${window.location.origin}/dashboard?checkout=canceled`,
            }),
          });

          if (checkoutResponse.ok) {
            const { url } = await checkoutResponse.json();
            // Redirect to Stripe Checkout
            window.location.href = url;
          } else {
            // If checkout fails, still redirect to dashboard
            router.push(redirectTo || '/dashboard');
            router.refresh();
          }
        } else {
          // Free plan - start with setup, unless the person was headed somewhere specific
          router.push(redirectTo || '/new/setup');
          router.refresh();
        }
      }
    } catch (err) {
      setError('An unexpected error occurred');
      setLoading(false);
    }
  };

  const handleGoogleSignUp = async () => {
    if (googleBusy || loading) return;
    setGoogleBusy(true);
    setError('');
    try {
      recordVisit();
      const supabase = createClient();

      // Build callback URL with redirectTo and plan if present
      const callbackParams = new URLSearchParams();
      if (redirectTo) {
        callbackParams.set('next', redirectTo);
      }
      if (plan) {
        callbackParams.set('plan', plan);
      }

      const callbackUrl = callbackParams.toString()
        ? `${window.location.origin}/auth/callback?${callbackParams.toString()}`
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
      setError('Failed to sign up with Google');
    }
  };

  const loginHref = searchParams.size ? `/login?${searchParams}` : "/login";
  if (success) {
    return (
      <AccountLayout artwork="letter">
        <AccountTitle accent="email.">Check your</AccountTitle>
        <p className={styles.lead} role="status">We sent a confirmation link to <strong>{email}</strong>. Follow it to finish setting up your budget.</p>
        <Link href={loginHref} className={styles.action}>Back to login</Link>
      </AccountLayout>
    );
  }

  return (
    <AccountLayout artwork="envelope" switchLink={{hint: "Already signed up?", label: "Log in", href: loginHref}}>
      <AccountTitle accent="up.">Sign</AccountTitle>
      <p className={styles.lead}>
        {isInviteSignup ? "Use the email address on your invitation."
          : plan === "premium" ? "Try Premium free for 60 days, then $100 a year."
          : "Start budgeting for free. No credit card needed."}
      </p>
      <AuthForm onSubmit={handleSignup} busy={loading || googleBusy} error={error}
        googleBusy={googleBusy} onGoogle={handleGoogleSignUp}>
        <EmailField value={email} onChange={event => setEmail(event.target.value)} />
        <PasswordField newPassword minLength={6} value={password} onChange={event => setPassword(event.target.value)}>
          <small>At least 6 characters</small>
        </PasswordField>
        <PasswordField newPassword confirm value={confirmPassword} onChange={event => setConfirmPassword(event.target.value)} />
        <Action busy={loading} pending="Signing up…">Sign up</Action>
      </AuthForm>
    </AccountLayout>
  );
}
