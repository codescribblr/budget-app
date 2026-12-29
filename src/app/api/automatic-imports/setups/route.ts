import { NextResponse } from 'next/server';
import { getAuthenticatedUser } from '@/lib/supabase-queries';
import { getActiveAccountId } from '@/lib/account-context';
import { checkInBudget, checkWriteAccess } from '@/lib/api-helpers';
import { receivingDomain } from '@/lib/automatic-imports/email-domain';
import type { ImportSourceType } from '@/lib/automatic-imports/types';

/**
 * GET /api/automatic-imports/setups
 * List all import setups for the active account
 */
export async function GET() {
  try {
    const accessCheck = await checkWriteAccess();
    if (accessCheck) return accessCheck;

    const { supabase } = await getAuthenticatedUser();
    const accountId = await getActiveAccountId();
    if (!accountId) {
      return NextResponse.json({ error: 'No budget is open' }, { status: 400 });
    }

    const { data, error } = await supabase
      .from('automatic_import_setups')
      .select('*')
      .eq('account_id', accountId)
      .in('source_type', ['email', 'plaid', 'yodlee', 'finicity', 'mx'])
      .order('created_at', { ascending: false });

    if (error) {
      console.error('Error fetching import setups:', error);
      return NextResponse.json({ error: 'Failed to fetch import setups' }, { status: 500 });
    }

    return NextResponse.json({ setups: data || [] });
  } catch (error: any) {
    console.error('Error in GET /api/automatic-imports/setups:', error);
    return NextResponse.json(
      { error: error.message || 'Failed to fetch import setups' },
      { status: 500 }
    );
  }
}

/**
 * POST /api/automatic-imports/setups
 * Create a new import setup
 */
export async function POST(request: Request) {
  try {
    const accessCheck = await checkWriteAccess();
    if (accessCheck) return accessCheck;

    const { supabase, user } = await getAuthenticatedUser();
    const accountId = await getActiveAccountId();
    if (!accountId) {
      return NextResponse.json({ error: 'No budget is open' }, { status: 400 });
    }

    const body = await request.json();
    let {
      source_type,
      source_identifier,
      target_account_id,
      target_credit_card_id,
      is_historical,
      source_config,
      integration_name,
      bank_name,
      account_numbers,
    } = body;

    // Validate required fields
    if (!source_type) {
      return NextResponse.json(
        { error: 'source_type is required' },
        { status: 400 }
      );
    }

    // Never direct a bank statement to an unconfigured fallback address.
    const domain = receivingDomain();
    if (source_type === 'email') {
      if (!domain) {
        return NextResponse.json({ error: 'Email imports are not configured.' }, { status: 503 });
      }
      // Generate temporary identifier - will be updated with actual ID after creation
      source_identifier = `setup-temp-${Date.now()}`;
    }

    // Validate source_type
    const validSourceTypes: ImportSourceType[] = ['email', 'yodlee', 'finicity', 'mx'];
    if (!validSourceTypes.includes(source_type)) {
      return NextResponse.json(
        { error: `Invalid source_type. Must be one of: ${validSourceTypes.join(', ')}` },
        { status: 400 }
      );
    }

    const elsewhere = await checkInBudget({ accounts: [target_account_id], credit_cards: [target_credit_card_id] });
    if (elsewhere) return elsewhere;

    // Create import setup
    const { data, error } = await supabase
      .from('automatic_import_setups')
      .insert({
        account_id: accountId,
        user_id: user.id,
        source_type,
        source_identifier,
        target_account_id: target_account_id || null,
        target_credit_card_id: target_credit_card_id || null,
        is_historical: is_historical || false,
        is_active: true,
        source_config: source_config || {},
        integration_name: integration_name || null,
        bank_name: bank_name || null,
        account_numbers: account_numbers || null,
        created_by: user.id,
      })
      .select()
      .single();

    if (error) {
      console.error('Error creating import setup:', error);
      return NextResponse.json({ error: 'Failed to create import setup' }, { status: 500 });
    }

    // For email imports, update with actual email address using receiving domain
    if (source_type === 'email' && data) {
      const actualEmail = `setup-${data.id}@${domain}`;
      
      const { data: updatedSetup, error: updateError } = await supabase
        .from('automatic_import_setups')
        .update({
          source_identifier: actualEmail,
          source_config: {
            ...(source_config || {}),
            email_address: actualEmail,
            forwarding_enabled: true,
          },
        })
        .eq('id', data.id)
        .select()
        .single();

      if (updateError) {
        console.error('Error updating email address:', updateError);
        // Return original setup even if update fails
        return NextResponse.json({ setup: data });
      }

      return NextResponse.json({ setup: updatedSetup });
    }

    return NextResponse.json({ setup: data });
  } catch (error: any) {
    console.error('Error in POST /api/automatic-imports/setups:', error);
    return NextResponse.json(
      { error: error.message || 'Failed to create import setup' },
      { status: 500 }
    );
  }
}
