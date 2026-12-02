param([int]$Port = 8765, [switch]$NoBrowser, [ValidateRange(5, 120)][int]$SyncMinutes = 15, [ValidateRange(15, 1440)][int]$CustomerSyncMinutes = 240, [ValidateRange(15, 1440)][int]$CatalogSyncMinutes = 240, [ValidateRange(15, 1440)][int]$PurchaseSyncMinutes = 240, [ValidateRange(1, 14)][int]$SalesRecentDays = 7, [ValidateRange(4, 168)][int]$SalesReconcileHours = 24, [switch]$RebuildSalesHistory, [ValidateRange(1,60)][int]$EconomicHistoryMonths=3, [ValidateRange(1,24)][int]$EconomicPurchaseHistoryMonths=12, [switch]$DisableInstrumentEconomics, [switch]$DisableSalesCoverage)

$ErrorActionPreference = 'Stop'
$dashboardRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
$indexPath = Join-Path $dashboardRoot 'index.html'
$companyName = 'SUPRABHA DISTRIBUTORS'
. (Join-Path $dashboardRoot 'recovery.ps1')
. (Join-Path $dashboardRoot 'economics.ps1')
$script:nextEconomicRead=Get-Date
$script:lastEconomicEvidence=$null
$script:economicEvidenceAckedVersion=$null
$script:pricingHistoryAckedHash=$null
$script:pricingHistoryDeferrals=0
$script:pendingPricingHistoryHash=$null
$script:economicSyncError=$null
$script:economicSyncDomain=$null
$stateDirectory = Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'SuprabhaStockFlow'
[IO.Directory]::CreateDirectory($stateDirectory) | Out-Null
$snapshotPath = Join-Path $stateDirectory 'snapshot-v1.json'
$salesPath = Join-Path $stateDirectory 'sales-history-v1.json'
$purchasePath = Join-Path $stateDirectory 'purchase-history-v1.json'
$customerPath = Join-Path $stateDirectory 'customer-master-v1.json'
$catalogPath = Join-Path $stateDirectory 'catalog-master-v1.json'
$uploadStatePath = Join-Path $stateDirectory 'cloud-upload-state-v1.json'
$economicIndexPath = Join-Path $stateDirectory 'economic-evidence-index-v1.json'
$salesCoverageStatePath = Join-Path $stateDirectory 'sales-coverage-state-v1.json'
$salesCoverageBackfillPath = Join-Path $stateDirectory 'sales-coverage-backfill-v1.json'
$script:pendingBackfillEntry = $null
$script:salesCoverageState = Read-SalesCoverageState $salesCoverageStatePath $companyName
$script:salesCoverageAttemptDate = $null
$script:backfillHalted=$false
$script:backfillRestorePending=$false
$script:salesCoverageUploadFailures = 0
$script:salesCoverageUploadAttemptDate = $null
$healthLogPath = Join-Path $stateDirectory 'connector-health.log'
$script:tallyFailures = @{}
# A held file handle prevents duplicate extraction across launches and ports.
try {
    $instanceLock = [IO.File]::Open((Join-Path $stateDirectory 'connector.lock'), [IO.FileMode]::OpenOrCreate, [IO.FileAccess]::ReadWrite, [IO.FileShare]::None)
} catch {
    Write-Host 'StockFlow connector is already running.'
    exit 0
}
if(-not $script:salesCoverageState){
    $script:salesCoverageState=@{company=$companyName;lastSalesCoverageDate=$null;firstObservedDate=(Get-SalesCoverageClock).ToString('yyyy-MM-dd')}
    Save-ConnectorSnapshot $salesCoverageStatePath $script:salesCoverageState
}
$script:lastReorderData = Read-ConnectorSnapshotWithBackup $snapshotPath $companyName
$script:lastReorderJson = if ($script:lastReorderData) { $script:lastReorderData | ConvertTo-Json -Depth 6 -Compress } else { $null }
$script:lastPurchaseData = Get-TrustedPurchaseSnapshot (Read-ConnectorSnapshot $purchasePath $companyName) $companyName
if (-not $script:lastPurchaseData) { $script:lastPurchaseData = Get-TrustedPurchaseSnapshot (Read-ConnectorSnapshot "$purchasePath.bak" $companyName) $companyName }
$script:nextPurchaseRead = Get-Date
if ($script:lastPurchaseData) {
    $script:nextPurchaseRead = ([datetimeoffset]::Parse($script:lastPurchaseData.fetchedAtIso)).LocalDateTime.AddMinutes($PurchaseSyncMinutes)
}
$script:lastCustomerData = Read-CustomerSnapshot $customerPath $companyName
if (-not $script:lastCustomerData) { $script:lastCustomerData = Read-CustomerSnapshot "$customerPath.bak" $companyName }
$script:nextCustomerRead = Get-Date
if ($script:lastCustomerData) {
    $script:nextCustomerRead = ([datetimeoffset]::Parse($script:lastCustomerData.fetchedAtIso)).LocalDateTime.AddMinutes($CustomerSyncMinutes)
}
$script:lastCatalogData = Read-CatalogSnapshot $catalogPath $companyName
if (-not $script:lastCatalogData) { $script:lastCatalogData = Read-CatalogSnapshot "$catalogPath.bak" $companyName }
$script:nextCatalogRead = Get-Date
if ($script:lastCatalogData) {
    $script:nextCatalogRead = ([datetimeoffset]::Parse($script:lastCatalogData.fetchedAtIso)).LocalDateTime.AddMinutes($CatalogSyncMinutes)
}
$script:nextReorderRead = Get-Date
if ($script:lastReorderData) {
    $script:nextReorderRead = ([datetimeoffset]::Parse($script:lastReorderData.fetchedAtIso)).LocalDateTime.AddMinutes($SyncMinutes)
}
if ($RebuildSalesHistory) {
    # An administrator-requested repair must not be suppressed by a fresh operational snapshot.
    $script:nextReorderRead = Get-Date
}
$script:pendingUpload = $script:lastReorderData
$script:pendingUploadJson = $script:lastReorderJson
$script:nextUpload = Get-Date
$script:cloudUploadFailures = 0
$script:uploadAuthBlocked = $false
$diasysGroup = 'Diasys Diagnostic India Pvt Ltd'
$allowedGroups = @($diasysGroup, 'SYS 480', 'SYS Aurora', 'Sysmex')
$cloudSyncUrl = 'https://aormuidjbdqruglmyseh.supabase.co/functions/v1/stockflow-sync'
$cloudUploadKey = [Environment]::GetEnvironmentVariable('STOCKFLOW_UPLOAD_KEY', 'User')
if ([string]::IsNullOrWhiteSpace($cloudUploadKey)) {
    throw 'StockFlow cloud sync is not configured. Ask the administrator to set STOCKFLOW_UPLOAD_KEY for this Windows user.'
}
$script:uploadState = Read-ConnectorUploadState $uploadStatePath $companyName
if (-not $script:uploadState) {
    $script:uploadState = [ordered]@{ company = $companyName; kind = 'cloud_upload_state_v1'; ackedHash = $null; blockedKeyHash = $null; rejectedPayloadHash = $null }
}
if ($script:pendingUpload) {
    $snapshotJson = $script:pendingUploadJson
    if (Test-ConnectorUploadAcknowledged $script:uploadState $snapshotJson) { $script:pendingUpload = $null }
}
if (-not $script:pendingUpload) { $script:pendingUploadJson = $null }
$script:uploadPayloadBlocked = Test-ConnectorUploadPayloadRejected $script:uploadState $script:pendingUploadJson
$script:uploadAuthBlocked = Test-ConnectorUploadBlocked $script:uploadState $cloudUploadKey
if ($script:uploadAuthBlocked) {
    Write-Host 'Cloud upload is paused for the rejected upload key; correct the key and restart the connector.' -ForegroundColor DarkYellow
}

function Write-ConnectorHealth([string]$Message) {
    if (-not (Write-BoundedConnectorLog $healthLogPath $Message)) {
        # Health telemetry must never interrupt Tally extraction or cloud delivery.
        Write-Host 'Connector health log could not be updated.' -ForegroundColor DarkYellow
    }
}

function Select-UploadEconomicEvidence($Coverage, $LastEvidence, [string]$AckedVersion) {
    if ($null -ne $Coverage) { return $Coverage.economicEvidence }
    if ($null -eq $LastEvidence) { return $null }
    $sourceVersion = [string]$LastEvidence.sourceVersion
    if (-not [string]::IsNullOrEmpty($sourceVersion) -and [string]::Equals($sourceVersion, $AckedVersion, [StringComparison]::Ordinal)) { return $null }
    return $LastEvidence
}

function Get-EconomicEntryHash($Entry) {
    return Get-StableEvidenceVersion ($Entry | ConvertTo-Json -Depth 6 -Compress)
}

function New-EconomicEvidenceIndex($Evidence, [string]$Company, [bool]$Full, $PreviousIndex, [string]$IstDate) {
    $entries = @{}
    foreach ($entry in $Evidence.vouchers) {
        $entries[[string]$entry.sourceId] = @{ revision = [string]$entry.revision; hash = Get-EconomicEntryHash $entry }
    }
    return [ordered]@{
        schemaVersion = 1; company = $Company; companyId = $Evidence.companyId
        baseVersion = [string]$Evidence.sourceVersion
        fullDate = if ($Full) { $IstDate } else { $PreviousIndex.fullDate }
        entries = $entries
    }
}

function Read-EconomicEvidenceIndex([string]$Path, [string]$Company) {
    foreach ($candidate in @($Path, "$Path.bak")) {
        try {
            $saved = Read-ConnectorJson $candidate
            $index = $saved.snapshot
            if ($saved.schemaVersion -ne 1 -or $index.schemaVersion -ne 1 -or $index.company -cne $Company) { continue }
            return $index
        } catch { }
    }
    return $null
}

function Save-EconomicEvidenceIndex($Index) {
    try {
        Save-ConnectorSnapshot $economicIndexPath $Index
        $script:economicIndex = $Index
        $script:economicDeltaForceFull = $false
    } catch {
        foreach ($path in @($economicIndexPath, "$economicIndexPath.bak")) {
            try { Remove-Item -LiteralPath $path -Force -ErrorAction Stop } catch { }
        }
        $script:economicIndex = $null
        Write-ConnectorHealth "$([datetimeoffset]::Now.ToString('o')) request=economic_index status=failed"
    }
}

function ConvertTo-EconomicEvidenceDelta($Evidence, $Index, [datetimeoffset]$Now) {
    $ist = $Now.ToOffset([timespan]::FromMinutes(330))
    $usable = $null -ne $Index -and $Index.companyId -ceq $Evidence.companyId -and -not [string]::IsNullOrWhiteSpace([string]$Index.baseVersion)
    $coverage = $Evidence.purpose -eq 'sales_coverage' -or $Evidence.backfillEntry
    $full = $coverage -or -not $usable -or ($ist.Hour -ge 2 -and $Index.fullDate -cne $ist.ToString('yyyy-MM-dd'))
    $count = @($Evidence.vouchers).Count
    if ($full) {
        if ($count -le 2000) { return @{ document = $Evidence; full = $true } }
        if ($coverage -or -not $usable) { return $null }
    }
    $sourceIds = [Collections.Generic.HashSet[string]]::new([StringComparer]::Ordinal)
    foreach ($entry in $Evidence.vouchers) {
        if ([string]::IsNullOrWhiteSpace([string]$entry.sourceId) -or [string]$entry.revision -cnotmatch '^[0-9]+$' -or -not $sourceIds.Add([string]$entry.sourceId)) {
            if ($count -le 2000) { return @{ document = $Evidence; full = $true } }
            return $null
        }
    }
    $manifest = [Collections.Generic.List[object]]::new()
    $changed = [Collections.Generic.List[object]]::new()
    foreach ($entry in $Evidence.vouchers) {
        $id = [string]$entry.sourceId
        $revision = [string]$entry.revision
        $manifest.Add(@($id, $revision))
        $previous = $Index.entries.$id
        if ($null -eq $previous -or [string]$previous.revision -cne $revision -or [string]$previous.hash -cne (Get-EconomicEntryHash $entry)) {
            $changed.Add($entry)
        }
    }
    if ($changed.Count -gt 2000) {
        if ($count -le 2000) { return @{ document = $Evidence; full = $true } }
        return $null
    }
    $document = [ordered]@{}
    if ($Evidence -is [Collections.IDictionary]) {
        foreach ($key in $Evidence.Keys) { if ($key -ne 'vouchers') { $document[$key] = $Evidence[$key] } }
    } else {
        foreach ($property in $Evidence.PSObject.Properties) { if ($property.Name -ne 'vouchers') { $document[$property.Name] = $property.Value } }
    }
    $document.schemaVersion = 2
    $document.baseVersion = [string]$Index.baseVersion
    $document.manifest = $manifest.ToArray()
    $document.vouchers = $changed.ToArray()
    return @{ document = $document; full = $false }
}

$script:economicIndex = Read-EconomicEvidenceIndex $economicIndexPath $companyName
$script:pendingEconomicIndex = $null
$script:economicDeltaForceFull = $false

function Get-PricingHistoryHash($PricingHistory) {
    if ($null -eq $PricingHistory) { return $null }
    return Get-StableEvidenceVersion ($PricingHistory | ConvertTo-Json -Depth 12 -Compress)
}

function Get-ServerTimingFields([string]$Header) {
    try {
        if ([string]::IsNullOrWhiteSpace($Header)) { return '' }
        $serverMatch = [regex]::Match($Header, '(?:^|,)\s*stockflow\s*;\s*dur\s*=\s*([0-9]+(?:\.[0-9]+)?)\s*(?=,|$)', [Text.RegularExpressions.RegexOptions]::IgnoreCase)
        $databaseMatch = [regex]::Match($Header, '(?:^|,)\s*database\s*;\s*dur\s*=\s*([0-9]+(?:\.[0-9]+)?)\s*(?=,|$)', [Text.RegularExpressions.RegexOptions]::IgnoreCase)
        if (-not $serverMatch.Success -or -not $databaseMatch.Success) { return '' }
        $serverMs = 0.0
        $databaseMs = 0.0
        $style = [Globalization.NumberStyles]::AllowDecimalPoint
        $culture = [Globalization.CultureInfo]::InvariantCulture
        if (-not [double]::TryParse($serverMatch.Groups[1].Value, $style, $culture, [ref]$serverMs) -or
            -not [double]::TryParse($databaseMatch.Groups[1].Value, $style, $culture, [ref]$databaseMs)) { return '' }
        return " serverMs=$($serverMatch.Groups[1].Value) databaseMs=$($databaseMatch.Groups[1].Value)"
    } catch { return '' }
}

function Stop-SalesCoverageBackfill([string]$Entry,[string]$Reason) {
    $script:backfillHalted = $true
    $script:backfillRestorePending = $false
    Write-ConnectorHealth "$([datetimeoffset]::Now.ToString('o')) request=sales_coverage_backfill status=halted entry=$Entry reason=$Reason"
}

function Remove-PendingSalesCoverage([string]$Reason) {
    if ($script:pendingUpload.economicEvidence.purpose -ne 'sales_coverage') { return }
    if ($script:pendingUpload.economicEvidence.backfillEntry) {
        Write-ConnectorHealth "$([datetimeoffset]::Now.ToString('o')) request=sales_coverage_backfill status=retry entry=$($script:pendingUpload.economicEvidence.backfillEntry)"
        Stop-SalesCoverageBackfill ([string]$script:pendingUpload.economicEvidence.backfillEntry) 'upload_failed'
    }
    $script:pendingBackfillEntry = $null
    if (-not $script:pendingUpload.economicEvidence.backfillEntry) { $script:salesCoverageAttemptDate = (Get-SalesCoverageClock).ToString('yyyy-MM-dd') }
    $script:economicSyncError = 'Sales coverage upload dropped after repeated failure'
    $script:economicSyncDomain = 'sales_coverage'
    foreach ($key in @('economicEvidence','salesControlTotals','salesCoverageDate')) {
        if ($script:pendingUpload -is [System.Collections.IDictionary]) { $script:pendingUpload.Remove($key) }
        else { $script:pendingUpload.PSObject.Properties.Remove($key) }
    }
    if ($script:pendingUpload -is [System.Collections.IDictionary]) { $script:pendingUpload.economicSyncError = $script:economicSyncError }
    else { $script:pendingUpload | Add-Member -NotePropertyName economicSyncError -NotePropertyValue $script:economicSyncError -Force }
    if ($script:pendingUpload -is [System.Collections.IDictionary]) { $script:pendingUpload.economicSyncDomain = $script:economicSyncDomain }
    else { $script:pendingUpload | Add-Member -NotePropertyName economicSyncDomain -NotePropertyValue $script:economicSyncDomain -Force }
    $script:pendingUploadJson = $script:pendingUpload | ConvertTo-Json -Depth 6 -Compress
    $script:uploadPayloadBlocked = Test-ConnectorUploadPayloadRejected $script:uploadState $script:pendingUploadJson
    Write-ConnectorHealth "$([datetimeoffset]::Now.ToString('o')) request=sales_coverage status=dropped reason=$Reason"
    try { Save-ConnectorSnapshot $snapshotPath $script:pendingUpload }
    catch { Write-ConnectorHealth "$([datetimeoffset]::Now.ToString('o')) request=sales_coverage_snapshot status=failed" }
}

# A rejected coverage snapshot restored from disk must not block stock uploads.
if ($script:uploadPayloadBlocked) { Remove-PendingSalesCoverage 'payload_rejected' }

function Publish-CloudSnapshot([string]$Json) {
    if (Test-ConnectorUploadPayloadRejected $script:uploadState $Json) {
        $script:uploadPayloadBlocked = $true
        Remove-PendingSalesCoverage 'payload_rejected'
        return $false
    }
    $watch = [Diagnostics.Stopwatch]::StartNew()
    $payloadBytes = [Text.Encoding]::UTF8.GetByteCount($Json)
    try {
        $uploadResponse = Invoke-WebRequest -Uri $cloudSyncUrl -Method Post -ContentType 'application/json' -Headers @{ 'x-upload-key' = $cloudUploadKey } -Body $Json -UseBasicParsing -TimeoutSec 35
        $watch.Stop()
    } catch {
        $watch.Stop()
        $script:cloudUploadFailures++
        $failureCode = Get-ConnectorUploadFailureCode $_
        $script:uploadAuthBlocked = Test-ConnectorUploadAuthFailure $failureCode
        $script:uploadPayloadBlocked = Test-ConnectorUploadPayloadFailure $failureCode
        if ($script:uploadAuthBlocked) {
            $script:uploadState.blockedKeyHash = Get-StableEvidenceVersion $cloudUploadKey
        }
        if ($script:uploadPayloadBlocked) {
            $script:uploadState.rejectedPayloadHash = Get-StableEvidenceVersion $Json
        }
        if ($script:uploadAuthBlocked -or $script:uploadPayloadBlocked) {
            try { Save-ConnectorUploadState $uploadStatePath $script:uploadState }
            catch { Write-ConnectorHealth "$([datetimeoffset]::Now.ToString('o')) request=cloud_upload_state status=failed" }
        }
        $serverTimingFields = ''
        try {
            $response = $_.Exception.Response
            if ($response -and $response.Headers) {
                $timingHeader = $response.Headers['server-timing']
                if (-not $timingHeader) { $timingHeader = $response.Headers['Server-Timing'] }
                $serverTimingFields = Get-ServerTimingFields ([string]$timingHeader)
            }
        } catch { $serverTimingFields = '' }
        Write-ConnectorHealth "$([datetimeoffset]::Now.ToString('o')) request=cloud_upload durationMs=$($watch.ElapsedMilliseconds) bytes=$payloadBytes$serverTimingFields consecutiveFailures=$($script:cloudUploadFailures) status=failed failure=$failureCode"
        $failedPurpose = $null
        $failed = $null
        try { $failed = $Json | ConvertFrom-Json -ErrorAction Stop; $failedPurpose = $failed.economicEvidence.purpose } catch { $failedPurpose = $null }
        if ($failed.economicEvidence.schemaVersion -eq 2) {
            $script:economicDeltaForceFull = $true
            $script:economicIndex = $null
            $script:pendingEconomicIndex = $null
            foreach ($path in @($economicIndexPath, "$economicIndexPath.bak")) {
                try { Remove-Item -LiteralPath $path -Force -ErrorAction Stop } catch { }
            }
            Write-ConnectorHealth "$([datetimeoffset]::Now.ToString('o')) request=economic_delta status=fallback"
            $fullEvidence = $script:lastEconomicEvidence
            $replacement = $null
            if ($null -ne $fullEvidence) {
                $replacement = ConvertTo-EconomicEvidenceDelta $fullEvidence $null ([datetimeoffset]::UtcNow)
                if ($null -eq $replacement) {
                    Write-ConnectorHealth "$([datetimeoffset]::Now.ToString('o')) request=economic_evidence status=skipped reason=full_upload_over_cap count=$(@($fullEvidence.vouchers).Count)"
                }
            }
            $failed.economicEvidence = if ($replacement) { $replacement.document } else { $null }
            if ($replacement) {
                $istDate = [datetimeoffset]::UtcNow.ToOffset([timespan]::FromMinutes(330)).ToString('yyyy-MM-dd')
                $script:pendingEconomicIndex = New-EconomicEvidenceIndex $fullEvidence $companyName $true $null $istDate
            }
            $script:pendingUpload = $failed
            $script:pendingUploadJson = $failed | ConvertTo-Json -Depth 6 -Compress
            $script:lastReorderData = $failed
            $script:lastReorderJson = $script:pendingUploadJson
            try { Save-ConnectorSnapshot $snapshotPath $failed }
            catch { Write-ConnectorHealth "$([datetimeoffset]::Now.ToString('o')) request=economic_delta_snapshot status=failed" }
        }
        if ($failedPurpose -eq 'sales_coverage') {
            $script:salesCoverageUploadFailures++
            $script:salesCoverageUploadAttemptDate = (Get-SalesCoverageClock).ToString('yyyy-MM-dd')
            if ($script:uploadPayloadBlocked) { Remove-PendingSalesCoverage 'payload_rejected' }
            elseif ($script:salesCoverageUploadFailures -ge 3) { Remove-PendingSalesCoverage 'upload_failures' }
        }
        # The local dashboard must remain usable even when the internet is down.
        if ($script:uploadAuthBlocked) {
            Write-Host 'Cloud upload authorization was rejected. The saved snapshot is retained; correct the upload key and restart the connector.' -ForegroundColor DarkYellow
        } elseif ($script:uploadPayloadBlocked) {
            Write-Host 'Cloud rejected the snapshot as invalid or too large. The local snapshot is retained; upload is paused until the data changes.' -ForegroundColor DarkYellow
        } else {
            Write-Host 'Cloud upload pending; the saved snapshot will be retried.' -ForegroundColor DarkYellow
        }
        return $false
    }
    # Cloud acceptance clears rejection flags even if saving the local receipt fails.
    # Advance the acknowledgement only after its atomic disk write succeeds.
    $script:uploadAuthBlocked = $false
    $script:uploadPayloadBlocked = $false
    $script:uploadState.blockedKeyHash = $null
    $script:uploadState.rejectedPayloadHash = $null
    $receipt = [ordered]@{
        company = $script:uploadState.company; kind = 'cloud_upload_state_v1'
        ackedHash = Get-StableEvidenceVersion $Json; blockedKeyHash = $null; rejectedPayloadHash = $null
    }
    $uploaded=$null
    try { $uploaded=$Json | ConvertFrom-Json -ErrorAction Stop } catch { $uploaded=$null }
    if($uploaded.economicEvidence.purpose -eq 'sales_coverage' -and $uploaded.salesCoverageDate){
        try{
            $coverageState=@{company=$companyName;lastSalesCoverageDate=[string]$uploaded.salesCoverageDate}
            Save-ConnectorSnapshot $salesCoverageStatePath $coverageState
            $script:salesCoverageState=$coverageState
            $script:salesCoverageUploadFailures=0
        }catch{
            Write-ConnectorHealth "$([datetimeoffset]::Now.ToString('o')) request=sales_coverage_state status=failed"
            return $false
        }
        if ($uploaded.economicEvidence.backfillEntry) {
            $entry = [string]$uploaded.economicEvidence.backfillEntry
            try {
                Remove-SalesCoverageBackfillEntry $salesCoverageBackfillPath $entry
                $script:pendingBackfillEntry = $null
                Write-ConnectorHealth "$([datetimeoffset]::Now.ToString('o')) request=sales_coverage_backfill status=done entry=$entry"
            } catch {
                Write-ConnectorHealth "$([datetimeoffset]::Now.ToString('o')) request=sales_coverage_backfill status=failed entry=$entry"
                Stop-SalesCoverageBackfill $entry 'queue_update_failed'
            }
        }
    }
    # Save coverage success before the generic receipt: a restart must not treat
    # this generation as acknowledged while its daily coverage state is missing.
    try { Save-ConnectorUploadState $uploadStatePath $receipt }
    catch {
        $script:cloudUploadFailures++
        Write-ConnectorHealth "$([datetimeoffset]::Now.ToString('o')) request=cloud_upload_receipt bytes=$payloadBytes status=failed"
        Write-Host 'Cloud accepted the snapshot, but its local receipt could not be saved; the snapshot will be retried.' -ForegroundColor DarkYellow
        return $false
    }
    $script:uploadState = $receipt
    $script:cloudUploadFailures = 0
    $script:uploadAuthBlocked = $false
    $script:uploadPayloadBlocked = $false
    $serverTimingFields = ''
    try {
        if ($uploadResponse -and $uploadResponse.Headers) {
            $timingHeader = $uploadResponse.Headers['server-timing']
            if (-not $timingHeader) { $timingHeader = $uploadResponse.Headers['Server-Timing'] }
            $serverTimingFields = Get-ServerTimingFields ([string]$timingHeader)
        }
    } catch { $serverTimingFields = '' }
    $economicVoucherCount = $null
    if ($null -ne $uploaded -and $null -ne $uploaded.economicEvidence -and $null -ne $uploaded.economicEvidence.vouchers) {
        $economicVoucherCount = @($uploaded.economicEvidence.vouchers).Count
    }
    $economicVoucherField = if ($null -ne $economicVoucherCount) { " economicVouchers=$economicVoucherCount" } else { '' }
    if ($null -ne $uploaded.economicEvidence.manifest) { $economicVoucherField += " economicManifest=$(@($uploaded.economicEvidence.manifest).Count)" }
    $economicEvidenceAckedField = if ($null -eq $uploaded.economicEvidence -and $null -ne $script:lastEconomicEvidence -and -not [string]::IsNullOrEmpty([string]$script:lastEconomicEvidence.sourceVersion) -and [string]::Equals([string]$script:lastEconomicEvidence.sourceVersion, $script:economicEvidenceAckedVersion, [StringComparison]::Ordinal)) { ' economicEvidence=acked' } else { '' }
    $pricingHistoryAckedField = if ($null -ne $uploaded -and $null -eq $uploaded.pricingHistory -and $null -ne $script:pricingHistoryAckedHash) { ' pricingHistory=acked' } else { '' }
    if ($null -ne $uploaded -and $null -ne $uploaded.pricingHistory -and $null -ne $script:pendingPricingHistoryHash) {
        $script:pricingHistoryAckedHash = $script:pendingPricingHistoryHash
        $script:pricingHistoryDeferrals = 0
    }
    if ($null -ne $uploaded.economicEvidence -and $uploaded.economicEvidence.purpose -ne 'sales_coverage' -and -not [string]::IsNullOrEmpty([string]$uploaded.economicEvidence.sourceVersion)) {
        $script:economicEvidenceAckedVersion = [string]$uploaded.economicEvidence.sourceVersion
        if ($null -ne $script:pendingEconomicIndex -and [string]$uploaded.economicEvidence.sourceVersion -ceq [string]$script:pendingEconomicIndex.baseVersion) {
            Save-EconomicEvidenceIndex $script:pendingEconomicIndex
        }
    }
    if ($economicEvidenceAckedField -or $pricingHistoryAckedField) {
        Write-ConnectorHealth "$([datetimeoffset]::Now.ToString('o')) request=cloud_upload durationMs=$($watch.ElapsedMilliseconds) bytes=$payloadBytes$serverTimingFields$economicVoucherField$economicEvidenceAckedField$pricingHistoryAckedField consecutiveFailures=0 status=ok"
    } else {
        Write-ConnectorHealth "$([datetimeoffset]::Now.ToString('o')) request=cloud_upload durationMs=$($watch.ElapsedMilliseconds) bytes=$payloadBytes$serverTimingFields$economicVoucherField consecutiveFailures=0 status=ok"
    }
    if ($null -ne $economicVoucherCount -and $economicVoucherCount -ge 1900) {
        Write-ConnectorHealth "$([datetimeoffset]::Now.ToString('o')) request=economic_voucher_headroom status=warning count=$economicVoucherCount limit=2000"
    }
    Write-Host "Cloud snapshot updated." -ForegroundColor DarkGreen
    return $true
}

function Get-Number([string]$Text) {
    if ($Text -match '-?[0-9,]+(?:\.[0-9]+)?') { return [double]($matches[0] -replace ',', '') }
    return 0
}

function Invoke-Tally([string]$Body, [int]$TimeoutSeconds = 15, [string]$MetricName = '') {
    $requests=[regex]::Matches($Body,'(?is)<TALLYREQUEST\s*>(.*?)</TALLYREQUEST\s*>')
    if ($requests.Count -ne 1 -or [regex]::Matches($Body,'(?i)<TALLYREQUEST\b').Count -ne 1 -or $requests[0].Groups[1].Value.Trim() -ine 'Export' -or $Body -match '(?i)IMPORTDATA|\bACTION\s*=') {
        Write-ConnectorHealth "$([datetimeoffset]::Now.ToString('o')) request=tally status=refused reason=read_only"
        throw 'Refused: StockFlow only reads from Tally'
    }
    $requestName = if ($MetricName) { $MetricName } elseif ($Body -match 'DashboardSalesVouchers') { 'sales' } elseif ($Body -match 'DashboardCustomerLedgers') { 'customers' } elseif ($Body -match 'DashboardItems') { 'catalog' } elseif ($Body -match 'StockFlowCompanyIdentity') { 'company' } else { 'reorder' }
    $watch = [Diagnostics.Stopwatch]::StartNew()
    try {
        $response = Invoke-WebRequest -Uri 'http://127.0.0.1:9000' -Method Post -ContentType 'application/xml' -Body $Body -UseBasicParsing -TimeoutSec $TimeoutSeconds
        $watch.Stop()
        $script:tallyFailures[$requestName] = 0
        Write-ConnectorHealth "$([datetimeoffset]::Now.ToString('o')) request=$requestName durationMs=$($watch.ElapsedMilliseconds) bytes=$($response.RawContentLength) consecutiveFailures=0 status=ok"
        return $response.Content
    } catch {
        $watch.Stop()
        $previousFailures = if ($script:tallyFailures.ContainsKey($requestName)) { [int]$script:tallyFailures[$requestName] } else { 0 }
        $script:tallyFailures[$requestName] = $previousFailures + 1
        Write-ConnectorHealth "$([datetimeoffset]::Now.ToString('o')) request=$requestName durationMs=$($watch.ElapsedMilliseconds) bytes=0 consecutiveFailures=$($script:tallyFailures[$requestName]) status=failed"
        throw
    }
}

function Get-TallyCatalogDocument {
    if ($script:lastCatalogData -and (Get-Date) -lt $script:nextCatalogRead) {
        return [string]$script:lastCatalogData.document
    }
    $script:nextCatalogRead = (Get-Date).AddMinutes($CatalogSyncMinutes)
    $catalogXml = '<ENVELOPE><HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>COLLECTION</TYPE><ID>DashboardItems</ID></HEADER><BODY><DESC><STATICVARIABLES><SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT><SVCURRENTCOMPANY>SUPRABHA DISTRIBUTORS</SVCURRENTCOMPANY></STATICVARIABLES><TDL><TDLMESSAGE><COLLECTION NAME="DashboardItems"><TYPE>StockItem</TYPE><FETCH>Name,Parent,BaseUnits,ClosingBalance</FETCH></COLLECTION><COLLECTION NAME="DashboardGroups"><TYPE>StockGroup</TYPE><FETCH>Name,Parent</FETCH></COLLECTION></TDLMESSAGE></TDL></DESC></BODY></ENVELOPE>'
    try {
        $document = Invoke-Tally $catalogXml
        [xml]$catalogDoc = $document
        if ($catalogDoc.SelectSingleNode('//LINEERROR') -or -not $catalogDoc.SelectSingleNode('//COLLECTION') -or -not $catalogDoc.SelectSingleNode('//STOCKITEM')) {
            throw 'Catalog export did not contain stock items.'
        }
        Write-ConnectorHealth "$([datetimeoffset]::Now.ToString('o')) domain=catalog count=$($catalogDoc.SelectNodes('//STOCKITEM').Count) status=accepted"
        $fresh = @{ company = $companyName; fetchedAtIso = [datetimeoffset]::UtcNow.ToString('o'); document = $document }
        Save-ConnectorSnapshot $catalogPath $fresh
        $script:lastCatalogData = $fresh
        return $document
    } catch {
        $script:nextCatalogRead = (Get-Date).AddMinutes($SyncMinutes)
        if ($script:lastCatalogData) {
            Write-Host 'Catalog refresh failed; retaining the saved product directory.' -ForegroundColor DarkYellow
            return [string]$script:lastCatalogData.document
        }
        throw
    }
}

function Get-TallyCustomers {
    if ($script:lastCustomerData -and (Get-Date) -lt $script:nextCustomerRead) {
        return @($script:lastCustomerData.customers)
    }
    $script:nextCustomerRead = (Get-Date).AddMinutes($CustomerSyncMinutes)
    $ledgerXml = '<ENVELOPE><HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>COLLECTION</TYPE><ID>DashboardCustomerLedgers</ID></HEADER><BODY><DESC><STATICVARIABLES><SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT><SVCURRENTCOMPANY>SUPRABHA DISTRIBUTORS</SVCURRENTCOMPANY></STATICVARIABLES><TDL><TDLMESSAGE><COLLECTION NAME="DashboardCustomerLedgers"><TYPE>Ledger</TYPE><CHILDOF>Sundry Debtors</CHILDOF><BELONGSTO>Yes</BELONGSTO><FETCH>Name,GUID,MailingName,LedgerPhone,LedgerMobile,Address,StateName,PinCode,ClosingBalance</FETCH></COLLECTION></TDLMESSAGE></TDL></DESC></BODY></ENVELOPE>'
    try {
        [xml]$ledgerDoc = Invoke-Tally $ledgerXml
        if ($ledgerDoc.SelectSingleNode('//LINEERROR') -or -not $ledgerDoc.SelectSingleNode('//COLLECTION')) {
            throw 'Customer export did not contain a successful collection.'
        }
        $customers = @(foreach ($ledger in $ledgerDoc.SelectNodes('//LEDGER')) {
            $name = ([string]$ledger.GetAttribute('NAME')).Trim()
            if (-not $name) { continue }
            ConvertTo-TallyCustomerRecord $ledger
        })
        $customers = @($customers | Sort-Object name)
        if (-not $customers.Count) { throw 'Customer export was empty; retaining the last successful customer directory.' }
        Write-ConnectorHealth "$([datetimeoffset]::Now.ToString('o')) domain=customers count=$($customers.Count) status=accepted"
        $fresh = @{ company = $companyName; fetchedAtIso = [datetimeoffset]::UtcNow.ToString('o'); customers = $customers }
        Save-ConnectorSnapshot $customerPath $fresh
        $script:lastCustomerData = $fresh
        return $customers
    } catch {
        $script:nextCustomerRead = (Get-Date).AddMinutes($SyncMinutes)
        if ($script:lastCustomerData) {
            Write-Host 'Customer refresh failed; retaining the saved customer directory.' -ForegroundColor DarkYellow
            return @($script:lastCustomerData.customers)
        }
        throw
    }
}

function Get-TallySalesData {
    $result = @{}
    $invoices = @()
    try {
        $today = (Get-Date).Date
        $invoiceFromDate = $today.AddDays(-180).ToString('yyyyMMdd')
        $financialYear = if ($today.Month -ge 4) { $today.Year } else { $today.Year - 1 }
        $fromDate = [datetime]::new($financialYear - 5, 4, 1).ToString('yyyyMMdd')
        $cachedSales = Read-TrustedSalesSnapshotWithBackup $salesPath $companyName
        if ($cachedSales -and $null -eq $cachedSales.records -and $cachedSales.document) {
            $cachedSales = @{
                company = $companyName; fetchedAtIso = [string]$cachedSales.fetchedAtIso; sourceScope = 'sales_vouchers_v1'
                catalog = @(); tallyInvoices = @(); records = @(Convert-LegacySalesRecords ([string]$cachedSales.document))
                fullScannedAt = [string]$cachedSales.fullScannedAt
            }
            Save-ConnectorSnapshot $salesPath $cachedSales
        }
        $fullScan = [bool]$RebuildSalesHistory
        if (-not $cachedSales) {
            $cachedSales = @{ company = $companyName; sourceScope = 'sales_vouchers_v1'; records = @(); fullScannedAt = $null }
        }
        $baseline = @{}
        if ($cachedSales.baselineLastSupply) {
            foreach ($property in $cachedSales.baselineLastSupply.psobject.Properties) { $baseline[$property.Name] = $property.Value }
        }
        $salesWindow = $null
        if (-not $fullScan) {
            $salesWindow = Get-SalesWindow $today ([string]$cachedSales.reconciledAt) $SalesRecentDays 30 $SalesReconcileHours
            $fromDate = $salesWindow.fromDate
        }
        foreach ($item in $baseline.Keys) {
            if ([string]$baseline[$item].dateKey -lt $fromDate) { $result[$item] = $baseline[$item] }
        }
        $toDate = $today.ToString('yyyyMMdd')
        $salesXml = '<ENVELOPE><HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>COLLECTION</TYPE><ID>DashboardSalesVouchers</ID></HEADER><BODY><DESC><STATICVARIABLES><SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT><SVCURRENTCOMPANY>SUPRABHA DISTRIBUTORS</SVCURRENTCOMPANY><SVFROMDATE>__FROM_DATE__</SVFROMDATE><SVTODATE>__TO_DATE__</SVTODATE></STATICVARIABLES><TDL><TDLMESSAGE><COLLECTION NAME="DashboardSalesVouchers" ISINITIALIZE="Yes"><TYPE>Voucher</TYPE><CHILDOF>Sales</CHILDOF><BELONGSTO>Yes</BELONGSTO><FETCH>Date,VoucherNumber,VoucherTypeName,Reference,MasterID,PartyLedgerName,PartyName,BasicBuyerName,IsCancelled,IsOptional,AllInventoryEntries.StockItemName,AllInventoryEntries.BilledQty,AllInventoryEntries.ActualQty,AllInventoryEntries.Rate,AllInventoryEntries.Amount</FETCH></COLLECTION></TDLMESSAGE></TDL></DESC></BODY></ENVELOPE>'
        $salesXml = $salesXml.Replace('__FROM_DATE__', $fromDate).Replace('__TO_DATE__', $toDate)
        $salesXml = $salesXml.Replace('<SVFROMDATE>', '<SVFROMDATE TYPE="Date">').Replace('<SVTODATE>', '<SVTODATE TYPE="Date">')
        $salesXml = $salesXml.Replace('</COLLECTION>', '<FILTER>StockFlowSalesPeriod</FILTER></COLLECTION><SYSTEM TYPE="Formulae" NAME="StockFlowSalesPeriod">$Date &gt;= ##SVFromDate AND $Date &lt;= ##SVToDate</SYSTEM>')
        $salesMetric = if ($fullScan) { 'sales_full' } elseif ($salesWindow.reconciliation) { 'sales_reconcile' } else { 'sales_recent' }
        $salesContent = Invoke-Tally $salesXml -TimeoutSeconds $(if ($fullScan) { 60 } else { 15 }) -MetricName $salesMetric
        # Some Tally releases emit UDF-prefixed nodes without declaring the XML
        # namespace. Rename only that prefix so the voucher payload remains valid XML.
        $salesContent = [regex]::Replace($salesContent, '(<\/?)(?i:UDF):', '$1UDF_')
        $salesContent = [regex]::Replace($salesContent, '(\s)(?i:UDF):([A-Za-z0-9_.-]+)=', '$1UDF_$2=')
        [xml]$salesDoc = $salesContent
        if ($salesDoc.SelectSingleNode('//LINEERROR') -or -not $salesDoc.SelectSingleNode('//COLLECTION')) {
            throw 'Sales export did not contain a successful collection.'
        }
        foreach ($dateNode in $salesDoc.SelectNodes('//VOUCHER/DATE')) {
            if ($dateNode.InnerText -lt $fromDate -or $dateNode.InnerText -gt $toDate) {
                throw 'Tally ignored the sales date window; refusing to merge an unbounded export.'
            }
        }
        $incomingRecords = @(Convert-LegacySalesRecords $salesDoc.OuterXml)
        $skippedIdentity = $salesDoc.SelectNodes('//VOUCHER').Count - $incomingRecords.Count
        if ($skippedIdentity) {
            Write-ConnectorHealth "$([datetimeoffset]::Now.ToString('o')) request=sales_identity skipped=$skippedIdentity status=warning"
        }
        $salesRecords = if ($fullScan) { @($incomingRecords) } else { @(Merge-SalesRecords $cachedSales.records $incomingRecords $fromDate) }
        foreach ($voucher in $salesRecords) {
            if ($voucher.cancelled -or $voucher.optional) { continue }
            $dateKey = ([string]$voucher.date -replace '[^0-9]', '')
            if ($dateKey.Length -ne 8) { continue }
            $party = [string]$voucher.party
            $voucherNumber = [string]$voucher.voucherNumber
            if ($voucherNumber -and $dateKey -ge $invoiceFromDate) {
                # Reuse line details already present in the durable sales cache.
                # This enables OMS reconciliation without another Tally request.
                # Commercial rates stay in pricingHistory and never enter normal order payloads.
                $safeInvoiceLines = @($voucher.lineItems | ForEach-Object { [ordered]@{ itemName = $_.itemName; quantity = $_.quantity } })
                $invoices += [ordered]@{ voucherNumber = $voucherNumber; reference = $voucher.reference; party = $party; date = $dateKey; masterId = $voucher.masterId; lineItems = $safeInvoiceLines }
            }
            foreach ($entry in @($voucher.lineItems)) {
                $itemName = [string]$entry.itemName
                if (-not $itemName) { continue }
                $existing = $result[$itemName]
                if ($existing -and $existing.dateKey -gt $dateKey) { continue }
                $quantity = [double]$entry.quantity
                $displayDate = $dateKey
                try { $displayDate = [datetime]::ParseExact($dateKey, 'yyyyMMdd', $null).ToString('dd MMM yyyy') } catch { }
                $result[$itemName] = [ordered]@{ dateKey = $dateKey; party = $party; quantity = $quantity; date = $displayDate }
            }
        }
    } catch {
        Write-Host "Last supplied details were not available in this refresh: $($_.Exception.Message)" -ForegroundColor DarkYellow
        throw # Do not replace a complete snapshot with empty invoice history.
    }
    $salesFetchedAtIso = [datetimeoffset]::UtcNow.ToString('o')
    Save-ConnectorSnapshot $salesPath @{
        company = $companyName; fetchedAtIso = $salesFetchedAtIso; sourceScope = 'sales_vouchers_v1'
        catalog = @(); tallyInvoices = @(); records = @($salesRecords); baselineLastSupply = $baseline
        fullScannedAt = if ($fullScan) { [datetimeoffset]::UtcNow.ToString('o') } else { $cachedSales.fullScannedAt }
        reconciledAt = if ($fullScan -or ($salesWindow -and $salesWindow.reconciliation)) { [datetimeoffset]::UtcNow.ToString('o') } else { $cachedSales.reconciledAt }
    }
    Write-ConnectorHealth "$([datetimeoffset]::Now.ToString('o')) domain=sales records=$(@($salesRecords).Count) invoices=$(@($invoices).Count) status=accepted"
    $script:RebuildSalesHistory = $false
    return [ordered]@{ lastSupply = $result; invoices = @($invoices); records = @($salesRecords); fetchedAtIso = $salesFetchedAtIso }
}

function Get-ReorderData {
    # Share the same snapshot across automatic and browser refresh requests.
    # Never advance fetchedAt when returning cached data.
    if ($script:lastReorderData -and (Get-Date) -lt $script:nextReorderRead) {
        return $script:lastReorderData
    }
    $script:nextReorderRead = (Get-Date).AddMinutes($SyncMinutes)
    try {
        if (Test-ConnectorUploadPayloadRejected $script:uploadState $script:pendingUploadJson) {
            Remove-PendingSalesCoverage 'payload_rejected'
        }
        $fresh = Read-ReorderData
        $retainCoverage=$script:pendingUpload -and $script:pendingUpload.economicEvidence.purpose -eq 'sales_coverage'
        if($retainCoverage){
            $fresh.economicEvidence=$script:pendingUpload.economicEvidence
            $fresh.salesControlTotals=$script:pendingUpload.salesControlTotals
            $fresh.salesCoverageDate=$script:pendingUpload.salesCoverageDate
        } elseif($fresh.economicEvidence.purpose -eq 'sales_coverage') {
            $script:salesCoverageUploadFailures=0
            $script:salesCoverageUploadAttemptDate=$null
        }
        $freshJson = $fresh | ConvertTo-Json -Depth 6 -Compress
        Save-ConnectorSnapshot $snapshotPath $fresh
        if($fresh.economicEvidence.purpose -eq 'sales_coverage'){$script:salesCoverageAttemptDate=$fresh.salesCoverageDate}
        $script:lastReorderData = $fresh
        $script:lastReorderJson = $freshJson
        $script:pendingUpload = $fresh
        $script:pendingUploadJson = $script:lastReorderJson
        $script:uploadPayloadBlocked = Test-ConnectorUploadPayloadRejected $script:uploadState $script:pendingUploadJson
        return $fresh
    } catch {
        if ($script:lastReorderData) {
            Write-Host 'Tally refresh failed; retaining the last successful snapshot and its timestamp.' -ForegroundColor DarkYellow
        }
        throw
    }
}

function Get-TallyPurchaseData {
    if ($script:lastPurchaseData -and (Get-Date) -lt $script:nextPurchaseRead) {
        return @($script:lastPurchaseData.records)
    }
    $script:nextPurchaseRead = (Get-Date).AddMinutes($PurchaseSyncMinutes)
    $today = (Get-Date).Date
    $cached = Get-TrustedPurchaseSnapshot (Read-ConnectorSnapshot $purchasePath $companyName) $companyName
    if (-not $cached) {
        $cached = @{ company = $companyName; sourceScope = 'purchase_vouchers_v1'; records = @(); reconciledAt = $null }
    }
    $window = Get-SalesWindow $today ([string]$cached.reconciledAt) 14 90 24
    $fromDate = if (@($cached.records).Count) { $window.fromDate } else { $today.AddDays(-365).ToString('yyyyMMdd') }
    $toDate = $today.ToString('yyyyMMdd')
    $purchaseXml = '<ENVELOPE><HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>COLLECTION</TYPE><ID>DashboardPurchaseVouchers</ID></HEADER><BODY><DESC><STATICVARIABLES><SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT><SVCURRENTCOMPANY>SUPRABHA DISTRIBUTORS</SVCURRENTCOMPANY><SVFROMDATE TYPE="Date">__FROM_DATE__</SVFROMDATE><SVTODATE TYPE="Date">__TO_DATE__</SVTODATE></STATICVARIABLES><TDL><TDLMESSAGE><COLLECTION NAME="DashboardPurchaseVouchers" ISINITIALIZE="Yes"><TYPE>Voucher</TYPE><CHILDOF>Purchase</CHILDOF><BELONGSTO>Yes</BELONGSTO><FETCH>Date,VoucherNumber,VoucherTypeName,Reference,MasterID,PartyLedgerName,IsCancelled,IsOptional,AllInventoryEntries.StockItemName,AllInventoryEntries.BilledQty,AllInventoryEntries.ActualQty,AllInventoryEntries.Rate,AllInventoryEntries.Amount</FETCH><FILTER>StockFlowPurchasePeriod</FILTER></COLLECTION><SYSTEM TYPE="Formulae" NAME="StockFlowPurchasePeriod">$Date &gt;= ##SVFromDate AND $Date &lt;= ##SVToDate</SYSTEM></TDLMESSAGE></TDL></DESC></BODY></ENVELOPE>'
    $purchaseXml = $purchaseXml.Replace('__FROM_DATE__', $fromDate).Replace('__TO_DATE__', $toDate)
    try {
        $content = Invoke-Tally $purchaseXml -TimeoutSeconds 20 -MetricName 'purchase_costs'
        $content = [regex]::Replace($content, '(<\/?)(?i:UDF):', '$1UDF_')
        $content = [regex]::Replace($content, '(\s)(?i:UDF):([A-Za-z0-9_.-]+)=', '$1UDF_$2=')
        [xml]$document = $content
        if ($document.SelectSingleNode('//LINEERROR') -or -not $document.SelectSingleNode('//COLLECTION')) { throw 'Purchase export did not contain a successful collection.' }
        foreach ($dateNode in $document.SelectNodes('//VOUCHER/DATE')) {
            if ($dateNode.InnerText -lt $fromDate -or $dateNode.InnerText -gt $toDate) { throw 'Tally ignored the purchase date window; refusing to merge an unbounded export.' }
        }
        $incoming = @(Convert-LegacySalesRecords $document.OuterXml 'purchase')
        $records = @(Merge-SalesRecords $cached.records $incoming $fromDate)
        $fresh = @{
            company = $companyName; fetchedAtIso = [datetimeoffset]::UtcNow.ToString('o'); sourceScope = 'purchase_vouchers_v1'
            catalog = @(); tallyInvoices = @(); records = $records
            reconciledAt = if ($window.reconciliation) { [datetimeoffset]::UtcNow.ToString('o') } else { $cached.reconciledAt }
        }
        Save-ConnectorSnapshot $purchasePath $fresh
        $script:lastPurchaseData = $fresh
        Write-ConnectorHealth "$([datetimeoffset]::Now.ToString('o')) domain=purchase_costs records=$($records.Count) status=accepted"
        return $records
    } catch {
        $script:nextPurchaseRead = (Get-Date).AddMinutes($SyncMinutes)
        if ($script:lastPurchaseData) {
            Write-Host 'Purchase-cost refresh failed; retaining the saved pricing evidence.' -ForegroundColor DarkYellow
            return @($script:lastPurchaseData.records)
        }
        throw
    }
}

function Resolve-ReorderGroup([string]$GroupName, [hashtable]$GroupParents, [string]$DiasysGroup) {
    if ($GroupName -in @('SYS 480', 'SYS Aurora', 'Sysmex')) { return $GroupName }
    $cursor = $GroupName
    $seen = @{}
    while ($cursor -and -not $seen.ContainsKey($cursor)) {
        if ($cursor -eq $DiasysGroup) { return $DiasysGroup }
        $seen[$cursor] = $true
        $cursor = $GroupParents[$cursor]
    }
    $GroupName = $GroupName.Trim()
    if (-not $GroupName) { return 'Uncategorised' }
    return $GroupName
}

function Get-ReorderGroupList([string[]]$Preferred, $Rows) {
    $groups = New-Object 'System.Collections.Generic.List[string]'
    $otherGroups = New-Object 'System.Collections.Generic.List[string]'
    $seen = [System.Collections.Generic.HashSet[string]]::new([StringComparer]::OrdinalIgnoreCase)
    foreach ($group in $Preferred) {
        if ($seen.Add($group)) { $groups.Add($group) }
    }
    foreach ($row in $Rows) {
        $group = [string]$row.group
        if ($seen.Add($group)) { $otherGroups.Add($group) }
    }
    $otherGroups.Sort([StringComparer]::OrdinalIgnoreCase)
    $groups.AddRange($otherGroups)
    return ,$groups.ToArray()
}

function Read-ReorderData {
    $today = (Get-Date).Date
    $financialYear = if ($today.Month -ge 4) { $today.Year } else { $today.Year - 1 }
    $historyFrom = [datetime]::new($financialYear - 5, 4, 1)
    $companyXml = '<ENVELOPE><HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>COLLECTION</TYPE><ID>StockFlowCompanyIdentity</ID></HEADER><BODY><DESC><STATICVARIABLES><SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT><SVCURRENTCOMPANY>SUPRABHA DISTRIBUTORS</SVCURRENTCOMPANY></STATICVARIABLES><TDL><TDLMESSAGE><COLLECTION NAME="StockFlowCompanyIdentity"><TYPE>Company</TYPE><FETCH>Name</FETCH><FILTER>StockFlowTargetCompany</FILTER></COLLECTION><SYSTEM TYPE="Formulae" NAME="StockFlowTargetCompany">$Name = ##SVCurrentCompany</SYSTEM></TDLMESSAGE></TDL></DESC></BODY></ENVELOPE>'
    $reportXml = '<ENVELOPE><HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>DATA</TYPE><ID>Reorder Status</ID></HEADER><BODY><DESC><STATICVARIABLES><SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT><SVCURRENTCOMPANY>SUPRABHA DISTRIBUTORS</SVCURRENTCOMPANY></STATICVARIABLES></DESC></BODY></ENVELOPE>'
    [xml]$companyDoc = Invoke-Tally $companyXml
    Assert-TallyCompanyIdentity $companyDoc $companyName
    [xml]$stockDoc = Get-TallyCatalogDocument
    [xml]$reportDoc = Invoke-Tally $reportXml
    $customers = Get-TallyCustomers
    $salesData = Get-TallySalesData
    $purchaseRecords = Get-TallyPurchaseData
    $lastSupplyMap = $salesData.lastSupply
    $pricingSales = @(Get-PricingSalesEvidence $salesData.records $customers)
    $pricingPurchaseCosts = @(Get-PricingPurchaseCostEvidence $purchaseRecords)
    $supplierPrices = @(Get-SupplierPurchasePriceEvidence $purchaseRecords)
    $coverage=$null;$coverageDate=$null
    if (-not $DisableInstrumentEconomics -and (Get-Date) -ge $script:nextEconomicRead) {
        $script:nextEconomicRead=(Get-Date).AddMinutes($PurchaseSyncMinutes)
        $coverageNow=[datetimeoffset]::UtcNow
        $istDate=(Get-SalesCoverageClock $coverageNow).ToString('yyyy-MM-dd')
        $coverageDue=-not $DisableSalesCoverage -and $script:pendingUpload.economicEvidence.purpose -ne 'sales_coverage' -and $script:salesCoverageAttemptDate -ne $istDate -and (Test-SalesCoverageDue $script:salesCoverageState $coverageNow)
        $backfillDue=-not $coverageDue -and -not $DisableSalesCoverage -and -not $script:backfillHalted -and -not $script:backfillRestorePending -and $script:pendingUpload.economicEvidence.purpose -ne 'sales_coverage' -and [string]$script:salesCoverageState.lastSalesCoverageDate -ge (Get-SalesCoverageClock $coverageNow).AddDays(-1).ToString('yyyy-MM-dd') -and -not (Test-SalesCoverageDue $script:salesCoverageState $coverageNow) -and ($backfillNow=Get-NextSalesCoverageBackfill $salesCoverageBackfillPath $companyName)
        try {
            $ledgerRoles=@{}
            $rolePath=Join-Path $stateDirectory 'economic-ledger-roles.json'
            if (Test-Path -LiteralPath $rolePath) {
                $configured=Get-Content -LiteralPath $rolePath -Raw | ConvertFrom-Json
                foreach($property in $configured.PSObject.Properties){$ledgerRoles[$property.Name]=[string]$property.Value}
            }
            $voucherRoles=@{}
            $voucherRolePath=Join-Path $stateDirectory 'economic-voucher-roles.json'
            if (Test-Path -LiteralPath $voucherRolePath) {
                $voucherRoleDocument=Get-Content -LiteralPath $voucherRolePath -Raw | ConvertFrom-Json
                foreach($property in $voucherRoleDocument.PSObject.Properties){$voucherRoles[$property.Name]=[string]$property.Value}
            }
            if($coverageDue){
                $script:pendingBackfillEntry=$null
                $coverage=Read-TallySalesCoverage $companyName $ledgerRoles $voucherRoles $coverageNow
                $coverageDate=$istDate
                # Restore the normal envelope on the next cycle, not after four hours.
                $script:nextEconomicRead=Get-Date
            }elseif($backfillDue){
                $script:pendingBackfillEntry=$backfillNow.ToString('yyyy-MM-dd',[Globalization.CultureInfo]::InvariantCulture)
                $coverage=Read-TallySalesCoverage $companyName $ledgerRoles $voucherRoles -Now $backfillNow
                $coverage.economicEvidence.backfillEntry=$script:pendingBackfillEntry
                # A history window must not mark today's regular coverage as done.
                $coverageDate=[string]$script:salesCoverageState.lastSalesCoverageDate
                # Restore the normal envelope on the next cycle, not after four hours.
                $script:nextEconomicRead=Get-Date
                $script:backfillRestorePending=$true
            }else{
                $script:lastEconomicEvidence=Read-TallyEconomicEvidence $companyName $EconomicHistoryMonths $ledgerRoles $voucherRoles $EconomicPurchaseHistoryMonths
                # After the restore cycle, take the next queued window on the following cycle.
                if($script:backfillRestorePending){$script:backfillRestorePending=$false;$script:nextEconomicRead=Get-Date}
            }
            $script:economicSyncError=$null
            $script:economicSyncDomain=$null
        } catch {
            $script:economicSyncError=$_.Exception.Message
            $domain=if($coverageDue -or $backfillDue){'sales_coverage'}else{'instrument_economics'}
            $script:economicSyncDomain=$domain
            if($backfillDue){Stop-SalesCoverageBackfill $script:pendingBackfillEntry 'read_failed'}
            Write-ConnectorHealth "$([datetimeoffset]::Now.ToString('o')) domain=$domain status=failed reason=$($script:economicSyncError)"
        }
    }
    $groupMap = @{}
    foreach ($item in $stockDoc.SelectNodes('//STOCKITEM')) { $groupMap[$item.GetAttribute('NAME')] = [string]$item.PARENT.'#text' }
    $groupParents = @{}
    foreach ($stockGroup in $stockDoc.SelectNodes('//STOCKGROUP')) { $groupParents[$stockGroup.GetAttribute('NAME')] = [string]$stockGroup.PARENT.'#text' }
    $names = @($reportDoc.ENVELOPE.ROSNAME)
    $reportByItem = @{}
    for ($i = 0; $i -lt $names.Count; $i++) {
        $reportName = ([string]$names[$i]).Trim()
        if ($reportName) {
            $reportByItem[$reportName] = [ordered]@{
                purchaseOrder = Get-Number ([string]$reportDoc.ENVELOPE.ROSONPURCORDER[$i])
                salesOrder = Get-Number ([string]$reportDoc.ENVELOPE.ROSONSALEORDER[$i])
            }
        }
    }
    $rows = for ($i = 0; $i -lt $names.Count; $i++) {
        $name = [string]$names[$i]
        $group = Resolve-ReorderGroup $groupMap[$name] $groupParents $diasysGroup
        if ($null -ne $group) {
            $order = Get-Number ([string]$reportDoc.ENVELOPE.ROSREQDQTY[$i])
            if ($order -gt 0) {
                $lastSupply = $lastSupplyMap[$name]
                [ordered]@{
                    group = $group; item = $name
                    closing = Get-Number ([string]$reportDoc.ENVELOPE.ROSCLSTOCK[$i])
                    purchaseOrder = Get-Number ([string]$reportDoc.ENVELOPE.ROSONPURCORDER[$i])
                    salesOrder = Get-Number ([string]$reportDoc.ENVELOPE.ROSONSALEORDER[$i])
                    reorderLevel = Get-Number ([string]$reportDoc.ENVELOPE.ROSORDLVL[$i])
                    minimumOrder = Get-Number ([string]$reportDoc.ENVELOPE.ROSMINQTY[$i])
                    shortfall = Get-Number ([string]$reportDoc.ENVELOPE.ROSSHORTFALL[$i])
                    orderToBePlaced = $order
                    lastSuppliedParty = if ($lastSupply) { $lastSupply.party } else { $null }
                    lastSuppliedQty = if ($lastSupply) { $lastSupply.quantity } else { $null }
                    lastSuppliedDate = if ($lastSupply) { $lastSupply.date } else { $null }
                }
            }
        }
    }
    $sorted = @($rows | Sort-Object group, item)
    $catalog = foreach ($item in $stockDoc.SelectNodes('//STOCKITEM')) {
        $itemName = ([string]$item.GetAttribute('NAME')).Trim()
        if (-not $itemName) { continue }
        # Orders must use the complete Tally stock-item ledger.
        $group = ([string]$groupMap[$itemName]).Trim()
        if (-not $group) { $group = 'Uncategorised' }
        $orderState = $reportByItem[$itemName]
        [ordered]@{
            tallyKey = $itemName
            item = $itemName
            group = $group
            baseUnit = ([string]$item.BASEUNITS.'#text').Trim()
            closing = Get-Number ([string]$item.CLOSINGBALANCE.'#text')
            purchaseOrder = if ($orderState) { $orderState.purchaseOrder } else { 0 }
            salesOrder = if ($orderState) { $orderState.salesOrder } else { 0 }
            active = $true
        }
    }
    $catalog = @($catalog | Sort-Object group, item)
    Write-ConnectorHealth "$([datetimeoffset]::Now.ToString('o')) domain=reorder rows=$($sorted.Count) catalog=$($catalog.Count) customers=$($customers.Count) status=accepted"
    $fetchedAtIso = (Get-Date).ToUniversalTime().ToString('o')
    $sourceFetchedAtIso = Get-ConnectorSourceFetchedAt $fetchedAtIso $script:lastCatalogData $script:lastCustomerData $salesData.fetchedAtIso $script:lastPurchaseData.fetchedAtIso
    $snapshot = [ordered]@{
        company = $companyName
        fetchedAt = (Get-Date).ToString('dd MMM yyyy, hh:mm:ss tt')
        fetchedAtShort = (Get-Date).ToString('dd MMM, hh:mm tt')
        fetchedAtIso = $fetchedAtIso
        sourceFetchedAtIso = $sourceFetchedAtIso
        catalogVersion = $sourceFetchedAtIso.catalog
        supplyHistoryFrom = $historyFrom.ToString('dd MMM yyyy')
        supplyHistoryTo = $today.ToString('dd MMM yyyy')
        supplyHistoryRange = "$($historyFrom.ToString('dd MMM yyyy')) to $($today.ToString('dd MMM yyyy'))"
        operationsDate = $today.ToString('dd MMM yyyy')
        operationsSource = 'Operations source not connected'
        operations = [ordered]@{
            phoneOrdersToday = $null
            awaitingConfirmation = $null
            purchaseOrdersPending = $null
            awaitingApproval = $null
            awaitingStock = $null
            readyForPicking = $null
            packed = $null
            awaitingTallyBilling = $null
            billedNotDispatched = $null
            dispatchedToday = $null
            delayedFailedDeliveries = $null
            installationsPending = $null
            returnsPending = $null
            urgentExceptions = $null
        }
        groups = Get-ReorderGroupList $allowedGroups $sorted
        rows = $sorted
        catalog = $catalog
        customers = $customers
        tallyInvoices = @($salesData.invoices)
        pricingHistory = [ordered]@{ sales = $pricingSales; purchaseCosts = $pricingPurchaseCosts; supplierPrices = $supplierPrices }
        economicEvidence = Select-UploadEconomicEvidence $coverage $script:lastEconomicEvidence $script:economicEvidenceAckedVersion
        salesControlTotals = if($coverage){$coverage.salesControlTotals}else{$null}
        salesCoverageDate = $coverageDate
        economicSyncError = $script:economicSyncError
        economicSyncDomain = $script:economicSyncDomain
    }
    $script:pendingEconomicIndex = $null
    if ($null -ne $snapshot.economicEvidence -and $snapshot.economicEvidence.purpose -ne 'sales_coverage') {
        $fullEvidence = $snapshot.economicEvidence
        $index = if ($script:economicDeltaForceFull) { $null } else { $script:economicIndex }
        $now = [datetimeoffset]::UtcNow
        $selection = ConvertTo-EconomicEvidenceDelta $fullEvidence $index $now
        $snapshot.economicEvidence = if ($selection) { $selection.document } else { $null }
        if ($selection) {
            $istDate = $now.ToOffset([timespan]::FromMinutes(330)).ToString('yyyy-MM-dd')
            $script:pendingEconomicIndex = New-EconomicEvidenceIndex $fullEvidence $companyName $selection.full $index $istDate
        } else {
            Write-ConnectorHealth "$($now.ToString('o')) request=economic_evidence status=skipped reason=full_upload_over_cap count=$(@($fullEvidence.vouchers).Count)"
        }
    }
    $hash = Get-PricingHistoryHash $snapshot.pricingHistory
    if ($null -ne $hash -and $null -ne $script:pricingHistoryAckedHash -and [string]::Equals([string]$hash, [string]$script:pricingHistoryAckedHash, [StringComparison]::Ordinal)) {
        $snapshot.Remove('pricingHistory')
        $script:pendingPricingHistoryHash = $null
    } else {
        $script:pendingPricingHistoryHash = $hash
    }
    if ($snapshot.Contains('pricingHistory') -and $null -ne $snapshot.economicEvidence -and $script:pricingHistoryDeferrals -lt 4) {
        $snapshot.Remove('pricingHistory')
        $script:pendingPricingHistoryHash = $null
        $script:pricingHistoryDeferrals++
    } elseif ($snapshot.Contains('pricingHistory')) {
        $script:pricingHistoryDeferrals = 0
    }
    return $snapshot
}

function Send-Response($Client, [int]$Status, [string]$ContentType, [byte[]]$Body) {
    $statusText = if ($Status -eq 200) { 'OK' } else { 'Service Unavailable' }
    $header = "HTTP/1.1 $Status $statusText`r`nContent-Type: $ContentType`r`nContent-Length: $($Body.Length)`r`nCache-Control: no-store`r`nConnection: close`r`n`r`n"
    try {
        $stream = $Client.GetStream()
        $headerBytes = [Text.Encoding]::ASCII.GetBytes($header)
        $stream.Write($headerBytes, 0, $headerBytes.Length)
        $stream.Write($Body, 0, $Body.Length)
        $stream.Flush()
    } catch [System.IO.IOException] {
        # A browser can abandon a request while Tally or cloud work is in progress.
        # The local client is disposable; the long-running connector is not.
        Write-ConnectorHealth "$([datetimeoffset]::Now.ToString('o')) request=local_http status=disconnected"
    } catch [System.Net.Sockets.SocketException] {
        Write-ConnectorHealth "$([datetimeoffset]::Now.ToString('o')) request=local_http status=disconnected"
    }
}

$existingUrl = "http://localhost:$Port"
try {
    $existing = Invoke-WebRequest -Uri $existingUrl -UseBasicParsing -TimeoutSec 5
    if ($existing.Content -match 'Suprabha.*Tally Reorder Dashboard') {
        Write-Host "The dashboard is already running. Opening it now." -ForegroundColor Green
        if (-not $NoBrowser) { Start-Process $existingUrl }
        exit 0
    }
} catch { }

$listener = $null
foreach ($candidatePort in $Port..($Port + 9)) {
    try {
        $candidate = [Net.Sockets.TcpListener]::new([Net.IPAddress]::Any, $candidatePort)
        $candidate.Start()
        $listener = $candidate
        $Port = $candidatePort
        break
    } catch { }
}
if ($null -eq $listener) { Write-Host "Could not find an available local port. Restart the computer and try again." -ForegroundColor Red; exit 1 }
Write-Host "Tally Reorder Dashboard is running." -ForegroundColor Green
Write-Host "Keep TallyPrime open with $companyName loaded." -ForegroundColor Cyan
Write-Host "Open: http://localhost:$Port" -ForegroundColor Yellow
try {
    $lanAddress = Get-NetIPAddress -AddressFamily IPv4 -ErrorAction Stop | Where-Object { $_.IPAddress -notlike '127.*' -and $_.IPAddress -notlike '169.254.*' } | Select-Object -First 1 -ExpandProperty IPAddress
    if ($lanAddress) { Write-Host "Phone on same Wi-Fi: http://${lanAddress}:$Port" -ForegroundColor Yellow }
} catch { }
Write-Host "Press Ctrl+C to stop." -ForegroundColor DarkGray
if (-not $NoBrowser) { Start-Process "http://localhost:$Port" }

$nextCloudSync = Get-Date
$automaticTallyFailures = 0
$requestsSinceBackground = 0
try {
    while ($true) {
        $backgroundDue = (Get-Date) -ge $nextCloudSync -or ($script:pendingUpload -and -not $script:uploadAuthBlocked -and -not $script:uploadPayloadBlocked -and (Get-Date) -ge $script:nextUpload)
        if (Test-ConnectorShouldRunBackground ($listener.Pending()) $requestsSinceBackground $backgroundDue) {
            $requestsSinceBackground = 0
            if ((Get-Date) -ge $nextCloudSync) {
                try {
                    $null = Get-ReorderData
                    $automaticTallyFailures = 0
                    $nextCloudSync = (Get-Date).AddMinutes($SyncMinutes)
                } catch {
                    $automaticTallyFailures++
                    $retryMinutes = Get-TallyRetryDelayMinutes $SyncMinutes $automaticTallyFailures
                    Write-Host "Automatic sync will retry in $retryMinutes minutes." -ForegroundColor DarkYellow
                    $nextCloudSync = (Get-Date).AddMinutes($retryMinutes)
                }
            }
            if ($script:pendingUpload -and -not $script:uploadAuthBlocked -and -not $script:uploadPayloadBlocked -and (Get-Date) -ge $script:nextUpload) {
                if (Publish-CloudSnapshot $script:pendingUploadJson) {
                    $script:pendingUpload = $null
                    $script:pendingUploadJson = $null
                }
                # Back off during an outage so retries stay lightweight. A successful
                # upload resets the counter and the next new snapshot uploads immediately.
                $retryMinutes = [Math]::Min(30, 5 * [Math]::Pow(2, [Math]::Max(0, $script:cloudUploadFailures - 1)))
                $script:nextUpload = (Get-Date).AddMinutes($retryMinutes)
            }
            Start-Sleep -Milliseconds 250
            continue
        }
        $client = $listener.AcceptTcpClient()
        $requestsSinceBackground++
        try {
            $client.ReceiveTimeout = 5000
            $client.GetStream().ReadTimeout = 5000
            $reader = [IO.StreamReader]::new($client.GetStream(), [Text.Encoding]::ASCII, $false, 1024, $true)
            try {
                $requestLine = $reader.ReadLine()
                if ([string]::IsNullOrWhiteSpace($requestLine)) { continue }
                while ($true) {
                    $headerLine = $reader.ReadLine()
                    if ([string]::IsNullOrEmpty($headerLine)) { break }
                }
            } catch [System.IO.IOException] {
                # Chrome may open a speculative connection and close it without
                # completing an HTTP request. This is normal and can be ignored.
                continue
            } catch [System.Net.Sockets.SocketException] {
                continue
            }
            $path = if ($requestLine -match '^GET\s+([^\s]+)') { $matches[1] } else { '/' }
            if ($path -like '/api/reorder*') {
                try {
                    if (-not $script:lastReorderData) { throw 'First stock snapshot is not ready.' }
                    $json = $script:lastReorderJson
                    Send-Response $client 200 'application/json; charset=utf-8' ([Text.Encoding]::UTF8.GetBytes($json))
                } catch {
                    $json = @{ error = 'TallyPrime is not reachable. Open TallyPrime, load SUPRABHA DISTRIBUTORS, and try Refresh.'; detail = $_.Exception.Message } | ConvertTo-Json -Compress
                    Send-Response $client 503 'application/json; charset=utf-8' ([Text.Encoding]::UTF8.GetBytes($json))
                }
            } elseif ($path -eq '/manifest.webmanifest') {
                Send-Response $client 200 'application/manifest+json; charset=utf-8' ([IO.File]::ReadAllBytes((Join-Path $dashboardRoot 'manifest.webmanifest')))
            } elseif ($path -eq '/sw.js') {
                Send-Response $client 200 'application/javascript; charset=utf-8' ([IO.File]::ReadAllBytes((Join-Path $dashboardRoot 'sw.js')))
            } elseif ($path -eq '/app-icon.svg') {
                Send-Response $client 200 'image/svg+xml; charset=utf-8' ([IO.File]::ReadAllBytes((Join-Path $dashboardRoot 'app-icon.svg')))
            } else {
                Send-Response $client 200 'text/html; charset=utf-8' ([IO.File]::ReadAllBytes($indexPath))
            }
        } catch [System.IO.IOException] {
            Write-ConnectorHealth "$([datetimeoffset]::Now.ToString('o')) request=local_http status=disconnected"
            continue
        } catch [System.Net.Sockets.SocketException] {
            Write-ConnectorHealth "$([datetimeoffset]::Now.ToString('o')) request=local_http status=disconnected"
            continue
        } finally { $client.Close() }
    }
} finally { $listener.Stop(); $instanceLock.Dispose() }
