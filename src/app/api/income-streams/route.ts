import { NextRequest, NextResponse } from 'next/server';
import { getAllIncomeStreams, createIncomeStream } from '@/lib/supabase-queries';
import { checkInBudget, checkWriteAccess } from '@/lib/api-helpers';
import type { CreateIncomeStreamRequest } from '@/lib/types';

export async function GET() {
  try {
    const streams = await getAllIncomeStreams();
    return NextResponse.json(streams);
  } catch (error: any) {
    console.error('Error fetching income streams:', error);
    if (error.message === 'Unauthorized') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    if (error.message === 'No budget is open') {
      return NextResponse.json({ error: 'No budget is open. Choose a budget first.' }, { status: 400 });
    }
    return NextResponse.json({ error: error.message || 'Failed to fetch income streams' }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const accessCheck = await checkWriteAccess();
    if (accessCheck) return accessCheck;

    const body = (await request.json()) as CreateIncomeStreamRequest;
    const elsewhere = await checkInBudget({ non_cash_assets: [body.linked_non_cash_asset_id] });
    if (elsewhere) return elsewhere;
    const stream = await createIncomeStream(body);
    return NextResponse.json(stream, { status: 201 });
  } catch (error: any) {
    console.error('Error creating income stream:', error);
    if (error.message === 'Unauthorized') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    return NextResponse.json({ error: error.message || 'Failed to create income stream' }, { status: 500 });
  }
}
