#Requires -Version 7.2

function Assert-AndroidApkBytes {
    param(
        [Parameter(Mandatory)][scriptblock]$ReadDevice,
        [Parameter(Mandatory)][string]$Package,
        [Parameter(Mandatory)][ValidatePattern('\A[A-F0-9]{64}\z')][string]$ExpectedHash
    )

    $pathQuery = @('shell', 'pm', 'path', '--user', '0', $Package)
    $installed = & $ReadDevice $pathQuery
    $packagePattern = [regex]::Escape($Package)
    $basePath = '\Apackage:(?<file>/data/app/(?:~~[A-Za-z0-9_=-]+/)?' + $packagePattern + '-[A-Za-z0-9_=-]+/base\.apk)\z'
    if ($installed -cnotmatch $basePath) {
        throw 'Se esperaba una sola APK instalada en el usuario principal de Android.'
    }
    $remote = $Matches.file

    $scratch = [IO.Directory]::CreateTempSubdirectory('homegym-apk-instalada-')
    $copy = Join-Path $scratch.FullName 'base.apk'
    try {
        [void](& $ReadDevice @('pull', $remote, $copy))
        if ((& $ReadDevice $pathQuery) -cne $installed) {
            throw 'La instalación cambió durante la lectura. Repite la comprobación.'
        }
        if (!(Test-Path -LiteralPath $copy -PathType Leaf) -or
            (Get-FileHash -LiteralPath $copy -Algorithm SHA256).Hash -cne $ExpectedHash) {
            throw 'La APK instalada difiere del archivo firmado de referencia.'
        }
    } finally {
        if (Test-Path -LiteralPath $copy) { Remove-Item -LiteralPath $copy }
        Remove-Item -LiteralPath $scratch.FullName
    }
}
