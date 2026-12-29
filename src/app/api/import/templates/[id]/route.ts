import { getActiveAccountId } from "@/lib/account-context";
import { rowPrecondition, staleRowResponse, optionalDeleteBody } from "@/lib/row-precondition";
import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import type { CSVImportTemplate, ColumnMapping } from '@/lib/mapping-templates';

/**
 * GET /api/import/templates/[id]
 * One saved template. The import review page shows its name.
 */
export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const supabase = await createClient();
    const { data: { user }, error: authError } = await supabase.auth.getUser();
    if (authError || !user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    const templateId = Number((await params).id), budgetId = await getActiveAccountId();
    if (!Number.isSafeInteger(templateId) || !budgetId) return NextResponse.json({ error: 'Invalid template ID' }, { status: 400 });
    const { data, error } = await supabase.from('csv_import_templates').select('*').eq('id', templateId).eq('user_id', user.id).eq('account_id', budgetId).maybeSingle();
    if (error) throw error;
    return data ? NextResponse.json(data) : NextResponse.json({ error: 'Template not found' }, { status: 404 });
  } catch (error) {
    console.error('Error loading template:', error);
    return NextResponse.json({ error: 'Failed to load template' }, { status: 500 });
  }
}

/**
 * PUT /api/import/templates/[id]
 * Update a CSV import template
 */
export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const supabase = await createClient();
    const { data: { user }, error: authError } = await supabase.auth.getUser();

    if (authError || !user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { checkWriteAccess } = await import('@/lib/api-helpers');
    const accessCheck = await checkWriteAccess();
    if (accessCheck) return accessCheck;

    const { id } = await params;
    const templateId = parseInt(id);

    if (isNaN(templateId)) {
      return NextResponse.json({ error: 'Invalid template ID' }, { status: 400 });
    }

    const body = await request.json() as { templateName?: string; mapping?: ColumnMapping; expectedRevision?: string; expectedBudgetId?: number };
    const { templateName, mapping } = body;
    const budgetId=await getActiveAccountId();
    const guard=rowPrecondition(body,budgetId);if(guard.response)return guard.response;

    // Verify template belongs to user
    const { data: existingTemplate, error: fetchError } = await supabase
      .from('csv_import_templates')
      .select('id')
      .eq('id', templateId)
      .eq('account_id', budgetId)
      .eq('user_id', user.id)
      .single();

    if (fetchError || !existingTemplate) {
      return NextResponse.json({ error: 'Template not found' }, { status: 404 });
    }

    // Build update object
    const updateData: any = {};
    if (templateName !== undefined) {
      updateData.template_name = templateName;
    }
    if (mapping) {
      updateData.date_column = mapping.dateColumn;
      updateData.amount_column = mapping.amountColumn;
      updateData.description_column = mapping.descriptionColumn;
      updateData.debit_column = mapping.debitColumn;
      updateData.credit_column = mapping.creditColumn;
      updateData.transaction_type_column = mapping.transactionTypeColumn;
      updateData.status_column = mapping.statusColumn;
      updateData.amount_sign_convention = mapping.amountSignConvention || 'positive_is_expense';
      updateData.date_format = mapping.dateFormat;
      updateData.has_headers = mapping.hasHeaders;
      updateData.skip_rows = mapping.skipRows || 0;
    }
    updateData.last_used = new Date().toISOString();

    let query=supabase.from('csv_import_templates').update(updateData).eq('id',templateId).eq('user_id',user.id).eq('account_id',budgetId);
    if(guard.revision)query=query.eq('revision',guard.revision);
    const {data:updated,error}=await query.select().maybeSingle();
    if(!error && !updated && guard.revision)return staleRowResponse();

    if (error) throw error;

    return NextResponse.json(updated);
  } catch (error: any) {
    console.error('Error updating template:', error);
    return NextResponse.json(
      { error: 'Failed to update template', message: error.message },
      { status: 500 }
    );
  }
}

/**
 * DELETE /api/import/templates/[id]
 * Delete a CSV import template
 */
export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const supabase = await createClient();
    const { data: { user }, error: authError } = await supabase.auth.getUser();

    if (authError || !user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { checkWriteAccess } = await import('@/lib/api-helpers');
    const accessCheck = await checkWriteAccess();
    if (accessCheck) return accessCheck;

    const { id } = await params;
    const templateId = parseInt(id);

    if (isNaN(templateId)) {
      return NextResponse.json({ error: 'Invalid template ID' }, { status: 400 });
    }

    const budgetId=await getActiveAccountId();
    const guard=rowPrecondition(await optionalDeleteBody(request),budgetId);if(guard.response)return guard.response;
    let query=supabase.from('csv_import_templates').delete().eq('id',templateId).eq('user_id',user.id).eq('account_id',budgetId);
    if(guard.revision)query=query.eq('revision',guard.revision);
    const {data:removed,error}=await query.select('id');
    if(!error && !removed?.length && guard.revision)return staleRowResponse();

    if (error) throw error;

    return NextResponse.json({ success: true });
  } catch (error: any) {
    console.error('Error deleting template:', error);
    return NextResponse.json(
      { error: 'Failed to delete template', message: error.message },
      { status: 500 }
    );
  }
}


