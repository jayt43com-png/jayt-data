param([string]$ListFile, [int]$PerImageTimeoutMs = 10000, [int]$MaxSeconds = 540)
$ErrorActionPreference = 'Stop'
$utf8NoBom = [System.Text.UTF8Encoding]::new($false)
try { [Console]::OutputEncoding = $utf8NoBom } catch {}
$OutputEncoding = $utf8NoBom
if (-not $ListFile -or -not (Test-Path -LiteralPath $ListFile)) { exit 0 }
$Files = @(Get-Content -LiteralPath $ListFile -Encoding UTF8 | ? { $_ })
if ($Files.Count -eq 0) { exit 0 }
try {
 Add-Type -AssemblyName System.Runtime.WindowsRuntime
 [void][Windows.Media.Ocr.OcrEngine,Windows.Foundation,ContentType=WindowsRuntime]
 [void][Windows.Graphics.Imaging.BitmapDecoder,Windows.Foundation,ContentType=WindowsRuntime]
 [void][Windows.Storage.StorageFile,Windows.Foundation,ContentType=WindowsRuntime]
 [void][Windows.Storage.Streams.IRandomAccessStream,Windows.Foundation,ContentType=WindowsRuntime]
 [void][Windows.Graphics.Imaging.SoftwareBitmap,Windows.Foundation,ContentType=WindowsRuntime]
 [void][Windows.Media.Ocr.OcrResult,Windows.Foundation,ContentType=WindowsRuntime]
 [void][Windows.Globalization.Language,Windows.Foundation,ContentType=WindowsRuntime]
 $asTask = ([System.WindowsRuntimeSystemExtensions].GetMethods() | ? { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' })[0]
 if (-not $asTask) { exit 0 }
 $eng = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
 if (-not $eng) { try { $eng = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage([Windows.Globalization.Language]::new('en-US')) } catch {} }
 if (-not $eng) {
  $avail = @([Windows.Media.Ocr.OcrEngine]::AvailableRecognizerLanguages)
  if ($avail.Count -gt 0) { try { $eng = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage($avail[0]) } catch {} }
 }
 if (-not $eng) { exit 0 }
} catch {
 [Console]::Error.WriteLine("ocr-init skipped: $($_.Exception.Message)")
 exit 0
}
function Await($op, $type, $timeoutMs) {
 $ms = if ($timeoutMs -gt 0) { $timeoutMs } else { 10000 }
 $t = $asTask.MakeGenericMethod($type).Invoke($null, @($op))
 if (-not $t.Wait($ms)) {
  try { $op.Cancel() } catch {}
  throw [System.TimeoutException]::new('ocr-timeout')
 }
 return $t.Result
}
$sw = [System.Diagnostics.Stopwatch]::StartNew()
foreach ($f in $Files) {
 if ($MaxSeconds -gt 0 -and $sw.Elapsed.TotalSeconds -ge $MaxSeconds) { break }
 $st = $null; $bmp = $null; $res = $null
 try {
  $full = [System.IO.Path]::GetFullPath($f)
  if (-not [System.IO.File]::Exists($full)) { continue }
  $sf = Await ([Windows.Storage.StorageFile]::GetFileFromPathAsync($full)) ([Windows.Storage.StorageFile]) $PerImageTimeoutMs
  $st = Await ($sf.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream]) $PerImageTimeoutMs
  $dec = Await ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($st)) ([Windows.Graphics.Imaging.BitmapDecoder]) $PerImageTimeoutMs
  if ($dec.PixelWidth -gt [Windows.Media.Ocr.OcrEngine]::MaxImageDimension -or $dec.PixelHeight -gt [Windows.Media.Ocr.OcrEngine]::MaxImageDimension) { continue }
  $bmp = Await ($dec.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap]) $PerImageTimeoutMs
  $res = Await ($eng.RecognizeAsync($bmp)) ([Windows.Media.Ocr.OcrResult]) $PerImageTimeoutMs
  $words = @($res.Lines | % { $_.Words } | ? { $_.Text.Length -ge 2 -and $_.Text -match '[\p{L}\p{N}]' }).Count
  $txt = ($res.Text -replace '\s+', ' ').Trim()
  if ($txt.Length -gt 200) { $txt = $txt.Substring(0, 200) }
  "$f`t$words`t$txt"
 } catch {
  continue
 } finally {
  if ($bmp) { try { $bmp.Dispose() } catch {} }
  if ($st) { try { $st.Dispose() } catch {} }
 }
}