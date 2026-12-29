// Database types
export interface Category {
  recordMissing?: boolean;
  revision?: string;
  id: number;
  name: string;
  monthly_amount: number;
  current_balance: number;
  sort_order: number;
  is_system: boolean;
  is_buffer?: boolean; // Income Buffer category - doesn't show in dropdowns but counts in totals
  is_goal?: boolean;
  is_archived?: boolean;
  notes?: string | null;
  // Variable income enhancement fields
  category_type?: 'monthly_expense' | 'accumulation' | 'target_balance';
  priority?: number; // 1-10, 1 is highest priority
  monthly_target?: number;
  annual_target?: number;
  target_balance?: number;
  created_at: string;
  updated_at: string;
}

export interface Account {
  /** Opaque database revision; optional only for legacy clients/fixtures. */
  revision?: string;
  id: number;
  name: string;
  balance: number;
  account_type: 'checking' | 'savings' | 'cash';
  include_in_totals: boolean;
  sort_order: number;
  linked_goal_id?: number | null;
  created_at: string;
  updated_at: string;
}

export interface CreditCard {
  /** Explicitly reviewed carried debt; null/absent means not yet reviewed. */
  carried_debt_balance?: number | null;
  carried_debt_as_of?: string | null;
  /** Opaque database revision; optional only for legacy clients/fixtures. */
  revision?: string;
  id: number;
  name: string;
  credit_limit: number;
  available_credit: number;
  current_balance: number; // What is owed. Pending charges can make it less than credit_limit - available_credit
  /** Balance from last statement; updated at monthly import/reconcile. Used for debt tracking. */
  statement_balance: number | null;
  /** Date of the statement or when statement_balance was last entered. */
  statement_balance_as_of: string | null;
  include_in_totals: boolean;
  sort_order: number;
  created_at: string;
  updated_at: string;
}

export type RentCastPropertyType =
  | 'Single Family'
  | 'Condo'
  | 'Townhouse'
  | 'Manufactured'
  | 'Multi-Family'
  | 'Apartment'
  | 'Land';

export interface NonCashAsset {
  recordMissing?: boolean;
  revision?: string;
  id: number;
  name: string;
  asset_type: 'investment' | 'real_estate' | 'vehicle' | 'art' | 'insurance' | 'collectibles' | 'cryptocurrency' | 'other';
  current_value: number;
  estimated_return_percentage: number;
  address?: string | null; // For real estate assets
  vin?: string | null; // For vehicle assets
  is_rmd_qualified: boolean; // Whether this asset is subject to RMDs (IRA/401K type accounts)
  is_liquid: boolean; // Whether this asset can be easily converted to cash
  rentcast_enabled?: boolean;
  property_type?: RentCastPropertyType | null;
  bedrooms?: number | null;
  bathrooms?: number | null;
  square_footage?: number | null;
  rentcast_last_sync_at?: string | null;
  rentcast_last_error?: string | null;
  /** Which RentCast figure to store as current_value: estimate | low | high */
  rentcast_value_preference?: 'estimate' | 'low' | 'high';
  sort_order: number;
  created_at: string;
  updated_at: string;
}

export interface CreateNonCashAssetRequest {
  name: string;
  asset_type: NonCashAsset['asset_type'];
  current_value?: number;
  estimated_return_percentage?: number;
  address?: string | null;
  vin?: string | null;
  is_rmd_qualified?: boolean;
  is_liquid?: boolean;
  rentcast_enabled?: boolean;
  property_type?: RentCastPropertyType | null;
  bedrooms?: number | null;
  bathrooms?: number | null;
  square_footage?: number | null;
  rentcast_value_preference?: 'estimate' | 'low' | 'high';
  sort_order?: number;
}

export interface UpdateNonCashAssetRequest {
  name?: string;
  asset_type?: NonCashAsset['asset_type'];
  current_value?: number;
  estimated_return_percentage?: number;
  address?: string | null;
  vin?: string | null;
  is_rmd_qualified?: boolean;
  is_liquid?: boolean;
  rentcast_enabled?: boolean;
  property_type?: RentCastPropertyType | null;
  bedrooms?: number | null;
  bathrooms?: number | null;
  square_footage?: number | null;
  rentcast_value_preference?: 'estimate' | 'low' | 'high';
  sort_order?: number;
}

export interface RentCastIntegrationSettingsResponse {
  revision?: string | null;
  account_id?: number;
  integration_type: 'rentcast';
  is_enabled: boolean;
  has_api_key: boolean;
  api_key_hint: string | null;
  config: {
    enforce_monthly_limit: boolean;
    monthly_request_limit: number;
  };
  requests_this_month: number;
  usage_month: string | null;
  monthly_limit_reached: boolean;
  last_sync_at: string | null;
  last_error: string | null;
}

export interface RentCastValuationSummary {
  id: number;
  estimated_value: number;
  price_range_low: number | null;
  price_range_high: number | null;
  subject_property: Record<string, unknown> | null;
  comparables: Record<string, unknown>[] | null;
  fetched_at: string;
}

export interface Loan {
  recordMissing?: boolean;
  revision?: string;
  id: number;
  user_id: string;
  name: string;
  balance: number;
  interest_rate: number | null;
  minimum_payment: number | null;
  payment_due_date: number | null;
  open_date: string | null;
  starting_balance: number | null;
  institution: string | null;
  maturity_date: string | null; // ISO date string - when loan will be fully paid off
  include_in_net_worth: boolean;
  linked_non_cash_asset_id?: number | null; // When this asset is liquidated in forecast, loan is paid off from proceeds
  sort_order: number;
  created_at: string;
  updated_at: string;
}

export interface Transaction {
  revision?: string;
  id: number;
  date: string;
  description: string;
  total_amount: number; // Always positive
  transaction_type: 'income' | 'expense'; // NEW FIELD
  merchant_group_id?: number | null;
  merchant_override_id?: number | null; // User override for merchant assignment
  account_id?: number | null;
  credit_card_id?: number | null;
  is_historical: boolean;
  created_at: string;
  updated_at: string;
}

export interface MerchantGroup {
  id: number;
  user_id: string;
  display_name: string;
  global_merchant_id?: number | null;
  created_at: string;
  updated_at: string;
}

export interface MerchantMapping {
  id: number;
  user_id: string;
  merchant_group_id: number | null;
  pattern: string;
  normalized_pattern: string;
  is_automatic: boolean;
  confidence_score: number;
  created_at: string;
  updated_at: string;
}

export interface MerchantGroupWithStats extends MerchantGroup {
  transaction_count: number;
  total_amount: number;
  unique_patterns: number;
  has_manual_mappings: boolean;
  logo_url?: string | null; // From global merchant if linked
  icon_name?: string | null; // From global merchant if linked
}

export interface Tag {
  id: number;
  user_id: string;
  account_id: number; // References budget_accounts.id
  name: string;
  color?: string | null;
  description?: string | null;
  created_at: string;
  updated_at: string;
}

export interface TagWithStats extends Tag {
  transaction_count: number;
  total_amount: number;
  last_used?: string | null;
}

export interface TransactionTag {
  id: number;
  transaction_id: number;
  tag_id: number;
  created_at: string;
}

export interface TagRule {
  id: number;
  user_id: string;
  account_id: number;
  tag_id: number;
  rule_type: 'category' | 'merchant' | 'description' | 'amount';
  rule_value: string;
  priority: number;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface MerchantCategoryRule {
  id: number;
  user_id: string;
  merchant_group_id: number | null;
  category_id: number;
  confidence_score: number;
  usage_count: number;
  last_used: string;
  pattern: string | null;
  normalized_pattern: string | null;
  created_at: string;
  updated_at: string;
}

export interface TransactionSplit {
  id: number;
  transaction_id: number;
  category_id: number;
  amount: number;
  created_at: string;
}

export interface PendingCheck {
  revision?: string;
  id: number;
  description: string;
  amount: number;
  type: 'expense' | 'income';
  created_at: string;
  updated_at: string;
}

export interface Setting {
  id: number;
  key: string;
  value: string;
  created_at: string;
  updated_at: string;
}

export interface PreTaxDeductionItem {
  id: string; // UUID for client-side management
  name: string;
  type: 'percentage' | 'fixed';
  value: number; // Percentage (e.g., 10 for 10%) or fixed amount per paycheck
}

export type PayFrequency = 'weekly' | 'bi-weekly' | 'semi-monthly' | 'monthly' | 'quarterly' | 'annually';

export interface IncomeStream {
  recordMissing?: boolean;
  revision?: string;
  id: number;
  account_id: number;
  name: string;
  annual_income: number;
  tax_rate: number;
  pay_frequency: PayFrequency;
  include_extra_paychecks: boolean;
  pre_tax_deduction_items: PreTaxDeductionItem[];
  include_in_budget: boolean;
  sort_order: number;
  linked_non_cash_asset_id?: number | null;
  created_at: string;
  updated_at: string;
}

export interface CreateIncomeStreamRequest {
  name: string;
  annual_income: number;
  tax_rate?: number;
  pay_frequency?: PayFrequency;
  include_extra_paychecks?: boolean;
  pre_tax_deduction_items?: PreTaxDeductionItem[];
  include_in_budget?: boolean;
  sort_order?: number;
  linked_non_cash_asset_id?: number | null;
}

export interface UpdateIncomeStreamRequest {
  name?: string;
  annual_income?: number;
  tax_rate?: number;
  pay_frequency?: PayFrequency;
  include_extra_paychecks?: boolean;
  pre_tax_deduction_items?: PreTaxDeductionItem[];
  include_in_budget?: boolean;
  sort_order?: number;
  linked_non_cash_asset_id?: number | null;
}

// API request/response types
export interface CreateCategoryRequest {
  name: string;
  monthly_amount: number;
  current_balance?: number;
  sort_order?: number;
  notes?: string;
  is_system?: boolean;
  is_archived?: boolean;
  category_type?: 'monthly_expense' | 'accumulation' | 'target_balance';
  priority?: number;
  monthly_target?: number;
  annual_target?: number;
  target_balance?: number;
}

export interface UpdateCategoryRequest {
  name?: string;
  monthly_amount?: number;
  current_balance?: number;
  sort_order?: number;
  notes?: string;
  is_system?: boolean;
  is_archived?: boolean;
  category_type?: 'monthly_expense' | 'accumulation' | 'target_balance';
  priority?: number;
  monthly_target?: number;
  annual_target?: number;
  target_balance?: number;
}

export interface CreateAccountRequest {
  name: string;
  balance: number;
  account_type: 'checking' | 'savings' | 'cash';
  include_in_totals?: boolean;
  sort_order?: number;
}

export interface UpdateAccountRequest {
  name?: string;
  balance?: number;
  account_type?: 'checking' | 'savings' | 'cash';
  include_in_totals?: boolean;
  sort_order?: number;
}

export interface CreateCreditCardRequest {
  name: string;
  credit_limit: number;
  available_credit: number;
  statement_balance?: number | null;
  statement_balance_as_of?: string | null;
  include_in_totals?: boolean;
  sort_order?: number;
}

export interface UpdateCreditCardRequest {
  name?: string;
  credit_limit?: number;
  available_credit?: number;
  statement_balance?: number | null;
  statement_balance_as_of?: string | null;
  include_in_totals?: boolean;
  sort_order?: number;
}

export interface SplitInput {
  category_id: number;
  amount: number; // Always positive
  tag_ids?: number[]; // Tags on this part only. Left out, the part keeps the tags it has.
}

export interface CreateTransactionRequest {
  date: string;
  description: string;
  transaction_type?: 'income' | 'expense'; // Optional, defaults to 'expense'
  is_historical?: boolean;
  account_id?: number | null;
  credit_card_id?: number | null;
  tag_ids?: number[]; // Tags on the whole transaction
  splits: SplitInput[];
}

export interface UpdateTransactionRequest {
  date?: string;
  description?: string;
  transaction_type?: 'income' | 'expense'; // NEW FIELD
  merchant_group_id?: number | null;
  merchant_override_id?: number | null; // User override for merchant assignment
  account_id?: number | null;
  credit_card_id?: number | null;
  tag_ids?: number[]; // Tags on the whole transaction
  splits?: SplitInput[];
}

export interface CreatePendingCheckRequest {
  description: string;
  amount: number;
  type?: 'expense' | 'income';
}

export interface UpdatePendingCheckRequest {
  description?: string;
  amount?: number;
  type?: 'expense' | 'income';
}

export interface CreateLoanRequest {
  maturity_date?: string | null;
  name: string;
  balance: number;
  interest_rate?: number;
  minimum_payment?: number;
  payment_due_date?: number;
  open_date?: string;
  starting_balance?: number;
  institution?: string;
  include_in_net_worth?: boolean;
  linked_non_cash_asset_id?: number | null;
}

export interface UpdateLoanRequest {
  maturity_date?: string | null;
  name?: string;
  balance?: number;
  interest_rate?: number;
  minimum_payment?: number;
  payment_due_date?: number;
  open_date?: string;
  starting_balance?: number;
  institution?: string;
  include_in_net_worth?: boolean;
  linked_non_cash_asset_id?: number | null;
}

// View models with joined data
export interface TransactionWithSplits extends Transaction {
  splits: (TransactionSplit & { category_name: string; tags?: Tag[] })[]; // Each with the tags on that part only
  tags?: Tag[]; // Tags on the whole transaction
  merchant_name?: string | null;
  merchant_override_id?: number | null; // User override for merchant assignment
  merchant_logo_url?: string | null; // From global merchant if linked
  merchant_icon_name?: string | null; // From global merchant if linked
  account_name?: string | null;
  credit_card_name?: string | null;
}

export interface DuplicateTransaction {
  id: number;
  date: string;
  description: string;
  total_amount: number;
  transaction_type: 'income' | 'expense';
  merchant_group_id: number | null;
  merchant_name?: string | null;
  is_historical: boolean;
  account_id: number | null;
  credit_card_id: number | null;
  created_at: string;
  splits: Array<{
    id: number;
    category_id: number;
    amount: number;
    category_name: string;
  }>;
}

export interface DuplicateGroup {
  amount: number;
  transactions: DuplicateTransaction[];
  isReviewed?: boolean; // Optional, for UI state
}

export interface MergeTransactionRequest {
  baseTransactionId: number;
  transactionsToMerge: number[];
  mergeData: {
    date: string; // Selected date
    description: string; // Selected description
    merchant_group_id: number | null;
    is_historical: boolean;
    transaction_type: 'income' | 'expense';
    splits: SplitInput[];
  };
}

// Dashboard summary
export interface DashboardSummary {
  total_monies: number;
  total_envelopes: number;
  buffer_balance: number;
  total_credit_card_balances: number;
  total_pending_checks: number;
  current_savings: number;
  has_negative_envelopes: boolean;
  monthly_net_income: number;
  total_monthly_budget: number;
}

// Goals
export type GoalPurpose = 'purchase' | 'reserve' | 'retirement' | 'debt';

export interface Goal {
  recordMissing?: boolean;
  revision?: string;
  id: number;
  user_id: string;
  name: string;
  target_amount: number; // For debt-paydown: starting debt amount (from credit card/loan balance at creation)
  target_date: string | null; // ISO date string or null
  goal_type: 'envelope' | 'account-linked' | 'debt-paydown' | 'asset-linked';
  purpose?: GoalPurpose | null; // Null preserves the original goal semantics.
  funding_category_id?: number | null; // Optional payment envelope, never debt progress.
  linked_non_cash_asset_id?: number | null;
  monthly_contribution: number;
  linked_account_id: number | null;
  linked_category_id: number | null;
  linked_credit_card_id: number | null; // For debt-paydown goals (credit cards)
  linked_loan_id: number | null; // For debt-paydown goals (loans)
  status: 'active' | 'completed' | 'overdue' | 'paused';
  sort_order: number;
  notes: string | null;
  created_at: string;
  updated_at: string;
  
  // Computed fields (not in DB)
  current_balance?: number; // Envelope: leftover + categorized spending. Debt-paydown: remaining card/loan balance.
  envelope_leftover?: number | null; // Envelope only: money still in the category
  categorized_spending?: number | null; // Envelope only: transactions still in the category
  progress_percentage?: number; // For debt-paydown: (target_amount - current_balance) / target_amount * 100
  remaining_amount?: number; // For debt-paydown: current_balance (how much debt is left to pay)
  months_remaining?: number | null;
  required_monthly_contribution?: number;
  projected_completion_date?: string | null;
  is_on_track?: boolean;
}

export interface GoalWithDetails extends Goal {
  funding_category?: Category | null;
  linked_non_cash_asset?: NonCashAsset | null;
  linked_account?: Account | null;
  linked_category?: Category | null;
  linked_credit_card?: CreditCard | null; // For debt-paydown goals (credit cards)
  linked_loan?: Loan | null; // For debt-paydown goals (loans)
}

export interface CreateGoalRequest {
  creation_key?: string;
  name: string;
  target_amount?: number; // For debt-paydown: captured automatically from credit card/loan balance at creation
  target_date?: string | null;
  goal_type: Goal['goal_type'];
  purpose?: GoalPurpose;
  funding_category_id?: number | null;
  create_funding_envelope?: boolean;
  linked_non_cash_asset_id?: number | null;
  monthly_contribution: number;
  linked_account_id?: number | null;
  linked_category_id?: number | null; // For envelope goals (auto-created)
  linked_credit_card_id?: number | null; // For debt-paydown (credit cards)
  linked_loan_id?: number | null; // For debt-paydown (loans)
  starting_balance?: number; // For envelope goals
  notes?: string | null;
  // Fields for creating a new account (for account-linked goals)
  new_account_name?: string;
  new_account_type?: 'checking' | 'savings' | 'cash';
  new_account_balance?: number;
}

export interface UpdateGoalRequest {
  funding_category_id?: number | null;
  name?: string;
  target_amount?: number;
  target_date?: string | null;
  monthly_contribution?: number;
  status?: 'active' | 'completed' | 'overdue' | 'paused';
  notes?: string | null;
  sort_order?: number;
  linked_account_id?: number | null;
}

export interface GoalProgress {
  progress_percentage: number;
  remaining_amount: number;
  months_remaining: number | null;
  required_monthly_contribution: number;
  projected_completion_date: string | null;
  is_on_track: boolean;
}


