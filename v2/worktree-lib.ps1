function Write-QuotaLedger {
    [CmdletBinding()]
    param(
        [Parameter(Mandatory)][ValidateNotNullOrEmpty()][string]$Root,
        [Parameter(Mandatory)][ValidatePattern('\S')][string]$Model,
        [Parameter(Mandatory)][ValidatePattern('\S')][string]$Account,
        [Parameter(Mandatory)][ValidatePattern('\S')][string]$Item,
        [Parameter(Mandatory)][AllowNull()][Nullable[long]]$Tokens,
        [Parameter(Mandatory)][ValidatePattern('\S')][string]$Result,
        [DateTimeOffset]$Timestamp = [DateTimeOffset]::UtcNow
    )

    if ($null -ne $Tokens -and $Tokens -lt 0) {
        throw 'Tokens must be non-negative or null when usage is unavailable.'
    }

    $line = [ordered]@{
        ts = $Timestamp.UtcDateTime.ToString('o')
        model = $Model
        account = $Account
        item = $Item
        tokens = $Tokens
        result = $Result
    } | ConvertTo-Json -Compress
    $state = Join-Path $Root 'state'
    $null = [IO.Directory]::CreateDirectory($state)
    $path = Join-Path $state 'quota-ledger.jsonl'
    $encoding = [Text.UTF8Encoding]::new($false)

    # Retry only when opening a file held by another Windows lane.
    for ($attempt = 0; ; $attempt++) {
        try {
            $file = [IO.File]::Open($path, [IO.FileMode]::Append, [IO.FileAccess]::Write, [IO.FileShare]::Read)
            break
        } catch [IO.IOException] {
            $code = $_.Exception.GetBaseException().HResult -band 0xffff
            if ($attempt -ge 39 -or $code -notin 32, 33) { throw }
            Start-Sleep -Milliseconds 25
        }
    }

    try {
        $bytes = $encoding.GetBytes($line + [char]10)
        $file.Write($bytes, 0, $bytes.Length)
    } finally {
        $file.Dispose()
    }
}
