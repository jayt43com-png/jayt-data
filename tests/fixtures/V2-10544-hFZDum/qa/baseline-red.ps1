[CmdletBinding()]
param(
    [string]$RepoRoot,
    [datetimeoffset]$Now = [datetimeoffset]::UtcNow,
    [switch]$InstallTask
)

# Install once on the host: powershell.exe -NoProfile -File qa/baseline-red.ps1 -InstallTask
# Repeat every 10 minutes; use the local main ref without fetching or calling an LLM.
function Invoke-BaselineGit {
    param([string[]]$Arguments)
    $ErrorActionPreference = 'Continue'
    $oldEncoding = [Console]::OutputEncoding
    try {
        [Console]::OutputEncoding = New-Object Text.UTF8Encoding($false)
        $output = & git @Arguments 2>&1
        if ($LASTEXITCODE -ne 0) { throw "git failed: $($Arguments -join ' '): $output" }
        return ($output -join "`n").Trim()
    } finally { [Console]::OutputEncoding = $oldEncoding }
}

function Invoke-BaselineTests {
    param([string]$Worktree)
    $ErrorActionPreference = 'Continue'
    $oldColor = $env:NO_COLOR
    $oldContext = $env:NODE_TEST_CONTEXT
    $oldEncoding = [Console]::OutputEncoding
    try {
        $env:NO_COLOR = '1'
        $env:NODE_TEST_CONTEXT = $null
        [Console]::OutputEncoding = New-Object Text.UTF8Encoding($false)
        Push-Location -LiteralPath $Worktree -ErrorAction Stop
        try {
            $output = & node --test --test-reporter=spec --test-concurrency=4 --test-timeout=300000 'tests/**/*.test.*' 2>&1
            return @{ Output = ($output -join "`n"); ExitCode = $LASTEXITCODE }
        } finally { Pop-Location }
    } finally {
        $env:NO_COLOR = $oldColor
        $env:NODE_TEST_CONTEXT = $oldContext
        [Console]::OutputEncoding = $oldEncoding
    }
}

function Get-BaselineFailures {
    param([string]$Output, [int]$ExitCode, [string]$Worktree)
    $plain = $Output -replace '\x1b\[[0-9;]*m', ''
    $failed = [regex]::Match($plain, '(?m)^[#\s\u2139]*fail (?<n>\d+)\r?$')
    $cancelled = [regex]::Match($plain, '(?m)^[#\s\u2139]*cancelled (?<n>\d+)\r?$')
    $complete = [regex]::IsMatch($plain, '(?m)^[#\s\u2139]*duration_ms [\d.]+\r?$')
    if (!$failed.Success -or !$cancelled.Success -or !$complete -or
        [int]$cancelled.Groups['n'].Value -ne 0 -or
        $ExitCode -notin @(0, 1) -or
        (($ExitCode -eq 0) -ne ([int]$failed.Groups['n'].Value -eq 0))) {
        throw 'Incomplete test run; baseline retained.'
    }
    $locations = @{}
    $rootPrefix = $Worktree.Replace('\', '/').TrimEnd('/') + '/'
    foreach ($match in [regex]::Matches($plain, '(?m)^\s*test at (?<file>.+?):(?<line>[1-9]\d*)(?::[1-9]\d*)?\r?$')) {
        $file = $match.Groups['file'].Value
        $line = $match.Groups['line'].Value
        if ($file.StartsWith('file:///')) { $file = ([uri]$file).LocalPath }
        $file = $file.Replace('\', '/')
        if ($file.StartsWith($rootPrefix, [StringComparison]::OrdinalIgnoreCase)) {
            $file = $file.Substring($rootPrefix.Length)
        }
        if ($file.StartsWith('./')) { $file = $file.Substring(2) }
        if ($file -notmatch '^tests/[^\t\r\n:]+\.(?:mjs|cjs|js)$' -or
            $file.Split('/') -contains '..' -or $file.Split('/') -contains '.') {
            throw "Unsafe test location: $file"
        }
        $locations["${file}:$line"] = $true
    }
    if ([int]$failed.Groups['n'].Value -gt 0 -and $locations.Count -eq 0) {
        throw 'Failed tests have no locations; baseline retained.'
    }
    if ([int]$failed.Groups['n'].Value -eq 0 -and $locations.Count -gt 0) {
        throw 'Inconsistent test summary; baseline retained.'
    }
    return @($locations.Keys | Sort-Object)
}

function Write-BaselineText {
    param([string]$Path, [string]$Text)
    if ([IO.File]::Exists($Path) -and [IO.File]::ReadAllText($Path) -ceq $Text) { return }
    $temporary = $Path + '.' + [guid]::NewGuid().ToString('N') + '.tmp'
    try {
        [IO.File]::WriteAllText($temporary, $Text, (New-Object Text.UTF8Encoding($false)))
        if ([IO.File]::Exists($Path)) { [IO.File]::Replace($temporary, $Path, [NullString]::Value) }
        else { [IO.File]::Move($temporary, $Path) }
    } finally {
        if ([IO.File]::Exists($temporary)) { [IO.File]::Delete($temporary) }
    }
}

function Update-BaselineRed {
    param([string]$RepoRoot, [string]$Worktree, [string]$Sha,
        [string]$Output, [int]$ExitCode, [datetimeoffset]$Now)
    $locations = @(Get-BaselineFailures -Output $Output -ExitCode $ExitCode -Worktree $Worktree)
    $baseline = Join-Path $RepoRoot 'state/baseline-red.txt'
    $previous = @{}
    if (Test-Path -LiteralPath $baseline) {
        foreach ($row in [IO.File]::ReadAllLines($baseline)) {
            if (!$row.Trim()) { continue }
            $parts = $row.Split("`t")
            if ($parts.Count -ne 3 -or $previous.ContainsKey($parts[0])) { throw 'Invalid previous baseline.' }
            $previous[$parts[0]] = [datetimeoffset]::Parse($parts[2], [cultureinfo]::InvariantCulture)
        }
    }
    $rows = @()
    foreach ($location in $locations) {
        $firstSeen = $Now
        if ($previous.ContainsKey($location)) { $firstSeen = $previous[$location] }
        $stamp = $firstSeen.ToUniversalTime().ToString('o')
        $rows += "$location`t$Sha`t$stamp"
        # Keep our own failures visible, but never generate repair work for this job itself.
        $file = $location.Substring(0, $location.LastIndexOf(':'))
        if (($Now - $firstSeen).TotalHours -lt 24 -or $file -eq 'tests/baseline-red.test.mjs') { continue }
        $key = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($location)).TrimEnd('=').Replace('/', '_').Replace('+', '-')
        $id = 'SUA-TEST-DO-' + $key + '-' + $firstSeen.ToUniversalTime().ToString('yyyyMMddHHmmssfffffff')
        $taskDirectory = Join-Path $RepoRoot 'state/SUA-TEST-DO'
        $taskPath = Join-Path $taskDirectory ($id + '.json')
        if (Test-Path -LiteralPath $taskPath) { continue }
        $owner = Invoke-BaselineGit -Arguments @('-C', $Worktree, 'log', '-1', '--format=%an <%ae>', '--', $file)
        if ([string]::IsNullOrWhiteSpace($owner)) { throw "Missing file owner: $file" }
        $task = [ordered]@{ id = $id; type = 'SUA-TEST-DO'; owner = $owner; file = $file;
            test = $location; sha = $Sha; first_seen = $stamp; created_at = $Now.ToUniversalTime().ToString('o') }
        [IO.Directory]::CreateDirectory($taskDirectory) | Out-Null
        Write-BaselineText -Path $taskPath -Text (($task | ConvertTo-Json) + "`n")
    }
    # One failure per line: tests/<file>:<line> TAB main SHA TAB first-seen UTC.
    $text = ''
    if ($rows.Count -gt 0) { $text = ($rows -join "`n") + "`n" }
    Write-BaselineText -Path $baseline -Text $text
    return $locations.Count
}

function Invoke-BaselineRed {
    param([string]$RepoRoot, [datetimeoffset]$Now = [datetimeoffset]::UtcNow)
    $RepoRoot = [IO.Path]::GetFullPath($RepoRoot)
    $state = Join-Path $RepoRoot 'state'
    [IO.Directory]::CreateDirectory($state) | Out-Null
    $lock = $null
    try {
        $lock = [IO.File]::Open((Join-Path $state '.baseline-red.lock'), 'OpenOrCreate', 'ReadWrite', 'None')
    } catch [IO.IOException] { return 'BUSY' }
    $worktree = Join-Path ([IO.Path]::GetTempPath()) ('jayt-baseline-red-' + [guid]::NewGuid().ToString('N'))
    $added = $false
    try {
        $sha = Invoke-BaselineGit -Arguments @('-C', $RepoRoot, 'rev-parse', '--verify', 'refs/heads/main^{commit}')
        if ($sha -notmatch '^(?:[a-fA-F0-9]{40}|[a-fA-F0-9]{64})$') { throw 'Invalid main commit.' }
        Invoke-BaselineGit -Arguments @('-C', $RepoRoot, 'worktree', 'add', '--detach', $worktree, $sha) | Out-Null
        $added = $true
        $result = Invoke-BaselineTests -Worktree $worktree
        $count = Update-BaselineRed -RepoRoot $RepoRoot -Worktree $worktree -Sha $sha `
            -Output $result.Output -ExitCode $result.ExitCode -Now $Now
        return "BASELINE_RED $count $sha"
    } finally {
        try {
            if ($added) { Invoke-BaselineGit -Arguments @('-C', $RepoRoot, 'worktree', 'remove', '--force', $worktree) | Out-Null }
        } finally { $lock.Dispose() }
    }
}

function Install-BaselineRedTask {
    param([string]$RepoRoot, [datetimeoffset]$Now)
    $RepoRoot = [IO.Path]::GetFullPath($RepoRoot)
    $scriptPath = Join-Path $RepoRoot 'qa/baseline-red.ps1'
    if (!(Test-Path -LiteralPath $scriptPath -PathType Leaf)) { throw 'Missing baseline script; task not installed.' }
    $action = New-ScheduledTaskAction -Execute (Join-Path $PSHOME 'powershell.exe') `
        -Argument ('-NoProfile -NonInteractive -File "{0}" -RepoRoot "{1}"' -f $scriptPath, $RepoRoot) `
        -WorkingDirectory $RepoRoot
    # No repetition duration means the ten-minute schedule does not expire.
    $trigger = New-ScheduledTaskTrigger -Once -At $Now.LocalDateTime.AddMinutes(1) `
        -RepetitionInterval ([timespan]::FromMinutes(10))
    $principal = New-ScheduledTaskPrincipal -UserId ([Security.Principal.WindowsIdentity]::GetCurrent().Name) `
        -LogonType S4U -RunLevel Limited
    $settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -MultipleInstances IgnoreNew
    Register-ScheduledTask -TaskName 'JayT-Baseline-Red' -Action $action -Trigger $trigger `
        -Principal $principal -Settings $settings -Force -ErrorAction Stop | Out-Null
    return 'BASELINE_RED_TASK JayT-Baseline-Red'
}

if ($MyInvocation.InvocationName -ne '.') {
    $ErrorActionPreference = 'Stop'
    if (!$RepoRoot) { $RepoRoot = Split-Path -Parent $PSScriptRoot }
    if ($InstallTask) { Install-BaselineRedTask -RepoRoot $RepoRoot -Now $Now }
    else { Invoke-BaselineRed -RepoRoot $RepoRoot -Now $Now }
}
