#Requires -Version 7.2
[CmdletBinding()]
param([switch]$Verificar)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$design = Join-Path $root 'design'
$account = aws sts get-caller-identity --profile personal --query Account --output text
if ($LASTEXITCODE -ne 0 -or $account -notmatch '^\d{12}$') { throw 'Comprueba el perfil personal.' }
$buckets = @(aws s3api list-buckets --profile personal --query "Buckets[?starts_with(Name, 'homegym-visuals-')].Name" --output json | ConvertFrom-Json | ForEach-Object { $_ })
if ($LASTEXITCODE -ne 0 -or $buckets.Count -ne 1) { throw 'Se requiere un solo bucket de medios de HomeGym.' }
$awsOptions = @('--profile','personal','--region','us-east-1','--expected-bucket-owner',$account,'--bucket',$buckets[0])
foreach ($line in Get-Content -LiteralPath (Join-Path $root 'docs/medios-e1.sha256')) {
    if ($line -cnotmatch '^([A-F0-9]{64})  ((?:ejercicios/media-sentadilla/)?[a-z0-9-]+\.png)$') { throw 'Entrada de medios no válida.' }
    $digest = $Matches[1]
    $file = $Matches[2]
    $relative = if ($file.Contains('/')) { $file } else { "pantallas/$file" }
    $target = Join-Path $design $relative
    $key = "diseno/$relative"
    if ($Verificar) {
        $remote = aws s3api head-object @awsOptions --key $key --checksum-mode ENABLED --query ChecksumSHA256 --output text
        if ($LASTEXITCODE -ne 0 -or [Convert]::ToBase64String([Convert]::FromHexString($digest)) -cne $remote) { throw "Revisar objeto remoto $file" }
    }
    if (!(Test-Path -LiteralPath $target)) {
        $parent = Split-Path -Parent $target
        New-Item -ItemType Directory -Path $parent -Force | Out-Null
        $temp = Join-Path $parent ([IO.Path]::GetRandomFileName())
        try {
            aws s3api get-object @awsOptions --key $key $temp | Out-Null
            if ($LASTEXITCODE -ne 0 -or (Get-FileHash -LiteralPath $temp).Hash -ne $digest) { throw "Descarga no válida de $file" }
            [IO.File]::Move($temp,$target)
        } finally { if (Test-Path -LiteralPath $temp) { Remove-Item -LiteralPath $temp } }
    }
    if ((Get-FileHash -LiteralPath $target).Hash -ne $digest) { throw "Ya existe otra versión local de $file. Se conserva." }
    Write-Output "Verificado $file"
}
