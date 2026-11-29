/**
 * API to CSV Converter
 * Converts API transaction data to virtual CSV format
 * for use with the existing CSV mapping system
 */

export interface ApiTransaction {
  transaction_date: string;
  description: string;
  amount: number;
  original_data: any; // Original API response
}

/**
 * Convert API transactions to virtual CSV format
 * Creates a CSV structure: Date, Amount (signed), Description
 * This allows API imports to use the same mapping UI as CSV imports
 */
export function convertApiTransactionsToVirtualCSV(
  transactions: ApiTransaction[],
  sourceType: string
): {
  csvData: string[][];
  fingerprint: string;
} {
  if (transactions.length === 0) {
    return {
      csvData: [['Date', 'Amount', 'Description', 'Status']],
      fingerprint: `api-${sourceType}-empty`,
    };
  }

  // Create CSV structure: Date, Amount (signed), Description, Status
  // Include Status column for API imports
  const csvData: string[][] = [
    ['Date', 'Amount', 'Description', 'Status'], // Header row
    ...transactions.map(t => {
      // Extract original signed amount from original_data if available
      // Otherwise use the amount field (which is already absolute)
      let signedAmount: string;
      let status: string = '';
      
      if (t.original_data) {
        // Try to get original signed amount and status from API response
        const originalData = typeof t.original_data === 'string' 
          ? JSON.parse(t.original_data) 
          : t.original_data;
        
        if (originalData.amount !== undefined) {
          signedAmount = originalData.amount.toString();
        } else {
          // Fallback: reconstruct signed amount from transaction_type
          // This is less ideal but works if original_data doesn't have amount
          const sign = t.original_data.transaction_type === 'income' ? '+' : '-';
          signedAmount = `${sign}${Math.abs(t.amount)}`;
        }
        
        // Extract status if available
        if (originalData.status !== undefined) {
          status = originalData.status.toString();
        }
      } else {
        // Fallback: reconstruct signed amount
        // We can't determine sign without original_data, so default to positive
        signedAmount = t.amount.toString();
      }

      return [
        t.transaction_date,
        signedAmount,
        t.description,
        status, // Status column for filtering pending transactions
      ];
    }),
  ];

  // Generate fingerprint based on source type and structure
  // This allows templates to be matched for the same API source
  const fingerprint = `api-${sourceType}-standard`;

  return { csvData, fingerprint };
}
