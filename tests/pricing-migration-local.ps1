param([switch]$StrictHistory, [switch]$DeploymentOrder)
$ErrorActionPreference = 'Stop'
if ($StrictHistory -and $DeploymentOrder) { throw 'Choose either StrictHistory or DeploymentOrder' }

$repository = Split-Path $PSScriptRoot -Parent
$migrationSource = Join-Path $repository 'supabase/migrations'
$temporaryRoot = [IO.Path]::GetFullPath([IO.Path]::GetTempPath())
$work = Join-Path $temporaryRoot "stockflow-migrations-$([guid]::NewGuid().ToString('N'))"
$database = "stockflow_test_$([guid]::NewGuid().ToString('N').Substring(0,16))"
$deferredMigration = '20260902093349_idempotent_remaining_mutations.sql'
$databaseCreated = $false
$serverStartedByScript = $false

function Resolve-PostgresProgram([string]$Name) {
  $command = Get-Command $Name -ErrorAction SilentlyContinue
  if ($command) { return $command.Source }
  $candidateBins = @($env:STOCKFLOW_POSTGRES_BIN)
  if ($env:LOCALAPPDATA) {
    $candidateBins += Join-Path $env:LOCALAPPDATA 'Programs\PostgreSQL\17-portable\pgsql\bin'
  }
  $candidateBins += @(
    (Join-Path (Split-Path $repository -Parent) 'stockflow-phase3-local-tools\postgres17-portable\pgsql\bin'),
    (Join-Path (Split-Path $repository -Parent) 'stockflow-phase3-local-tools\postgres17\bin'),
    (Join-Path (Split-Path $repository -Parent) 'stockflow-phase3-local-tools\postgres15-portable\pgsql\bin')
  )
  $candidateBins = $candidateBins | Where-Object { $_ -and (Test-Path $_) }
  foreach ($bin in $candidateBins) {
    $program = Join-Path $bin "$Name.exe"
    if (Test-Path $program) { return $program }
  }
  throw "PostgreSQL $Name was not found. Install PostgreSQL or set STOCKFLOW_POSTGRES_BIN to its bin directory."
}

$createdbProgram = Resolve-PostgresProgram 'createdb'
$psqlProgram = Resolve-PostgresProgram 'psql'
$dropdbProgram = Resolve-PostgresProgram 'dropdb'
$pgIsReadyProgram = Resolve-PostgresProgram 'pg_isready'
$databaseUser = if ($env:STOCKFLOW_POSTGRES_USER) { $env:STOCKFLOW_POSTGRES_USER } else { 'postgres' }

function Invoke-DatabaseCommand([string]$Program, [string[]]$Arguments) {
  # Windows PowerShell treats native stderr NOTICE output as an ErrorRecord.
  # Keep PostgreSQL's exit code authoritative while retaining those diagnostics.
  $previousErrorActionPreference = $ErrorActionPreference
  try {
    $ErrorActionPreference = 'Continue'
    & $Program @Arguments
    $databaseCommandExitCode = $LASTEXITCODE
  } finally {
    $ErrorActionPreference = $previousErrorActionPreference
  }
  if ($databaseCommandExitCode -ne 0) { throw "$Program failed with exit code $databaseCommandExitCode" }
}

try {
  New-Item -ItemType Directory -Path $work | Out-Null
  & $pgIsReadyProgram -q
  if ($LASTEXITCODE -ne 0) {
    $pgCtlProgram = Resolve-PostgresProgram 'pg_ctl'
    $portableRoot = Split-Path (Split-Path (Split-Path $createdbProgram -Parent) -Parent) -Parent
    $dataCandidates = @(
      $env:STOCKFLOW_POSTGRES_DATA,
      (Join-Path $portableRoot 'data'),
      (Join-Path (Split-Path $repository -Parent) 'stockflow-phase3-local-tools\postgres-data'),
      (Join-Path (Split-Path $repository -Parent) 'stockflow-phase3-local-tools\postgres15-data')
    ) | Where-Object { $_ -and (Test-Path (Join-Path $_ 'PG_VERSION')) }
    $postgresData = $dataCandidates | Select-Object -First 1
    if (-not $postgresData) { throw 'A PostgreSQL server is not running and no initialized portable data directory was found. Set STOCKFLOW_POSTGRES_DATA.' }
    & $pgCtlProgram -D $postgresData status *> $null
    $serverRunning = $LASTEXITCODE -eq 0
    if (-not $serverRunning) {
    if ($IsWindows) {
      # pg_ctl's detached server inherits native pipeline handles on Windows.
      # Wait for pg_ctl itself, not an output pipe kept open by postgres.
      $startArguments = @('-D', ('"' + $postgresData + '"'), '-l', ('"' + (Join-Path $work 'postgres.log') + '"'), '-w', '-t', '600', 'start')
      $starter = Start-Process -FilePath $pgCtlProgram -ArgumentList $startArguments -WindowStyle Hidden -PassThru
      if (-not $starter.WaitForExit(600000)) { throw 'PostgreSQL startup timed out after 600 seconds' }
      if ($starter.ExitCode -ne 0) { throw "PostgreSQL startup failed with exit code $($starter.ExitCode)" }
    } else {
      Invoke-DatabaseCommand $pgCtlProgram @('-D',$postgresData,'-l',(Join-Path $work 'postgres.log'),'-w','-t','600','start')
    }
      $serverStartedByScript = $true
    }
    $readyDeadline = [DateTime]::UtcNow.AddSeconds(600)
    $waitingMessagePrinted = $false
    while ($true) {
      & $pgIsReadyProgram -q
      if ($LASTEXITCODE -eq 0) { break }
      if (-not $waitingMessagePrinted) { Write-Output 'Waiting for PostgreSQL recovery...'; $waitingMessagePrinted = $true }
      if ([DateTime]::UtcNow -ge $readyDeadline) { throw 'PostgreSQL was still not ready after 600 seconds.' }
      Start-Sleep -Seconds 5
    }
  }
  Copy-Item (Join-Path $migrationSource '*.sql') -Destination $work

  # Windows PostgreSQL can preserve CR characters in stored function bodies.
  # Historical migrations compare those bodies as text, so normalize only the
  # disposable replay copy before each comparison. Production files are unchanged.
  foreach ($file in Get-ChildItem $work -Filter '*.sql') {
    if ($StrictHistory -or $file.Name -ge '20260913130000_customer_price_book.sql') { continue }
    $sql = [IO.File]::ReadAllText($file.FullName)
    $sql = [regex]::Replace(
      $sql,
      '(?i)(select\s+pg_get_functiondef\([^;]+?\s+into\s+f;)',
      "`$1`n  f := replace(f, chr(13), '');"
    )
    [IO.File]::WriteAllText($file.FullName, $sql, [Text.UTF8Encoding]::new($false))
  }

  # These two legacy triggers precede their tables in timestamp order. Defer
  # only their creation; the original migration files remain immutable.
  if (-not $StrictHistory -and -not $DeploymentOrder) {
  $historyMigration = Join-Path $work '20260902080651_harden_business_history.sql'
  $historySql = [IO.File]::ReadAllText($historyMigration)
  foreach ($table in @('stockflow_delivery_exceptions', 'stockflow_equipment_installations')) {
    $pattern = "(?ms)^create trigger $($table)_no_delete\nbefore delete on private\.$table\nfor each row execute function private\.prevent_business_delete\(\);\n?"
    $historySql = [regex]::Replace($historySql, $pattern, '')
  }
  [IO.File]::WriteAllText($historyMigration, $historySql, [Text.UTF8Encoding]::new($false))
  }

  $createdbArguments = @('-U',$databaseUser,$database)
  if ($env:STOCKFLOW_TEST_ICU_LOCALE) {
    # Optional: reproduce CI's non-byte-order (en_US-like) collation locally.
    $createdbArguments = @('-U',$databaseUser,'--template=template0','--locale-provider=icu',"--icu-locale=$($env:STOCKFLOW_TEST_ICU_LOCALE)",$database)
  }
  Invoke-DatabaseCommand $createdbProgram $createdbArguments
  $databaseCreated = $true
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $PSScriptRoot 'supabase-local-scaffold.sql'))

  $migrationPlan = @(Get-ChildItem $work -Filter '*.sql' | Sort-Object Name)
  if ($DeploymentOrder) {
    $evidence = Get-Content (Join-Path $repository 'supabase/migration-history-map.json') -Raw | ConvertFrom-Json
    $excluded = @('20260831112500_rotate_order_gateway_key.sql')
    # Retain the archived_at schema and access predicate, but never replay the
    # historical command that archived every order in the live company.
    $archiveMigration = Join-Path $work '20260903125500_archive_and_reset_test_orders.sql'
    $archiveSql = [IO.File]::ReadAllText($archiveMigration)
    $archiveSql = [regex]::Replace($archiveSql, '(?ms)^update private\.stockflow_orders\s+set archived_at.*?where archived_at is null;\s*', '')
    if ($archiveSql -match "updated_by_email = 'administrator reset'") { throw 'Historical order reset was not removed from clean-install copy' }
    [IO.File]::WriteAllText($archiveMigration, $archiveSql, [Text.UTF8Encoding]::new($false))
    $deployed = @($evidence.remoteOnly | ForEach-Object { [pscustomobject]@{ localFile=$_.localFile; remoteVersion=$_.version } }) + @($evidence.migrations | Where-Object remoteVersion | Select-Object localFile,remoteVersion)
    $pending = @($evidence.migrations | Where-Object status -eq 'not_deployed' | Sort-Object localFile | Select-Object -ExpandProperty localFile)
    $orderedNames = @($deployed | Where-Object { $_.localFile -notin $excluded } | Sort-Object remoteVersion | Select-Object -ExpandProperty localFile) + $pending
    $migrationPlan = @($orderedNames | ForEach-Object { Get-Item (Join-Path $work $_) })
    $mappedNames = @($evidence.remoteOnly | Select-Object -ExpandProperty localFile) + @($evidence.migrations | Select-Object -ExpandProperty localFile)
    $newMigrations = @(Get-ChildItem $work -Filter '*.sql' | Where-Object { $_.Name -notin $mappedNames } | Sort-Object Name)
    $migrationPlan += $newMigrations
    if (($migrationPlan | Select-Object -ExpandProperty Name | Sort-Object -Unique).Count -ne $migrationPlan.Count) { throw 'Deployment migration plan contains duplicates' }
  }

  # Register migrations must follow the latest purchase-order migration in both plans.
  $registerNames = @('20261030090000_instrument_register.sql','20261030091000_instrument_register_read.sql')
  $planNames = @($migrationPlan | Select-Object -ExpandProperty Name)
  $salesNames = @('20261030091000_instrument_register_read.sql','20261030100000_economic_rebuild_containment.sql','20261030101000_sales_coverage.sql','20261030110000_economics_candidate_rebuild.sql','20261030130000_wallet_v2.sql','20261031090000_wallet_diagnosis.sql','20261031120000_wallet_actions.sql','20261031130000_wallet_my_actions.sql','20261031140000_power_map_enhancement.sql','20261031150000_power_map_influence.sql','20261102090000_po_tally_receipts.sql','20261102100000_contract_windows.sql','20261102110000_today_decisions.sql','20261102120000_customer_map.sql','20261102130000_customer_city_pin.sql','20261102140000_pin_centroids.sql','20261102150000_pin_placement_gateway.sql','20261102160000_visit_checkins.sql','20261102170000_customer_rename_by_guid.sql','20261102180000_customer_auto_link.sql','20261102190000_wallet_test_volume.sql','20261102191000_lab_size_reports.sql','20261102192000_instrument_rental_registration.sql','20261102193000_pin_move_management_only.sql','20261116090000_lab_mix_reports.sql','20261116100000_brand_mapping.sql','20261116110000_brand_prospects.sql','20261116120000_wallet_special_tests.sql','20261116130000_recover_signal.sql','20261116140000_lab_size_specials.sql')
  $salesNames += '20261116160000_wallet_verification.sql'
  $salesNames += '20261116170000_prospects_focus_first.sql'
  $salesNames += '20261117090000_supplier_prices_safe_delete.sql'
  $salesNames += '20261118090000_control_null_and_source_time.sql'
  $salesNames += '20261118100000_deferred_economic_rebuild.sql'
  $salesNames += '20261118110000_reconciliation_rounding.sql'
  $salesNames += '20261118120000_cron_log_trim.sql'
  $salesNames += '20261118130000_catalog_current_columns.sql'
  $salesNames += '20261122090000_economic_result_pruning.sql'
  $salesNames += '20261122100000_sync_error_domain.sql'
  $salesNames += '20261122110000_omission_scope.sql'
  $salesNames += '20261122120000_company_gp_model.sql'
  $salesNames += '20261129090000_visit_reasons.sql'
  $salesNames += '20261129100000_accounts_no_territory.sql'
  $salesNames += '20261129110000_growth_read.sql'
  $salesNames += '20261129120000_growth_p1b.sql'
  $salesNames += '20261129130000_growth_tree_lists.sql'
  $salesNames += '20261129140000_growth_inbox.sql'
  $salesNames += '20261129150000_growth_gp.sql'
  $salesNames += '20261129160000_growth_item_kind.sql'
  $salesNames += '20261129170000_growth_margin.sql'
  $salesNames += '20261129180000_growth_billed_below.sql'
  $salesNames += '20261129190000_growth_price_cards.sql'
  $salesNames += '20261130090000_growth_integer_paise.sql'
  $salesNames += '20261130091000_growth_lab_coverage.sql'
  $salesNames += '20261130100000_coverage_exception_date.sql'
  $salesNames += '20261130110000_growth_lab_total_business.sql'
  $salesNames += '20261130120000_contact_decision_roles.sql'
  $salesNames += '20261130130000_batch_item_mappings.sql'
  $salesNames += '20261130140000_brand_line_tree.sql'
  $salesNames += '20261130150000_growth_brands.sql'
  # The deployed history has the lab-month read before covered segments, and
  # the lookup indexes were released later as a standalone hotfix.
  if ($DeploymentOrder) {
    $salesNames += '20261130170000_growth_lab_months.sql'
    $salesNames += '20261130160000_economic_covered_segments.sql'
  } else {
    $salesNames += '20261130160000_economic_covered_segments.sql'
    $salesNames += '20261130170000_growth_lab_months.sql'
    $salesNames += '20261130175000_voucher_lookup_indexes.sql'
  }
  $salesNames += '20261130180000_economic_item_areas.sql'
  $salesNames += '20261130190000_brand_group_inherit.sql'
  $salesNames += '20261130200000_economic_prune_schedule.sql'
  $salesNames += '20261201090000_growth_target_margin_lift.sql'
  $salesNames += '20261201100000_growth_detail_by_tally_item.sql'
  $salesNames += '20261201110000_growth_lapsing_labs.sql'
  $salesNames += '20261206090000_stock_cover.sql'
  $salesNames += '20261206100000_price_outcomes.sql'
  $salesNames += '20261206110000_data_checks.sql'
  $salesNames += '20261206120000_idle_stock.sql'
  $salesNames += '20261213090000_observed_price_changes.sql'
  if ($DeploymentOrder) {
    $salesNames += '20261130175000_voucher_lookup_indexes.sql'
  }
  $salesNames += '20261214090000_unlinked_po_receipts.sql'
  $salesNames += '20261214100000_company_letterhead.sql'
  $salesNames += '20261215090000_growth_declining_labs.sql'
  $salesNames += '20261215100000_letterhead_extras.sql'
  $salesNames += '20261216090000_stock_on_po.sql'
  $salesNames += '20261216100000_stock_item_detail.sql'
  $salesNames += '20261216110000_idle_stock_speed.sql'
  $salesNames += '20261217090000_late_pos.sql'
  $salesNames += '20261217100000_reorder_check.sql'
  $salesNames += '20261217110000_idle_buyers.sql'
  $salesNames += '20261220090000_growth_period.sql'
  $salesNames += '20261220100000_growth_period_labs.sql'
  $salesNames += '20261220110000_growth_period_profit.sql'
  $salesNames += '20261227090000_economics_read_speed.sql'
  $salesNames += '20261227100000_economic_line_reads.sql'
  $salesNames += '20261227110000_economic_products_read.sql'
  $salesNames += '20261227120000_economic_cost_review.sql'
  $salesNames += '20261227130000_data_speed_report.sql'
  $salesNames += '20270103090000_po_quantity_corrections.sql'
  $salesNames += '20270103100000_item_forecast_trial.sql'
  $salesNames += '20270103120000_import_exception_hygiene.sql'
  $salesNames += '20270103130000_voucher_exclusions.sql'
  $salesNames += '20270103140000_growth_cohorts.sql'
  $salesNames += '20270103150000_reorder_point.sql'
  $salesNames += '20270103160000_item_demand_estimates.sql'
  $salesNames += '20270103170000_growth_new_labs.sql'
  $salesNames += '20270103180000_lab_tiers.sql'
  $salesNames += '20270110100000_economic_delta_upload.sql'
  $salesNames += '20270110110000_foc_cost_charged.sql'
  $salesNames += '20270117100000_go_live_adoption.sql'
  $salesNames += '20270117110000_customer_tiers.sql'
  $salesNames += '20270117120000_lab_tiers_quarterly.sql'
  $salesNames += '20270117130000_health_per_instrument.sql'
  $salesNames += '20270124100000_errored_voucher_exclusion.sql'
  $salesNames += '20270131100000_economics_read_deterministic_order.sql'
  $salesNames += '20270131110000_economics_detail_open_exceptions_once.sql'
  $salesNames += '20270131120000_economics_detail_slim_targets.sql'
  $salesNames += '20270131130000_opportunity_outcomes_ist_date.sql'
  $salesNames += '20270207100000_growth_account_read.sql'
  $salesNames += '20270221090000_accounts_money_mask.sql'
  $salesNames += '20270221100000_go_live_daily.sql'
  $salesNames += '20270221110000_usage_events.sql'
  $salesNames += '20270221120000_clear_test_orders.sql'
  $salesNames += '20270221130000_letterhead_ids.sql'
  $salesNames += '20270221140000_economics_deferred_commands.sql'
  $salesNames += '20270222090000_po_auto_link.sql'
  $salesNames += '20270223090000_instrument_watch.sql'
  $salesNames += '20270223100000_week_visits.sql'
  $salesNames += '20270224090000_economic_coverage_period.sql'
  $salesNames += '20270224100000_economic_item_class.sql'
  $salesNames += '20270225090000_lab_size_segments.sql'
  $salesNames += '20270226090000_growth_account_last_bought.sql'
  $salesNames += '20270227090000_reconciliation_single_pass.sql'
  $salesNames += '20270228090000_stock_daily_history.sql'
  $salesNames += '20270301090000_economic_results_compaction.sql'
  $salesNames += '20270302090000_economic_payback_trend.sql'
  $salesNames += '20270303090000_account_tiers.sql'
  $salesNames += '20270304090000_order_kpi_gateway.sql'
  $salesNames += '20270305090000_balance_orders.sql'
  $salesNames += '20270305100000_balance_order_read_model.sql'
  $salesNames += '20270305110000_balance_order_kpi.sql'
  $salesNames += '20270305120000_balance_order_attention.sql'
  $salesNames += '20270305130000_balance_split_reason.sql'
  $salesNames += '20270305140000_backlog_filter.sql'
  for ($salesIndex = 1; $salesIndex -lt $salesNames.Count; $salesIndex++) {
    if ([array]::IndexOf($planNames,$salesNames[$salesIndex]) -le [array]::IndexOf($planNames,$salesNames[$salesIndex-1])) { throw 'Full sales replay order is invalid' }
  }
  if ([array]::IndexOf($planNames,$registerNames[0]) -le [array]::IndexOf($planNames,'20261029100000_supplier_purchase_orders.sql') -or [array]::IndexOf($planNames,$registerNames[1]) -le [array]::IndexOf($planNames,$registerNames[0])) { throw 'Instrument register replay order is invalid' }
  if ([array]::IndexOf($planNames,'20261102090000_po_tally_receipts.sql') -le [array]::IndexOf($planNames,'20261029100000_supplier_purchase_orders.sql')) { throw 'PO Tally receipts replay order is invalid' }
  foreach ($migration in $migrationPlan) {
    if ($migration.Name -eq '20270221140000_economics_deferred_commands.sql') { continue }
    if ($migration.Name -eq $registerNames[0]) {
      $registerCopies = @()
      foreach ($registerName in $registerNames) {
        $registerSql = [IO.File]::ReadAllText((Join-Path $migrationSource $registerName)).Replace("`r",'').Trim()
        if (-not $registerSql.StartsWith('begin;') -or -not $registerSql.EndsWith('commit;')) { throw 'Register migration transaction boundaries changed' }
        $registerCopy = Join-Path $work ('rollback-' + $registerName)
        [IO.File]::WriteAllText($registerCopy,$registerSql.Substring(6,$registerSql.Length-13),[Text.UTF8Encoding]::new($false))
        $registerCopies += $registerCopy.Replace('\','/')
      }
      Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-v','instrument_register_upgrade=1','-v',('instrument_register_migration='+$registerCopies[0]),'-v',('instrument_register_read_migration='+$registerCopies[1]),'-d',$database,'-f',(Join-Path $repository 'supabase/tests/instrument_register.sql'))
      Write-Output 'PASS: register backfill identity/count, byte-identical placements/events/results/service tickets'
    }
    if (-not $StrictHistory -and -not $DeploymentOrder -and $migration.Name -eq $deferredMigration) { continue }
    if ($migration.Name -eq '20260913130000_customer_price_book.sql') {
      $seed = @'
insert into private.stockflow_customers(id,name,tally_key,created_by_email) values('cccccccc-cccc-4ccc-8ccc-cccccccccccc','Upgrade preservation','upgrade-preservation','test');
insert into private.stockflow_orders(id,customer_id,customer_name,source,status,idempotency_key,created_by_email,updated_by_email) values('dddddddd-dddd-4ddd-8ddd-dddddddddddd','cccccccc-cccc-4ccc-8ccc-cccccccccccc','Upgrade preservation','phone','packed','upgrade-preservation-order','test','test');
insert into private.stockflow_order_lines(order_id,tally_item_key,item_name,quantity) values('dddddddd-dddd-4ddd-8ddd-dddddddddddd','UPGRADE-ITEM','Existing reagent',2);
create table public.test_upgrade_expected as select to_jsonb(o) as order_data,(select jsonb_agg(to_jsonb(l)) from private.stockflow_order_lines l where l.order_id=o.id) as line_data from private.stockflow_orders o where id='dddddddd-dddd-4ddd-8ddd-dddddddddddd';
'@
      Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-c',$seed)
    }
    if ($migration.Name -ge '20260913130000_customer_price_book.sql' -and (Get-FileHash $migration.FullName).Hash -ne (Get-FileHash (Join-Path $migrationSource $migration.Name)).Hash) { throw "Pricing migration copy changed: $($migration.Name)" }
    # The speed fixture checks the idle item keys before buyerCount was added.
    # Apply this final migration after that historical fixture below.
    if ($migration.Name -in @('20261217110000_idle_buyers.sql','20261220090000_growth_period.sql','20261220100000_growth_period_labs.sql','20261220110000_growth_period_profit.sql','20261227090000_economics_read_speed.sql','20261227100000_economic_line_reads.sql','20261227110000_economic_products_read.sql','20261227120000_economic_cost_review.sql','20261227130000_data_speed_report.sql','20270103090000_po_quantity_corrections.sql','20270103100000_item_forecast_trial.sql','20270103120000_import_exception_hygiene.sql','20270103130000_voucher_exclusions.sql','20270103140000_growth_cohorts.sql','20270103150000_reorder_point.sql','20270103160000_item_demand_estimates.sql','20270103170000_growth_new_labs.sql','20270103180000_lab_tiers.sql','20270110100000_economic_delta_upload.sql','20270110110000_foc_cost_charged.sql','20270117100000_go_live_adoption.sql','20270117110000_customer_tiers.sql','20270117120000_lab_tiers_quarterly.sql','20270117130000_health_per_instrument.sql','20270124100000_errored_voucher_exclusion.sql','20270131100000_economics_read_deterministic_order.sql','20270131110000_economics_detail_open_exceptions_once.sql','20270131120000_economics_detail_slim_targets.sql','20270131130000_opportunity_outcomes_ist_date.sql','20270207100000_growth_account_read.sql','20270221090000_accounts_money_mask.sql','20270221100000_go_live_daily.sql','20270221110000_usage_events.sql','20270221120000_clear_test_orders.sql','20270221130000_letterhead_ids.sql','20270221140000_economics_deferred_commands.sql','20270222090000_po_auto_link.sql','20270223090000_instrument_watch.sql','20270223100000_week_visits.sql','20270224090000_economic_coverage_period.sql','20270224100000_economic_item_class.sql','20270225090000_lab_size_segments.sql','20270226090000_growth_account_last_bought.sql','20270227090000_reconciliation_single_pass.sql','20270228090000_stock_daily_history.sql','20270301090000_economic_results_compaction.sql','20270302090000_economic_payback_trend.sql','20270303090000_account_tiers.sql','20270304090000_order_kpi_gateway.sql','20270305090000_balance_orders.sql','20270305100000_balance_order_read_model.sql','20270305110000_balance_order_kpi.sql','20270305120000_balance_order_attention.sql','20270305130000_balance_split_reason.sql','20270305140000_backlog_filter.sql')) { continue }
    if ($migration.Name -eq '20261129160000_growth_item_kind.sql') {
      # Retain actual pre-patch definitions for byte-for-byte read comparisons.
      $baselineSql = @'
create table public.test_growth_item_kind_before as select
 pg_get_functiondef('public.stockflow_brand_mapping_gateway(text,text,text,jsonb)'::regprocedure) gateway,
 pg_get_functiondef('private.stockflow_growth_gp(date)'::regprocedure) gp;
'@
      Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-c',$baselineSql)
    }
    if ($migration.Name -eq '20261129190000_growth_price_cards.sql') {
      # Run the original exact-count suite before adding the new card stream.
      # P5 compares this captured model against R1-R4 on the same inbox fixture.
      Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/growth_inbox.sql'))
      $baselineSql = @'
create table public.test_growth_price_cards_before as select
 pg_get_functiondef('private.stockflow_growth_inbox_model(date)'::regprocedure) model;
'@
      Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-c',$baselineSql)
    }
    Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',$migration.FullName)
    if (-not $StrictHistory -and -not $DeploymentOrder -and $migration.Name -eq '20260902113000_equipment_installations.sql') {
      Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $work $deferredMigration))
    }
  }

  $lateTriggers = 'create trigger stockflow_delivery_exceptions_no_delete before delete on private.stockflow_delivery_exceptions for each row execute function private.prevent_business_delete(); create trigger stockflow_equipment_installations_no_delete before delete on private.stockflow_equipment_installations for each row execute function private.prevent_business_delete();'
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/instrument_register.sql'))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/instrument_register_read.sql'))
  if (-not $StrictHistory -and -not $DeploymentOrder) { Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-c',$lateTriggers) }
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/snapshot_upload_privilege.sql'))
  Write-Output 'PASS: service-role snapshot upload imports pricing evidence without broad grants'
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/partial_customer_snapshot_integrity.sql'))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/product_request_integrity.sql'))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/customer_demand_requirements.sql'))
  # The historical test's commercial-data allowlist predates additive coverage fields.
  # Extend only its disposable copy; keep the source test immutable.
  $stockAlertTest = [IO.File]::ReadAllText((Join-Path $repository 'supabase/tests/stock_increase_alerts.sql'))
  $oldAlertFields = "'sourceAt','affectedOrders')"
  if ([regex]::Matches($stockAlertTest, [regex]::Escape($oldAlertFields)).Count -ne 1) { throw 'Stock alert test allowlist changed; review coverage fields' }
  $stockAlertTest = $stockAlertTest.Replace($oldAlertFields, "'sourceAt','affectedOrders','currentStock','waitingOrders','waitingQuantity','coveredOrders')")
  $stockAlertTestPath = Join-Path $work 'stock_increase_alerts.sql'
  [IO.File]::WriteAllText($stockAlertTestPath, $stockAlertTest, [Text.UTF8Encoding]::new($false))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',$stockAlertTestPath)
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/requirements_decision_view.sql'))
  Write-Output 'PASS: requirements decision view: shortage-first order, counts, advisory coverage'
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/customer_accounts.sql'))
  Write-Output 'PASS: account owner, territory, location and visit log with coverage order'
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/account_classes.sql'))
  Write-Output 'PASS: A/B account classes with coverage and link gates'
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/account_contacts.sql'))
  Write-Output 'PASS: app-added account contacts with ownership, versions and audit'
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/power_map.sql'))
  Write-Output 'PASS: Power Map assessments, met contacts, alerts, visibility and erasure'
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/social_styles.sql'))
  Write-Output 'PASS: Social Styles observation, computation, visibility and overrides'
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/customer_link_source_integrity.sql'))
  Write-Output 'PASS: immutable customer ledger generations, source time, empty and rejected exports'
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/customer_link_confirmation.sql'))
  Write-Output 'PASS: Customer link confirmation integrity'
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/visit_customers_without_ledger.sql'))
  Write-Output 'PASS: create visit customers without ledger, later one-time link and rename preserve history'
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/customer_link_confirmation_concurrency.sql'))
  Write-Output 'PASS: Customer link confirmation concurrency'
  Write-Output 'PASS: partial snapshots preserve customers and complete lists retain soft-deactivation'
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/catalog_source_version.sql'))
  Write-Output 'PASS: catalog source version and legacy fallback across all order gateways'
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/product_master_refresh.sql'))
  Write-Output 'PASS: product master refresh from catalogue snapshot, no deactivation, change-only versions'
  $preserved = @'
do $$begin
if not exists(select 1 from private.stockflow_orders o cross join public.test_upgrade_expected e where o.id='dddddddd-dddd-4ddd-8ddd-dddddddddddd' and (to_jsonb(o) - 'challan_number' - 'challan_at' - 'challan_billed_at')=e.order_data and o.challan_number is null and o.challan_at is null and o.challan_billed_at is null and (select jsonb_agg(to_jsonb(l)) from private.stockflow_order_lines l where l.order_id=o.id)=e.line_data) then raise exception 'Pricing upgrade changed existing order data'; end if;
end$$;
'@
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-c',$preserved)
  Write-Output 'PASS: byte-identical pricing upgrade preserves existing order and lines'
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/pricing_engine_integrity.sql'))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/customer_price_book_integrity.sql'))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/customer_first_confirmation_integrity.sql'))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/customer_book_bulk_integrity.sql'))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/cost_increase_exception_integrity.sql'))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/non_retryable_business_conflicts.sql'))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/customer_group_gross_margin_integrity.sql'))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/member_role_storage.sql'))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/combined_role_policy.sql'))
  Write-Output 'PASS: combined-role internal policy union and fail-closed security checks'
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/combined_role_order_gateway.sql'))
  Write-Output 'PASS: combined-role order mutation, audit, replay and stale-version checks'
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/combined_role_order_reads.sql'))
  Write-Output 'PASS: combined-role list/detail scopes and operational invoice projection'
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/combined_role_operational_gateways.sql'))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/transactional_command_integrity.sql'))
  Write-Output 'PASS: combined operational actions and existing edit/fulfilment transaction tests'
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/combined_role_pricing_authorization.sql'))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/billing_role.sql'))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/billing_rate_check.sql'))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/approver_price_change.sql'))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/remembered_customer_price.sql'))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/ist_dispatch_date.sql'))
  Write-Output 'PASS: India-date local dispatch and separate date, transporter and tracking validation'
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/ist_attention_dates.sql'))
  Write-Output 'PASS: India-date overdue, due-today and delivery attention lists and summary counts'
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/billing_snapshot_shapes.sql'))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/push_alerts.sql'))
  Write-Output 'PASS: private push subscriptions, role handoffs, access checks, atomic claim races and idempotent delivery retries'
  Write-Output 'PASS: governed and exception snapshots, remembered repeat billing, rate checks and approved-decision safety'
  Write-Output 'PASS: billing role sees approved prices only, from billing stage, and may only mark billed'
  Write-Output 'PASS: combined-role commercial reads, proposals and approval separation'
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/combined_role_recovery.sql'))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/combined_role_billing_review.sql'))
  Write-Output 'PASS: combined-role billing review, scope, audit, replay and stale checks'
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/governed_member_role_sets.sql'))
  Write-Output 'PASS: governed member role sets, audit, replay and stale edit checks'
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/remaining_role_union_gateways.sql'))
  Write-Output 'PASS: remaining domain combined-role admission and denial checks'
  Write-Output 'PASS: combined-role pricing recovery remains status-only and permission-controlled'
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/instrument_economics_integrity.sql'))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/administrator_long_payback.sql'))
  Write-Output 'PASS: administrator-only approval beyond the payback review band'
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/instrument_auto_approval.sql'))
  Write-Output 'PASS: automatic approval within the attractive payback band'
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/instrument_economics_item_groups.sql'))
  Write-Output 'PASS: instrument item-group membership, scoped net sales/GP, revisions and replay'
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/historical_instrument_registration.sql'))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/instrument_economics_auto_cost.sql'))
  Write-Output 'PASS: automatic Tally purchase cost by batch then oldest first, zero-value cost and no reuse'
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/instrument_economics_sale_date.sql'))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/instrument_economics_import_exceptions.sql'))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/instrument_economics_summary_read.sql'))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/instrument_economics_detail_read.sql'))
  Write-Output 'PASS: economics detail read equals full read except instrument-customer source lines'
  Write-Output 'PASS: summary parity, deferred evidence, FOC/missing cost and sale-date revisions'
  Write-Output 'PASS: instrument invoice-date reagent sales, inclusive boundary, revisions and cancellation'
  Write-Output 'PASS: instrument economics source import, approval, GP, replay, exceptions and leakage'
  Write-Output 'PASS: complete migration replay, pricing ACID and role-storage tests'
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/product_request_concurrency.sql'))
  Write-Output 'PASS: two-session product request review and replay'
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/customer_accounts_concurrency.sql'))
  Write-Output 'PASS: two-session Accounts first-write conflict, stored replay and audit'
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/visit_customers_concurrency.sql'))
  Write-Output 'PASS: two-session visit-customer duplicate rejection, stored replay and audit'
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/order_summary_revision.sql'))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/financial_year_order_numbers.sql'))
  Write-Output 'PASS: financial-year order numbers SO/YY-YY/NNNN, IST boundary, no number on replay'
  Write-Output 'PASS: access-scoped order revision detects equal-count stage changes'
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/price_book_concurrency.sql'))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/product_master_refresh_lock.sql'))
  Write-Output 'PASS: product refresh never blocks a snapshot upload under group-margin lock'
  Write-Output 'PASS: two-session price-book concurrency and bulk rollback'
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/member_role_concurrency.sql'))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/instrument_economics_concurrency.sql'))
  Write-Output 'PASS: two-session economic command replay, audit and atomic publication'
  Write-Output 'PASS: two-session member role edits, stale denial, replay and audit'
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/import_problem_details.sql'))
  Write-Output 'PASS: import problem invoice details and null evidence through the workspace entry point'
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/native_tally_debit_notes.sql'))
  Write-Output 'PASS: native Debit Note stock depletion, cost conservation, replay and cancellation'
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/economic_import_execution_budget.sql'))
  Write-Output 'PASS: bounded service-only snapshot ingest, unchanged-generation replay and changed-source publication'
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/economic_rebuild_containment.sql'))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/sales_coverage.sql'))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/wallet_v2.sql'))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/wallet_v2_concurrency.sql'))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/wallet_diagnosis.sql'))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/wallet_diagnosis_concurrency.sql'))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/wallet_actions.sql'))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/wallet_actions_concurrency.sql'))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/wallet_my_actions.sql'))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/power_map_enhancement.sql'))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/contact_decision_roles.sql'))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/power_map_influence.sql'))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/po_tally_receipts.sql'))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/po_tally_receipts_concurrency.sql'))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/contract_windows.sql'))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/today_decisions.sql'))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/recover_signal.sql'))
  Write-Output 'PASS: Recover signal R1-R8, certified zero-month grid, origin and Today access'
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/customer_map.sql'))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/customer_city_pin.sql'))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/customer_rename_guid.sql'))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/customer_auto_link.sql'))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/wallet_test_volume.sql'))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/wallet_special_tests.sql'))
  Write-Output 'PASS: wallet routine and special test volume split WS1-WS6'
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/lab_size_reports.sql'))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/lab_size_specials.sql'))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/wallet_verification.sql'))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/prospects_focus_first.sql'))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/supplier_prices_safe_delete.sql'))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/control_null_and_source_time.sql'))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/deferred_economic_rebuild.sql'))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/deferred_economic_rebuild_concurrency.sql'))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/catalog_current_columns.sql'))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/reconciliation_rounding.sql'))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/economic_result_pruning.sql'))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/economic_sync_error_domain.sql'))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/economic_omission_scope.sql'))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/company_gp_model.sql'))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/visit_reasons.sql'))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/accounts_no_territory.sql'))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/growth_read.sql'))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/growth_p1b.sql'))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/growth_tree_lists.sql'))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/growth_gp.sql'))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/growth_item_kind.sql'))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/growth_margin.sql'))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/growth_billed_below.sql'))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/growth_price_cards.sql'))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/growth_integer_paise.sql'))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/growth_lab_coverage.sql'))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/coverage_exception_date.sql'))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/growth_lab_total_business.sql'))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/economic_covered_segments.sql'))
  Write-Output 'PASS: LSS lab size specials LSS1-LSS4'
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/lab_mix_reports.sql'))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/brand_mapping.sql'))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/brand_prospects.sql'))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/instrument_rental_registration.sql'))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/pin_move_management_only.sql'))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/pin_centroids.sql'))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/pin_placement.sql'))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/visit_checkins.sql'))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/batch_item_mappings.sql'))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/brand_line_tree.sql'))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/growth_brands.sql'))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/growth_lab_months.sql'))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/economic_item_areas.sql'))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/brand_group_inherit.sql'))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/economic_prune_schedule.sql'))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/growth_target_margin_lift.sql'))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/growth_detail_by_tally_item.sql'))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/growth_lapsing_labs.sql'))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/stock_cover.sql'))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/price_outcomes.sql'))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/data_checks.sql'))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/idle_stock.sql'))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/observed_price_changes.sql'))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/unlinked_po_receipts.sql'))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/company_letterhead.sql'))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/growth_declining_labs.sql'))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/letterhead_extras.sql'))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/stock_on_po.sql'))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/stock_item_detail.sql'))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/idle_stock_speed.sql'))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $work '20261217110000_idle_buyers.sql'))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/late_pos.sql'))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/reorder_check.sql'))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/idle_buyers.sql'))
  Write-Output 'PASS: idle buyers scope, history and gateway privacy'
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $work '20261220090000_growth_period.sql'))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/growth_period.sql'))
  Write-Output 'PASS: growth period windows, summary, bridge and gateway privacy'
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $work '20261220100000_growth_period_labs.sql'))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/growth_period_labs.sql'))
  Write-Output 'PASS: growth period lab months, bridge lists, pagination and gateway privacy'
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $work '20261220110000_growth_period_profit.sql'))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/growth_period_profit.sql'))
  Write-Output 'PASS: growth period profit windows, rolling parity, brands and gateway privacy'
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $work '20261227090000_economics_read_speed.sql'))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/economics_read_speed.sql'))
  Write-Output 'PASS: economics read speed parity, ownership set and privileges'
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $work '20261227100000_economic_line_reads.sql'))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/economic_line_reads.sql'))
  Write-Output 'PASS: economics line reads, filters, paging, exceptions and access'
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $work '20261227110000_economic_products_read.sql'))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/economic_products_read.sql'))
  Write-Output 'PASS: economics products read, latest names, filters and access'
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $work '20261227120000_economic_cost_review.sql'))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/economic_cost_review.sql'))
  Write-Output 'PASS: economics cost review and line refs reads, scope, parity and access'
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $work '20261227130000_data_speed_report.sql'))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/data_speed_report.sql'))
  Write-Output 'PASS: data and speed report, window maths, exceptions, snapshot and access'
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $work '20270103090000_po_quantity_corrections.sql'))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/po_quantity_corrections.sql'))
  Write-Output 'PASS: PO quantity corrections'
  # Recheck receipt behavior against the additive PO revision schema as well.
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/po_tally_receipts.sql'))
  Write-Output 'PASS: PO Tally receipts against quantity corrections schema'
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $work '20270103100000_item_forecast_trial.sql'))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/item_forecast_trial.sql'))
  Write-Output 'PASS: item forecast trial'
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/voucher_lookup_indexes.sql'))
  Write-Output 'PASS: voucher lookup indexes'
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $work '20270103120000_import_exception_hygiene.sql'))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/import_exception_hygiene.sql'))
  Write-Output 'PASS: import exception hygiene'
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $work '20270103130000_voucher_exclusions.sql'))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/voucher_exclusions.sql'))
  Write-Output 'PASS: voucher exclusions'
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/economic_omission_scope.sql'))
  Write-Output 'PASS: omission scope against voucher exclusions'
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $work '20270103140000_growth_cohorts.sql'))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/growth_cohorts.sql'))
  Write-Output 'PASS: growth cohorts'
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $work '20270103150000_reorder_point.sql'))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/reorder_point.sql'))
  Write-Output 'PASS: reorder point'
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $work '20270103160000_item_demand_estimates.sql'))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/item_demand_estimates.sql'))
  Write-Output 'PASS: item demand estimates'
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $work '20270103170000_growth_new_labs.sql'))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/growth_new_labs.sql'))
  Write-Output 'PASS: growth new labs'
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $work '20270103180000_lab_tiers.sql'))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/lab_tiers.sql'))
  Write-Output 'PASS: lab tiers'
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $work '20270110100000_economic_delta_upload.sql'))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/economic_delta_upload.sql'))
  Write-Output 'PASS: economic delta upload'
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $work '20270110110000_foc_cost_charged.sql'))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/foc_cost_charged.sql'))
  Write-Output 'PASS: foc cost charged'
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $work '20270117100000_go_live_adoption.sql'))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/go_live_adoption.sql'))
  Write-Output 'PASS: go-live adoption'
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $work '20270117110000_customer_tiers.sql'))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/customer_tiers.sql'))
  Write-Output 'PASS: customer tiers'
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $work '20270117120000_lab_tiers_quarterly.sql'))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/lab_tiers_quarterly.sql'))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/lab_tiers.sql'))
  Write-Output 'PASS: lab tiers quarterly'
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $work '20270117130000_health_per_instrument.sql'))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/health_per_instrument.sql'))
  Write-Output 'PASS: health per instrument'
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $work '20270124100000_errored_voucher_exclusion.sql'))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/errored_voucher_exclusion.sql'))
  Write-Output 'PASS: errored voucher exclusion'
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $work '20270131100000_economics_read_deterministic_order.sql'))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $work '20270131110000_economics_detail_open_exceptions_once.sql'))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/economics_detail_open_once.sql'))
  Write-Output 'PASS: detail open exceptions computed once'
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $work '20270131120000_economics_detail_slim_targets.sql'))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/economics_detail_slim_targets.sql'))
  Write-Output 'PASS: slim detail targets P1-P4'
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $work '20270131130000_opportunity_outcomes_ist_date.sql'))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/opportunity_outcomes_ist_date.sql'))
  Write-Output 'PASS: opportunity outcomes use India dates'
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $work '20270207100000_growth_account_read.sql'))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/growth_account_read.sql'))
  Write-Output 'PASS: growth account read'
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $work '20270221090000_accounts_money_mask.sql'))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/accounts_money_mask.sql'))
  Write-Output 'PASS: accounts money mask'
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $work '20270221100000_go_live_daily.sql'))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/go_live_daily.sql'))
  Write-Output 'PASS: go-live daily'
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $work '20270221110000_usage_events.sql'))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/usage_events.sql'))
  Write-Output 'PASS: usage events'
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $work '20270221120000_clear_test_orders.sql'))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/clear_test_orders.sql'))
  Write-Output 'PASS: clear test orders'
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $work '20270221130000_letterhead_ids.sql'))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/letterhead_ids.sql'))
  Write-Output 'PASS: letterhead ids'
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $work '20270221140000_economics_deferred_commands.sql'))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/economics_deferred_commands.sql'))
  # Exactly the cron simple-query message: one implicit repeatable-read transaction.
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-c',"set transaction isolation level repeatable read; set local statement_timeout='120s'; select private.stockflow_run_pending_economic_rebuild();")
  Write-Output 'PASS: deferred economics commands and cron transaction'
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $work '20270222090000_po_auto_link.sql'))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/po_auto_link.sql'))
  # Recheck the patched receipt, NP, PO JSON and correction readers after the auto-link migration.
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/po_tally_receipts.sql'))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/unlinked_po_receipts.sql'))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/po_quantity_corrections.sql'))
  Write-Output 'PASS: PO auto-link (po_auto_link.sql) and patched PO receipt readers'
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $work '20270223090000_instrument_watch.sql'))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/instrument_watch.sql'))
  Write-Output 'PASS: instrument upgrade watch (instrument_watch.sql)'
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $work '20270223100000_week_visits.sql'))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/week_visits.sql'))
  Write-Output 'PASS: week visits (week_visits.sql)'
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $work '20270224090000_economic_coverage_period.sql'))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/economic_coverage_period.sql'))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/economic_covered_segments.sql'))
  Write-Output 'PASS: economics coverage period (economic_coverage_period.sql, economic_covered_segments.sql)'
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $work '20270224100000_economic_item_class.sql'))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/economic_item_class.sql'))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/health_per_instrument.sql'))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/economics_detail_open_once.sql'))
  Write-Output 'PASS: economics item class (economic_item_class.sql) and patched workspace reads'
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $work '20270225090000_lab_size_segments.sql'))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/lab_size_segments.sql'))
  # LS-8: earlier lab mix, lab size and wallet checks still pass on the patched commands and reads.
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/lab_mix_reports.sql'))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/lab_size_reports.sql'))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/lab_size_specials.sql'))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/brand_prospects.sql'))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/wallet_special_tests.sql'))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/wallet_test_volume.sql'))
  Write-Output 'PASS: lab size by segment (lab_size_segments.sql) and earlier lab mix, lab size, prospects and wallet checks'
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $work '20270226090000_growth_account_last_bought.sql'))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/growth_account_last_bought.sql'))
  Write-Output 'PASS: growth account last bought LB-1-LB-5'
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $work '20270227090000_reconciliation_single_pass.sql'))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/reconciliation_single_pass.sql'))
  Write-Output 'PASS: reconciliation single pass'
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $work '20270228090000_stock_daily_history.sql'))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/stock_daily_history.sql'))
  Write-Output 'PASS: stock daily history'
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $work '20270301090000_economic_results_compaction.sql'))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/economic_results_compaction.sql'))
  Write-Output 'PASS: economic results compaction'
  # Capture the actual baseline before applying the migration in the same session.
  $paybackBaselineSql = @'
do $$begin execute replace(pg_get_functiondef(
'private.stockflow_economic_workspace_read(text[],boolean)'::regprocedure),
'private.stockflow_economic_workspace_read(', 'pg_temp.payback_before('); end$$;
'@
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-c',$paybackBaselineSql,'-f',(Join-Path $work '20270302090000_economic_payback_trend.sql'),'-f',(Join-Path $repository 'supabase/tests/economic_payback_trend.sql'))
  Write-Output 'PASS: economic payback trend'
  # Preserve the actual pre-migration catalog in the migration/test session.
  $accountTiersBaselineSql = @'
create temp table pg_temp.account_tiers_preapply as
select p.proname::text as name,p.oid,replace(pg_get_functiondef(p.oid),chr(13),'') as definition,
 p.proacl as acl,p.proowner as owner,p.proconfig as config
from pg_proc p where p.oid in (
 'public.stockflow_accounts_gateway_before_money_mask(text,text,text,jsonb)'::regprocedure,
 'public.stockflow_customer_map_gateway(text,text,text,jsonb)'::regprocedure,
 'public.stockflow_accounts_gateway(text,text,text,jsonb)'::regprocedure,
 'private.stockflow_mask_account_money(jsonb)'::regprocedure,
 'public.stockflow_customer_tier_gateway(text,text,text,jsonb)'::regprocedure);
'@
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-c',$accountTiersBaselineSql,'-f',(Join-Path $work '20270303090000_account_tiers.sql'),'-f',(Join-Path $repository 'supabase/tests/account_tiers.sql'))
  Write-Output 'PASS: account tiers'
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $work '20270304090000_order_kpi_gateway.sql'),'-f',(Join-Path $repository 'supabase/tests/order_kpi_gateway.sql'))
  Write-Output 'PASS: order KPI gateway'
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $work '20270305090000_balance_orders.sql'))
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $work '20270305100000_balance_order_read_model.sql'))
  Write-Output 'PASS: balance order read model'
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/balance_order.sql'))
  Write-Output 'PASS: balance orders'
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $work '20270305110000_balance_order_kpi.sql'),'-f',(Join-Path $repository 'supabase/tests/balance_order_kpi.sql'))
  Write-Output 'PASS: balance order KPI'
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $work '20270305120000_balance_order_attention.sql'),'-f',(Join-Path $repository 'supabase/tests/balance_order_attention.sql'))
  Write-Output 'PASS: balance order attention'
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $work '20270305130000_balance_split_reason.sql'),'-f',(Join-Path $repository 'supabase/tests/balance_split_reason.sql'))
  Write-Output 'PASS: balance split reason'
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $work '20270305140000_backlog_filter.sql'),'-f',(Join-Path $repository 'supabase/tests/balance_backlog_filter.sql'))
  Write-Output 'PASS: balance backlog filter'
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/economics_deferred_commands.sql'))
  # Exactly the cron simple-query message: one implicit repeatable-read transaction.
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-c',"set transaction isolation level repeatable read; set local statement_timeout='120s'; select private.stockflow_run_pending_economic_rebuild();")
  Write-Output 'PASS: deferred economics after January migrations'
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/economics_candidate_rebuild.sql'))
  Write-Output 'PASS: rebuild containment, sales coverage and exact control reconciliation'
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/mapped_instrument_cost_scope.sql'))
  Write-Output 'PASS: mapped-only costing retains earlier consumption, historical group members and native-return depletion'
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/tally_recent_products.sql'))
  Write-Output 'PASS: customer-scoped Tally recent products, deduplication, quantities, prospect and authorization'
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/real_path_readers.sql'))
  Write-Output 'PASS: real-path rate exceptions, billing review, order revisions, edit invalidation and packed shortage totals'
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/rate_check_units.sql'))
  Write-Output 'PASS: invoice units, legacy rate fallback and snapshot unit import'
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/to_order_list.sql'))
  Write-Output 'PASS: unified to-order read, real demand, legacy delegation, pagination and access checks'
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/challan_delivery.sql'))
  Write-Output 'PASS: challan delivery state and gateway behavior'
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/supplier_purchase_orders.sql'))
  Write-Output 'PASS: supplier snapshot evidence, private purchase orders and to-order coverage'
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/order_list_priority_sort.sql'))
  Write-Output 'PASS: to-order priority sorting and stable pagination'
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/instrument_register_concurrency.sql'))
  Write-Output 'PASS: two-session instrument commissioning and placement races'
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/po_auto_link_concurrency.sql'))
  Write-Output 'PASS: PO auto-link races (po_auto_link_concurrency.sql): job vs job, job vs receive_from_tally'
  Invoke-DatabaseCommand $psqlProgram @('-U',$databaseUser,'-X','-q','-v','ON_ERROR_STOP=1','-d',$database,'-f',(Join-Path $repository 'supabase/tests/role_money_sweep.sql'))
  Write-Output 'PASS: role money sweep (operations, warehouse, billing)'
} finally {
  if ($env:STOCKFLOW_KEEP_DATABASE -eq '1') {
    Write-Output "KEPT DATABASE: $database"
  } else {
    if ($databaseCreated) { & $dropdbProgram -U $databaseUser --if-exists $database | Out-Null }
    if ($serverStartedByScript) { & $pgCtlProgram -D $postgresData -m fast -w stop | Out-Null }
  }
  $resolvedWork = [IO.Path]::GetFullPath($work)
  if ($resolvedWork.StartsWith($temporaryRoot, [StringComparison]::OrdinalIgnoreCase) -and (Split-Path $resolvedWork -Leaf).StartsWith('stockflow-migrations-')) {
    Remove-Item -LiteralPath $resolvedWork -Recurse -Force -ErrorAction SilentlyContinue
  }
}
