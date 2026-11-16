param(
 [string]$Root = (Split-Path -Parent $PSScriptRoot),
 [string]$Now = [DateTimeOffset]::UtcNow.ToString('o')
)

# Standalone 10-minute task: powershell.exe -NoProfile -File qa/ngan-sach.ps1
# Read-only policy output on stdout; the caller consumes accounts/items before dispatch.
# Ledger: event=quota|build|request, account=codex-N, observed_at (or at),
# weekly_used_pct; builds also carry item_id, build_id, findings (string array).
# Requests/builds carry phase, fix_round, file_count, effort and optional model/status.
# Rate unit: weekly percentage points/hour over the last 72 hours, excluding resets.
# Findings similarity: Jaccard of normalized, distinct findings; all three pairs >=80%.
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

function Get-Field($Value, [string[]]$Names) {
 foreach ($name in $Names) {
  if ($null -ne $Value) {
   $property = $Value.PSObject.Properties[$name]
   if ($null -ne $property -and $null -ne $property.Value) { return $property.Value }
  }
 }
 return $null
}

function Get-Number($Value) {
 if ($null -eq $Value -or $Value -is [bool] -or $Value -is [array]) { return $null }
 $number = 0.0
 if ([double]::TryParse([string]$Value, [Globalization.NumberStyles]::Float,
   [Globalization.CultureInfo]::InvariantCulture, [ref]$number) -and
   -not [double]::IsNaN($number) -and -not [double]::IsInfinity($number)) { return $number }
 return $null
}

function Get-Time($Value) {
 $time = [DateTimeOffset]::MinValue
 if ($null -ne $Value -and [DateTimeOffset]::TryParse([string]$Value,
   [Globalization.CultureInfo]::InvariantCulture,
   [Globalization.DateTimeStyles]::AssumeUniversal, [ref]$time)) { return $time.ToUniversalTime() }
 return $null
}

function Get-WeeklyPercent($Value) {
 $percent = Get-Field $Value @('weekly_used_pct', 'weekly_percent')
 if ($null -eq $percent) {
  $window = Get-Field $Value @('weekly', 'secondary_window')
  if ($null -eq $window) { $window = Get-Field (Get-Field $Value @('rate_limit')) @('secondary_window') }
  $percent = Get-Field $window @('used_percent')
 }
 $number = Get-Number $percent
 if ($null -ne $number -and $number -ge 0 -and $number -le 100) { return $number }
 return $null
}

function Test-OwnEvent($Row) {
 foreach ($name in @('source', 'actor', 'caused_by', 'origin')) {
  if ([string](Get-Field $Row @($name)) -match '^(qa[\\/])?ngan-sach(\.ps1)?$') { return $true }
 }
 return $false
}

function Pick-Account([object[]]$Accounts) {
 # Check the percentage here as well, so callers cannot bypass the 90% cutoff.
 return @($Accounts | Where-Object {
  $used = Get-WeeklyPercent $_
  $null -ne $used -and $used -lt 90 -and (Get-Field $_ @('eligible')) -eq $true
 } | Sort-Object weekly_used_pct, account | Select-Object -First 1)
}

function Resolve-Effort($Item, $WeeklyUsedPct) {
 $effort = [string](Get-Field $Item @('effort', 'reasoning_effort'))
 $phase = [string](Get-Field $Item @('phase'))
 $round = Get-Number (Get-Field $Item @('fix_round'))
 $files = Get-Number (Get-Field $Item @('file_count'))
 if ($phase -eq 'FIX' -and $null -ne $round -and $round -ge 2) {
  return [pscustomobject]@{ effort = 'medium'; reason = 'FIX_ROUND_2' }
 }
 if ($phase -in @('BUILD', 'BUILDER') -and $effort -eq 'xhigh' -and
   (($null -ne $WeeklyUsedPct -and $WeeklyUsedPct -ge 70) -or
    ($null -ne $files -and $files -ge 1 -and $files -le 2 -and $files -eq [math]::Floor($files)))) {
  return [pscustomobject]@{ effort = 'high'; reason = 'BUILDER_BUDGET' }
 }
 return [pscustomobject]@{ effort = $effort; reason = $null }
}

function Get-Findings($Value) {
 $set = [Collections.Generic.HashSet[string]]::new([StringComparer]::OrdinalIgnoreCase)
 foreach ($finding in @($Value)) {
  if ($finding -isnot [string]) { continue }
  $text = ($finding.Normalize([Text.NormalizationForm]::FormKC) -replace '[\p{P}\p{S}]', ' ' -replace '\s+', ' ').Trim()
  if ($text) { $null = $set.Add($text) }
 }
 return ,$set
}

function Test-Similar($Left, $Right) {
 if ($Left.Count -eq 0 -or $Right.Count -eq 0) { return $false }
 $intersection = 0
 foreach ($finding in $Left) { if ($Right.Contains($finding)) { $intersection++ } }
 return $intersection * 5 -ge ($Left.Count + $Right.Count - $intersection) * 4
}

function Test-RootHold([object[]]$Builds) {
 if ($Builds.Count -lt 3) { return $false }
 $sets = @($Builds | ForEach-Object { ,(Get-Findings (Get-Field $_.row @('findings'))) })
 for ($i = 0; $i -lt $sets.Count - 2; $i++) {
  $neighbors = @()
  for ($j = $i + 1; $j -lt $sets.Count; $j++) {
   if (Test-Similar $sets[$i] $sets[$j]) { $neighbors += $j }
  }
  for ($j = 0; $j -lt $neighbors.Count - 1; $j++) {
   for ($k = $j + 1; $k -lt $neighbors.Count; $k++) {
    if (Test-Similar $sets[$neighbors[$j]] $sets[$neighbors[$k]]) { return $true }
   }
  }
 }
 return $false
}

function Get-QuotaRate($Rows, $Quota, [DateTimeOffset]$Clock) {
 $samples = @($Rows) + @([pscustomobject]@{ row = $Quota; time = (Get-Time (Get-Field $Quota @('observed_at', 'at', 'checked_at'))) })
 $samples = @($samples | Where-Object {
  $null -ne $_.time -and $_.time -ge $Clock.AddHours(-72) -and $_.time -le $Clock -and
   $null -ne (Get-WeeklyPercent $_.row)
 } | Sort-Object time)
 $delta = 0.0
 $hours = 0.0
 for ($i = 1; $i -lt $samples.Count; $i++) {
  $previous = $samples[$i - 1]
  $current = $samples[$i]
  $elapsed = ($current.time - $previous.time).TotalHours
  $change = (Get-WeeklyPercent $current.row) - (Get-WeeklyPercent $previous.row)
  $oldReset = Get-Field $previous.row @('weekly_reset_at', 'reset_at')
  $newReset = Get-Field $current.row @('weekly_reset_at', 'reset_at')
  if ($elapsed -gt 0 -and $change -ge 0 -and
    -not ($oldReset -and $newReset -and [string]$oldReset -ne [string]$newReset)) {
   $delta += $change
   $hours += $elapsed
  }
 }
 if ($hours -gt 0) { return $delta / $hours }
 return $null
}

function Get-BudgetPolicy([string]$DataRoot, [DateTimeOffset]$Clock) {
 $warnings = [Collections.Generic.List[string]]::new()
 $ledger = [Collections.Generic.List[object]]::new()
 $seen = [Collections.Generic.HashSet[string]]::new([StringComparer]::Ordinal)
 $ledgerPath = Join-Path $DataRoot 'state/quota-ledger.jsonl'
 if (Test-Path -LiteralPath $ledgerPath) {
  $lineNumber = 0
  foreach ($line in [IO.File]::ReadLines($ledgerPath)) {
   $lineNumber++
   if ([string]::IsNullOrWhiteSpace($line)) { continue }
   try { $row = ConvertFrom-Json -InputObject $line -ErrorAction Stop }
   catch { $warnings.Add("LEDGER_INVALID:$lineNumber"); continue }
   if (Test-OwnEvent $row) { continue }
   $time = Get-Time (Get-Field $row @('observed_at', 'at', 'timestamp'))
   $event = [string](Get-Field $row @('event', 'kind'))
   if ($null -eq $time -or $time -gt $Clock -or $event -notin @('quota', 'build', 'request')) { continue }
   $id = [string](Get-Field $row @('build_id', 'event_id'))
   $item = [string](Get-Field $row @('item_id', 'task_id'))
   $account = [string](Get-Field $row @('account', 'account_id'))
   if ($event -eq 'build' -and -not $id) { $id = "$($time.ToString('o'))|$(Get-Field $row @('phase'))|$(Get-Field $row @('fix_round'))" }
   $key = if ($id) { "$event|$item|$account|$id" } else { $line }
   if ($seen.Add($key)) { $ledger.Add([pscustomobject]@{ row = $row; time = $time; event = $event; item = $item; account = $account }) }
  }
 } else { $warnings.Add('LEDGER_MISSING') }

 $accounts = @()
 $quotaDirectory = Join-Path $DataRoot 'quota'
 if (Test-Path -LiteralPath $quotaDirectory) {
  foreach ($file in @(Get-ChildItem -LiteralPath $quotaDirectory -Filter 'codex-*.json' -File | Sort-Object Name)) {
   if ($file.BaseName -notmatch '^codex-\d+$') { continue }
   $quota = $null
   try { $quota = ConvertFrom-Json -InputObject ([IO.File]::ReadAllText($file.FullName)) -ErrorAction Stop }
   catch { $warnings.Add("QUOTA_INVALID:$($file.BaseName)") }
   $used = Get-WeeklyPercent $quota
   $rate = Get-QuotaRate @($ledger | Where-Object { $_.account -eq $file.BaseName }) $quota $Clock
   $remaining = $null
   $exhaustion = $null
   $stop = $null
   if ($null -ne $used -and $null -ne $rate -and $rate -gt 0) {
    $remaining = (100 - $used) / $rate
    # Project from the measured sample, not from each task invocation.
    $measured = Get-Time (Get-Field $quota @('observed_at', 'at', 'checked_at'))
    if ($null -ne $measured -and $measured -le $Clock) {
     $exhaustion = $measured.AddHours($remaining).ToString('o')
     $stop = $measured.AddHours([math]::Max(0.0, (90 - $used) / $rate)).ToString('o')
    }
   }
   $accounts += [pscustomobject][ordered]@{
    account = $file.BaseName; weekly_used_pct = $used
    eligible = ($null -ne $used -and $used -lt 90)
    reason = $(if ($null -eq $used) { 'QUOTA_MISSING' } elseif ($used -ge 90) { 'WEEKLY_90' } else { $null })
    quota_units_per_hour = $rate; hours_to_exhaustion = $remaining; exhaustion_at = $exhaustion; stop_at = $stop
   }
  }
 }
 if ($accounts.Count -eq 0) { $warnings.Add('ACCOUNTS_MISSING') }
 $picked = @(Pick-Account $accounts)
 $items = @()
 foreach ($group in @($ledger | Where-Object { $_.event -in @('build', 'request') -and $_.item } | Group-Object item | Sort-Object Name)) {
  $latest = @($group.Group | Sort-Object time)[-1].row
  $assigned = [string](Get-Field $latest @('account', 'account_id'))
  $account = @($accounts | Where-Object { $_.account -eq $assigned -and $_.eligible } | Select-Object -First 1)
  if ($account.Count -eq 0) { $account = $picked }
  $weekly = if ($account.Count) { $account[0].weekly_used_pct } else { $null }
  $model = Resolve-Effort $latest $weekly
  $builds = @($group.Group | Where-Object { $_.event -eq 'build' -and $_.time -gt $Clock.AddHours(-24) })
  $hold = Test-RootHold $builds
  $status = Get-Field $latest @('status')
  if ($hold) { $status = 'HOLD-GOC-RE' }
  elseif (-not $status) { $status = 'READY' }
  $items += [pscustomobject][ordered]@{
   item_id = $group.Name; status = $status; dispatch_allowed = ($account.Count -gt 0 -and $status -notmatch '^(HOLD|DONE|BLOCKED)')
   account = $(if ($account.Count) { $account[0].account } else { $null })
   model = (Get-Field $latest @('model')); effort = $model.effort
   reason = $(if ($hold) { 'REPEATED_FINDINGS_80' } elseif ($account.Count -eq 0) { 'NO_ELIGIBLE_ACCOUNT' } else { $model.reason })
  }
 }
 return [pscustomobject][ordered]@{
  accounts = @($accounts); picked_account = $(if ($picked.Count) { $picked[0].account } else { $null })
  items = @($items); warnings = @($warnings.ToArray())
 }
}

if ($MyInvocation.InvocationName -ne '.') {
 $clock = Get-Time $Now
 if ($null -eq $clock) { throw 'Now must be an ISO timestamp.' }
 Get-BudgetPolicy $Root $clock | ConvertTo-Json -Depth 12 -Compress
}
