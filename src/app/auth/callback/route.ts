import { BUDGET_NAME_MAX, createBudget } from '@/lib/budgets';
import { createServerClient } from '@supabase/ssr'
import { NextResponse, type NextRequest } from 'next/server'
import { createServiceRoleClient } from '@/lib/supabase/server'
import { INTERFACE_COOKIE, safeReturnPath } from '@/lib/new-look'
import { publicRequestUrl } from '@/lib/deployment/request-url'
import { scheduleVisitConfirmation } from '@/lib/growth/visit-server'
import { scheduleSignupEmail } from '@/lib/notifications/signup-email'
import { isStagingGoogleUser, stagingGoogleCheckEnabled } from '@/lib/deployment/staging-google'

export async function GET(request: NextRequest) {
  const { searchParams, origin } = publicRequestUrl(request)
  const staging = process.env.NEXT_PUBLIC_DEPLOYMENT_MODE === 'staging';
  if (staging && !stagingGoogleCheckEnabled(process.env)) {
    return NextResponse.json({ error: 'Staging authentication checks are disabled.' }, { status: 503 });
  }
  const code = searchParams.get('code')
  const next = safeReturnPath(searchParams.get('next'), request.cookies.get('budget-interface')?.value === 'new' ? '/new' : '/dashboard')
  const plan = searchParams.get('plan') // 'premium' or null

  if (code) {
    // Create the response first
    const redirectUrl = `${origin}${next}`

    const response = NextResponse.redirect(redirectUrl)

    const supabase = createServerClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
      {
        cookies: {
          getAll() {
            return request.cookies.getAll()
          },
          setAll(cookiesToSet) {
            cookiesToSet.forEach(({ name, value, options }) =>
              response.cookies.set(name, value, options)
            )
          },
        },
      }
    )

    const { data: { user }, error } = await supabase.auth.exchangeCodeForSession(code)

    if (!error && user) {
      // Authenticate the approved operator on the testing backend, then stop
      // before any invitation, budget creation, subscription or service-role use.
      if (staging) {
        if (!isStagingGoogleUser(user, process.env)) {
          await supabase.auth.signOut({ scope: 'local' });
          response.headers.set('Location', `${origin}/login?google_check=denied`);
        } else {
          response.headers.set('Location', `${origin}/auth/google-check`);
        }
        response.headers.set('Cache-Control', 'private, no-store');
        return response;
      }
      scheduleSignupEmail(user.id);
      scheduleVisitConfirmation(request, user.id);
      // Always check for pending invitations sent to user's email first (unless already going to an invite)
      if (!next.startsWith('/invite/')) {
        try {
          const adminSupabase = createServiceRoleClient();
          const { data: invitations } = await adminSupabase
            .from('account_invitations')
            .select('token')
            .eq('email', user.email?.toLowerCase() || '')
            .is('accepted_at', null)
            .gt('expires_at', new Date().toISOString())
            .order('created_at', { ascending: true })
            .limit(1);

          // If user has pending invites, redirect to choice page where they can
          // accept the invitation or create their own account
          if (invitations && invitations.length > 0) {
            const newRedirectUrl = `${origin}/invitations/choose`;
            
            // Keep the session cookies issued during code exchange.
            response.headers.set('Location', newRedirectUrl);
            return response;
          }

          // Somebody signing up gets a budget. Everybody else opens their default, or the one this device had open.
          const [{ data: owned, error: ownedError }, { data: shared, error: sharedError }] = await Promise.all([
            adminSupabase.from('budget_accounts').select('id').eq('owner_id', user.id).is('deleted_at', null).limit(1),
            adminSupabase.from('account_users').select('account_id, budget_accounts!inner(id)').eq('user_id', user.id).eq('status', 'active').is('budget_accounts.deleted_at', null).limit(1),
          ]);
          if (ownedError || sharedError) throw ownedError ?? sharedError;
          if (!owned.length && !shared.length) {
            const made = await createBudget(user.id, user.email?.split('@')[0].slice(0, BUDGET_NAME_MAX) || 'My Budget');

            // Only a brand-new budget starts in setup, unless the person was headed somewhere specific.
            if ('id' in made && !searchParams.get('next')) {
              response.headers.set('Location', `${origin}/new/setup`);
              response.cookies.set(INTERFACE_COOKIE, 'new', { path: '/', sameSite: 'lax', maxAge: 60 * 60 * 24 * 365 });
            }
          }
        } catch (err) {
          // If check fails, continue with normal redirect
          console.error('Error checking invitations or creating account in callback:', err);
        }
      }

      // Handle premium plan checkout for OAuth signups
      if (plan === 'premium' && !next.startsWith('/invite/')) {
        // Redirect to subscription page which will handle checkout creation
        const checkoutRedirectUrl = `${origin}/settings/subscription?checkout=premium`;
        
        // Keep the session cookies on the checkout redirect.
        response.headers.set('Location', checkoutRedirectUrl);
        return response;
      }

      return response
    }
  }

  // Return the user to an error page with some instructions
  return NextResponse.redirect(staging ? `${origin}/login?google_check=failed` : `${origin}/auth/auth-code-error`)
}


