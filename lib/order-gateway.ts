import type { OrderCommand } from './order-types';
import { supabaseFunctionRegion } from './supabase-region';
import type { EconomicAction } from './instrument-economics-types';

export type GatewayAction =
  | 'get_order_kpi_report'
  | 'get_growth'
  | 'get_growth_labs'
  | 'get_growth_margin'
  | 'get_growth_margin_detail'
  | 'get_growth_billed_below'
  | 'get_growth_brands'
  | 'get_growth_lab_months'
  | 'get_growth_lab_tiers'
  | 'get_growth_cohorts'
  | 'get_growth_period'
  | 'get_growth_lab_months_period'
  | 'get_growth_labs_period'
  | 'get_growth_margin_period'
  | 'get_growth_brands_period'
  | 'get_growth_account'
  | 'get_growth_stopped_items'
  | 'set_item_kind'
  | 'set_item_demand_estimate'
  | 'get_growth_inbox'
  | 'decide_growth_card'
  | 'get_power_map'
  | 'set_influence'
  | 'end_influence'
  | 'supplier_options'
  | 'create_purchase_orders'
  | 'list_purchase_orders'
  | 'mark_purchase_order_shared'
  | 'request_po_quantity_correction'
  | 'decide_po_quantity_correction'
  | 'confirm_purchase_order_supplier'
  | 'list_po_corrections'
  | 'receive_purchase_order'
  | 'get_tally_receipts'
  | 'get_unlinked_receipts'
  | 'get_letterhead_ids'
  | 'set_letterhead_ids'
  | 'get_letterhead'
  | 'set_letterhead'
  | 'get_letterhead_extras'
  | 'set_letterhead_extras'
  | 'get_tally_receipt_counts'
  | 'receive_from_tally'
  | 'cancel_purchase_order'
  | 'create_customer'
  | 'record_style_observation'
  | 'set_style_override'
  | 'set_assessment'
  | 'erase_contact'
  | 'add_contact'
  | 'update_contact'
  | 'remove_contact'
  | 'get_accounts'
  | 'create_territory'
  | 'assign_account'
  | 'set_location'
  | 'check_in'
  | 'record_lab_size'
  | 'record_lab_mix'
  | 'record_lab_profile'
  | 'add_lab_special_test'
  | 'confirm_lab_mix'
  | 'set_lab_mix_policy'
  | 'log_visit'
  | 'set_class_policy'
  | 'get_instrument_economics'
  | 'get_sales_coverage'
  | 'get_link_suggestions'
  | 'get_data_checks'
  | 'get_data_speed_report'
  | 'get_go_live'
  | 'get_go_live_daily'
  | 'record_usage'
  | 'get_usage_summary'
  | 'acknowledge_economic_exceptions'
  | 'exclude_accounting_only_sale'
  | 'exclude_errored_voucher'
  | 'get_economic_source_lines'
  | 'get_economic_products'
  | 'get_economic_cost_review'
  | 'get_economic_line_refs'
  | 'get_economic_exceptions'
  | 'get_wallet_workspace'
  | 'get_wallet_account'
  | 'record_wallet_snapshot'
  | 'verify_wallet_snapshot'
  | 'set_wallet_policy'
  | 'get_wallet_diagnoses'
  | 'get_account_opportunities'
  | 'get_account_signals'
  | 'get_opportunity_outcomes'
  | 'open_opportunity'
  | 'record_constraint'
  | 'close_opportunity'
  | 'get_actions_due'
  | 'get_contract_windows'
  | 'instrument_windows'
  | 'instrument_lab'
  | 'instrument_save'
  | 'instrument_set_step'
  | 'instrument_signals'
  | 'instrument_resolve_signal'
  | 'instrument_item_areas'
  | 'instrument_set_item_area'
  | 'get_today'
  | 'get_customer_tiers'
  | 'get_map_pins'
  | 'get_not_on_map'
  | 'get_pin_labs'
  | 'get_customer_sheet'
  | 'get_prospects'
  | 'get_brand_mapping'
  | 'set_group_brand'
  | 'set_group_area'
  | 'set_item_brand'
  | 'set_equipment_area'
  | 'add_brand'
  | 'get_opportunity_actions'
  | 'get_action_owners'
  | 'create_action'
  | 'close_action'
  | 'get_my_actions'
  | 'get_week_visits'
  | 'close_my_action'
  | 'confirm_customer_links'
  | 'recover_economic_command'
  | EconomicAction
  | 'session'
  | 'get_requirements'
  | 'get_requirement_orders'
  | 'get_stock_alerts'
  | 'bootstrap'
  | 'get_catalog'
  | 'get_customers'
  | 'get_tally_recent_products'
  | 'get_order_summary'
  | 'list_orders'
  | 'get_order_events'
  | 'get_order_details'
  | 'get_order_pricing'
  | 'submit_order_pricing'
  | 'apply_governed_order_pricing'
  | 'approve_price_exception'
  | 'reject_price_exception'
  | 'list_price_contracts'
  | 'create_price_contract'
  | 'approve_price_contract'
  | 'reject_price_contract'
  | 'list_pricing_policies'
  | 'create_pricing_policy'
  | 'list_standard_item_prices'
  | 'set_standard_item_price'
  | 'get_customer_price_book'
  | 'preview_customer_prices'
  | 'preview_customer_group_margin'
  | 'get_product_price_impact'
  | 'apply_price_book'
  | 'approve_customer_price_book'
  | 'approve_customer_group_margin'
  | 'apply_product_price_impact'
  | 'recover_order_submission'
  | 'list_users'
  | 'list_assignable_users'
  | 'upsert_user'
  | 'get_service_workspace'
  | 'create_service_ticket'
  | 'resolve_service_ticket'
  | 'record_billing_review'
  | 'add_order_note'
  | 'set_order_assignee'
  | 'save_fulfilment'
  | 'edit_order'
  | 'save_dispatch'
  | 'confirm_delivery'
  | 'list_product_requests'
  | 'create_product_request'
  | 'review_product_request'
  | OrderCommand['action'];

export class OrderGatewayError extends Error {
  constructor(
    message: string,
    public readonly status: number,
  ) {
    super(message);
  }
}

function requiredEnvironment(name: string): string {
  const value = process.env[name];
  if (!value) throw new OrderGatewayError('Order service is not configured', 503);
  return value;
}

export async function callOrderGateway<T>(
  actorEmail: string,
  action: GatewayAction,
  payload: Record<string, unknown> = {},
  timeoutMs?: number,
): Promise<T> {
  const url = requiredEnvironment('SUPABASE_URL');
  const gatewayKey = requiredEnvironment('STOCKFLOW_ORDER_GATEWAY_KEY');

  const response = await fetch(`${url}/functions/v1/stockflow-orders`, {
    method: 'POST',
    cache: 'no-store',
    // A timeout is an unknown mutation outcome, never permission to resubmit
    // with a new idempotency key. Existing API recovery paths resolve it.
    signal: AbortSignal.timeout(timeoutMs ?? 30_000),
    headers: {
      'content-type': 'application/json',
      'x-order-gateway-key': gatewayKey,
      'x-region': supabaseFunctionRegion(),
    },
    body: JSON.stringify({
      actorEmail,
      action,
      payload,
    }),
  });

  const result = (await response.json()) as T | { message?: string; code?: string };
  if (response.ok) return result as T;

  const failure = result as { message?: string; code?: string };
  const message = failure.message || 'Order service request failed';
  const status =
    failure.code === '42501' || failure.code === 'PT403'
      ? 403
      : failure.code === '40001' || failure.code === 'PT409'
        ? 409
        : failure.code === '22023'
          ? 400
          : failure.code === '54000'
            ? 429
            : response.status >= 500
              ? 502
              : 400;
  throw new OrderGatewayError(message, status);
}
