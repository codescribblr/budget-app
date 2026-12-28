import { guardedTransactionUpdate, refusedResponse } from "@/lib/guarded-transaction-route";
import { NextRequest, NextResponse } from 'next/server';
import { getTransactionById } from '@/lib/supabase-queries';
import { updateTransaction, deleteTransaction } from '@/lib/save-transaction';
import { checkWriteAccess } from '@/lib/api-helpers';
import type { UpdateTransactionRequest } from '@/lib/types';

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const transactionId = parseInt(id);
    
    if (isNaN(transactionId)) {
      return NextResponse.json({ error: 'Invalid transaction ID' }, { status: 400 });
    }
    
    const transaction = await getTransactionById(transactionId);

    if (!transaction) {
      return NextResponse.json({ error: 'Transaction not found' }, { status: 404 });
    }

    return NextResponse.json(transaction);
  } catch (error: any) {
    console.error('Error fetching transaction:', error);
    if (error.message === 'Unauthorized') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    return NextResponse.json({ error: 'Failed to fetch transaction' }, { status: 500 });
  }
}

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const transactionId = parseInt(id);
    
    if (isNaN(transactionId)) {
      return NextResponse.json({ error: 'Invalid transaction ID' }, { status: 400 });
    }

    const accessCheck = await checkWriteAccess();
    if (accessCheck) return accessCheck;
    
    const body = (await request.json()) as UpdateTransactionRequest;
    const guarded = await guardedTransactionUpdate(transactionId, body);
    if (guarded) return guarded;
    const transaction = await updateTransaction(transactionId, body);

    if (!transaction) {
      return NextResponse.json({ error: 'Transaction not found' }, { status: 404 });
    }

    return NextResponse.json(transaction);
  } catch (error: any) {
    const refused = refusedResponse(error);
    if (refused) return refused;
    console.error('Error updating transaction:', error);
    if (error.message === 'Unauthorized') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    return NextResponse.json({ error: 'Failed to update transaction' }, { status: 500 });
  }
}

export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const transactionId = parseInt(id);
    
    if (isNaN(transactionId)) {
      return NextResponse.json({ error: 'Invalid transaction ID' }, { status: 400 });
    }

    const accessCheck = await checkWriteAccess();
    if (accessCheck) return accessCheck;
    
    const raw = await request.text();
    if (raw) { const guarded = await guardedTransactionUpdate(transactionId, JSON.parse(raw), true); if (guarded) return guarded; }
    await deleteTransaction(transactionId);
    return NextResponse.json({ success: true });
  } catch (error: any) {
    const refused = refusedResponse(error);
    if (refused) return refused;
    console.error('Error deleting transaction:', error);
    if (error.message === 'Unauthorized') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    return NextResponse.json({ error: 'Failed to delete transaction' }, { status: 500 });
  }
}

