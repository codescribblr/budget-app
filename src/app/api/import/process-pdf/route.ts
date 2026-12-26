import { NextResponse } from 'next/server';
import { parsePDFFile } from '@/lib/pdf-parser';
import { checkWriteAccess } from '@/lib/api-helpers';
import { FILE_LIMIT } from '@/lib/import/files/formats';

export async function POST(request: Request) {
  // Suppress Buffer deprecation warning from pdf-parse library dependencies
  // The warning comes from pdf.js (a dependency of pdf-parse) and is harmless
  const warningListener = (warning: Error & { code?: string }) => {
    if (warning.name === 'DeprecationWarning' && 
        (warning.message?.includes('Buffer() is deprecated') || warning.code === 'DEP0005')) {
      return; // Suppress Buffer deprecation warnings
    }
  };
  process.on('warning', warningListener);

  try {
    const accessCheck = await checkWriteAccess();
    if (accessCheck) return accessCheck;

    const formData = await request.formData().catch(() => null);
    const file = formData?.get('file');
    
    if (!(file instanceof File)) {
      return NextResponse.json(
        { error: 'No file provided' },
        { status: 400 }
      );
    }
    if (file.size > FILE_LIMIT) {
      return NextResponse.json({ error: 'That PDF is larger than 15 MB. Try a shorter date range.' }, { status: 413 });
    }

    // The contents decide. Phones often send a PDF with no extension or type.
    if (!new TextDecoder('latin1').decode(await file.slice(0, 1024).arrayBuffer()).includes('%PDF-')) {
      return NextResponse.json(
        { error: 'That file isn’t a PDF. Try downloading it again.' },
        { status: 400 }
      );
    }

    // Parse PDF
    const result = await parsePDFFile(file);

    if (!result.success) {
      return NextResponse.json(
        { 
          error: result.error || 'We couldn’t read that PDF.',
          problem: result.problem,
        },
        { status: 400 }
      );
    }

    return NextResponse.json({
      transactions: result.transactions,
      account: result.account,
      balanced: result.balanced ?? null,
      success: true,
      parsedCount: result.transactions.length,
    });
  } catch (error: any) {
    console.error('Error processing PDF:', error);
    return NextResponse.json(
      { 
        error: 'We couldn’t read that PDF. If your bank offers a CSV or QuickBooks download, use that instead.',
      },
      { status: 500 }
    );
  } finally {
    // Remove warning listener
    process.removeListener('warning', warningListener);
  }
}


