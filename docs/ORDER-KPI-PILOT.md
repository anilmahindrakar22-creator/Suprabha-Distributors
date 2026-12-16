# Orders KPI pilot

The pilot starts on 16 December 2026 at 00:00 IST, assuming the office opens that day. The query selects new, unarchived real orders from that cutoff and excludes the audited test-order archives. Keep test activity in acceptance. If the office is closed on 16 December, use the next working day's cutoff in the report SQL before collecting the baseline.

## New daily measures

- **Order fill rate:** the share of requested lines packed in full, plus the average percentage packed per line. Each line has equal weight because units differ. Orders packed in full use only orders with a complete, consistent packing record; missing records appear separately. These use the same evidence as stock shortages.
- **Dispatched the same day:** the share of orders with a recorded first dispatch that were placed and first dispatched on the same India calendar day.
- **Orders per day:** non-cancelled cohort orders placed and first dispatched on each of the last 14 India days, ending today and starting no earlier than the pilot. Empty days show zero.
- **Corrections by step:** each corrected order counts once, at its first recorded correcting step. Tally corrections and corrections established only by a review are counted under Billing review; edits without a recorded step use Step not recorded.

## Targets

Owner decision, 15 December 2026: lines packed in full at least 95%, same-day dispatch at least 70%, corrections at most 5% of reviewed orders, and Tally verified at least 95%. Status needs a minimum sample of 10 in the measure's denominator (lines for fill, orders for the others). Smaller samples are too early to judge; missing rates have no status. Targets live in code and changing them needs a release.

## Run the report

From this checkout, use PowerShell 7.4 or later and Node.js 24. The connection below uses the office PostgreSQL client and production certificate. Enter the database owner password at the private PostgreSQL prompt.

~~~powershell
$psql = Join-Path $env:LOCALAPPDATA 'Programs/PostgreSQL/17-portable/pgsql/bin/psql.exe'
$ca = (Join-Path $env:USERPROFILE 'StockFlowBackups/tools/prod-ca-2021.crt').Replace('\', '/')
$connection = "host=aws-0-ap-northeast-1.pooler.supabase.com port=5432 dbname=postgres user=postgres.aormuidjbdqruglmyseh sslmode=verify-full sslrootcert='$ca' client_encoding=UTF8"
& $psql -XqAt -W -v ON_ERROR_STOP=1 -d $connection -f supabase/scripts/order-kpi-pilot.sql | node scripts/order-kpi-pilot.mjs
~~~

For independent review, Accounts and Operations can supply a private JSON file mapping order numbers to "clear" or "corrected" as the argument after the script name. Use "clear" only after an actual review. Keep the input stream and review file outside Git. The resulting report has aggregate counts and stock item names, without customer names, invoice references or order numbers. Retain report copies in the existing private verification directory.

## How to read it

First-dispatch speed bands count elapsed time from placement to the first recorded dispatch: Under 4 hours (< 4 h), 4 to 24 hours (4 h to < 24 h), 1 to 2 days (24 h to < 48 h), and Over 2 days (>= 48 h). All four counts are shown and sum to the dispatched sample; orders missing dispatch evidence are reported separately.

| Measure | Source and action |
| --- | --- |
| Order-to-first-dispatch | Existing order creation and first actual dispatch transition. Median and p90 use elapsed hours. Overnight counts cross an IST date boundary. Operations reviews long waits. |
| Handoff waiting | First packing, approval, Tally billing and dispatch audit events. Approval recorded at or before packing means the order is ready for billing at pack time and has no observed post-pack approval wait. Challan billing is counted separately from standard billing handoffs. |
| Open-order ageing | Current pre-dispatch status and time since the latest entry into it. Dispatched orders are out of the dispatch queue. Missing entry evidence is shown separately. |
| Rework | Confirmed post-confirmation quantity edits, Tally correction audit events, and reviewed corrections. Report the reviewed-order denominator, count known audited corrections as reviewed, and keep unreviewed orders visible. Pricing corrections require the existing review process when the audit alone cannot establish a correction. |
| Stock shortage | The complete fulfilment quantity decision immediately before the first Packed transition, compared with the order quantities at that decision. If a later edit exists, use its original quantities as evidence. Missing or inconsistent evidence stays out of the rate denominator. The item list counts affected orders per SKU. |
| Tally verification | The app's invoice and line reconciliation rules applied to the latest Tally snapshot. Separate pending, stale, unmatched, ambiguous and customer-mismatch results. Identity-verified invoices with line differences remain visible as exceptions. |

Check the report after five working days. Pick one bottleneck to address and record when the change starts. Compare after ten working days using counts, rates and open orders. Read the rework rate alongside its review coverage and aim to review every order when the pilot volume is small. The handoff chart stays gated until at least 30 real orders have complete standard workflow evidence. The report uses a read-only database transaction.

Run the focused verification with:

~~~powershell
node --test scripts/order-kpi-pilot.test.mjs
~~~
# Balance orders

Fill rate measures the original requested quantities: a short pack remains a miss even after the parent is trimmed. Linked balance orders are excluded from order counts, daily volumes, speed, handoffs, open ageing, packing evidence and corrections. The original order retains its normal clock. Each balance order's own Tally invoice is still verified. “Balances waiting for stock” counts confirmed, unarchived balances in the pilot cohort with nothing packed, and shows the oldest age in whole days. The pilot runner uses the shared report function for these exclusions.
