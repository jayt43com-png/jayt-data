param(
 [switch]$PartnerOffers,
 [switch]$Highlands,
 [switch]$TheCoffeeHouse,
 [switch]$PheLa,
 [switch]$KimDong,
 [switch]$SamsungStudent,
 [switch]$Vexere,
 [switch]$BooksTiki,
 [switch]$CouponShopee,
 [switch]$CouponSnapshot,
 [string]$CouponSnapshotFixture,
 [string]$CouponSnapshotMerchant,
 [string]$CouponSnapshotOutput,
 [switch]$CouponLazada,
 [switch]$CouponTikTokShop,
 [switch]$CouponTikiCellphones,
 [switch]$CouponTiki,
 [switch]$CouponCellphones,
 [switch]$DeeplinkBackfill,
 [switch]$AtTransactions,
 [string]$DeeplinkInputFile,
 [string]$DeeplinkSqlFile = 'state/deeplink-backfill.sql',
 [string]$DeeplinkStatusFile = 'state/deeplink-backfill.status.json',
 [string]$InputFile,
 [string]$Now,
 [string]$StatusFile = 'state/feed-jobs.status.json',
 [string]$LogFile = 'FEED_JOBS.log',
 [switch]$DryRun,
 [switch]$Execute
)
$ErrorActionPreference = 'Stop'
# Invoke every four hours (00, 04, 08, 12, 16, 20 Asia/Ho_Chi_Minh).
# Publication stays offline; CouponSnapshot explicitly opts into host acquisition.
if ($Execute) {
 & node (Join-Path $PSScriptRoot 'test/feed-regression.mjs')
 if ($LASTEXITCODE -ne 0) { throw 'FEED_REGRESSION_FAILED' }
 throw 'FEED_JOBS_EXECUTE_FORBIDDEN'
}
# Offline preflight, also runnable directly: node test/feed-regression.mjs
# Passing regression never authorizes Execute or publication of fixture data.
# Name overridable for parallel test runs (3 lanes testing at once all hit the one global name: FEED_JOBS_ALREADY_RUNNING 11/11). Default unchanged.
$mutexName = if ($env:JAYT_FEED_JOBS_MUTEX -match '^Local\\JayTFeedJobs[-\w]*$') { $env:JAYT_FEED_JOBS_MUTEX } else { 'Local\JayTFeedJobs' }
$mutex = New-Object System.Threading.Mutex($false, $mutexName)
$locked = $false
try {
 try { $locked = $mutex.WaitOne(0) } catch [System.Threading.AbandonedMutexException] { $locked = $true }
 if (-not $locked) { throw 'FEED_JOBS_ALREADY_RUNNING' }
 Push-Location $PSScriptRoot
 try {
  if ($CouponSnapshot) {
   if (($CouponSnapshotFixture -or $CouponSnapshotMerchant) -and -not $CouponSnapshotOutput) { throw 'COUPON_SNAPSHOT_SEPARATE_OUTPUT_REQUIRED' }
   $snapshotArguments = @((Join-Path $PSScriptRoot 'scripts/coupon-snapshot-job.mjs'))
   if ($CouponSnapshotFixture) { $snapshotArguments += @('--fixture', $CouponSnapshotFixture) }
   elseif ($DryRun) { throw 'COUPON_SNAPSHOT_DRY_RUN_REQUIRES_FIXTURE' }
   else { $snapshotArguments += '--fetch' }
   if ($CouponSnapshotMerchant) { $snapshotArguments += @('--merchant', $CouponSnapshotMerchant) }
   if ($CouponSnapshotOutput) { $snapshotArguments += @('--output', $CouponSnapshotOutput) }
   & node @snapshotArguments
   if ($LASTEXITCODE -ne 0) { throw 'COUPON_SNAPSHOT_FAILED' }
  }
  $arguments = @((Join-Path $PSScriptRoot 'scripts/feed-jobs-cli.mjs'), '--fable', '--status-file', $StatusFile, '--log-file', $LogFile)
  if ($DryRun -or $InputFile) { $arguments += '--dry-run' }
  else { $arguments += '--fable-execute' }
  $partners = @('highlands', 'thecoffeehouse', 'phela', 'kimdong', 'samsungstudent', 'vexere')
  $enabled = @($Highlands, $TheCoffeeHouse, $PheLa, $KimDong, $SamsungStudent, $Vexere)
  for ($i = 0; $i -lt $partners.Count; $i++) {
   if ($PartnerOffers -or $enabled[$i]) { $arguments += @('--job', ('partner-offers-' + $partners[$i])) }
  }
  if ($BooksTiki) { $arguments += @('--job', 'books-tiki') }
  if ($AtTransactions) { $arguments += @('--job', 'at-transactions') }
  if ($CouponShopee) { $arguments += @('--job', 'coupon-shopee') }
  if ($CouponLazada) { $arguments += @('--job', 'coupon-lazada') }
  if ($CouponTikTokShop) { $arguments += @('--job', 'coupon-tiktokshop') }
  if ($CouponTikiCellphones) { $arguments += @('--job', 'coupon-tiki-cellphones') }
  if ($CouponTiki) { $arguments += @('--job', 'coupon-tiki') }
  if ($CouponCellphones) { $arguments += @('--job', 'coupon-cellphones') }
  if ($InputFile) { $arguments += @('--input', $InputFile) }
  if ($Now) { $arguments += @('--now', $Now) }
  & node @arguments
  if ($LASTEXITCODE -ne 0) { throw 'FEED_JOBS_FAILED' }
  if (-not $DryRun -and -not $InputFile) {
   & node (Join-Path $PSScriptRoot 'scripts/venue-promos-job.mjs')
   if ($LASTEXITCODE -ne 0) { throw 'LEO_THANG VENUE_PROMOS_FAILED' }
  }
  # Independent, opt-in patch job; always dry-run, never writes D1.
  if ($DeeplinkBackfill) {
   $deeplinkArguments = @((Join-Path $PSScriptRoot 'scripts/deeplink-backfill-job.mjs'), '--dry-run', '--sql-file', $DeeplinkSqlFile, '--status-file', $DeeplinkStatusFile)
   if ($DeeplinkInputFile) { $deeplinkArguments += @('--input', $DeeplinkInputFile) }
   if ($Now) { $deeplinkArguments += @('--now', $Now) }
   & node @deeplinkArguments
   if ($LASTEXITCODE -ne 0) { throw 'DEEPLINK_BACKFILL_FAILED' }
  }
 } finally { Pop-Location }
} finally {
 if ($locked) { $mutex.ReleaseMutex() }
 $mutex.Dispose()
}
