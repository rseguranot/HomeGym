#Requires -Version 7.2
# Recibe artefactos ya compilados. No instala paquetes ni publica archivos.
[CmdletBinding(SupportsShouldProcess)]
param(
    [Parameter(Mandatory)][ValidateSet('Debug','Release')][string]$Variante,
    [ValidateRange(0, 2100000000)][int]$CodigoAnterior = 0,
    [string]$Almacen,
    [string]$AliasClave,
    [ValidatePattern('^[a-fA-F0-9]{64}$')][string]$CertificadoSHA256
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
$root = Split-Path -Parent $PSScriptRoot
$verify = Join-Path $PSScriptRoot 'android-verificar.ps1'
$state = & $verify -CodigoAnterior $CodigoAnterior
$private = Join-Path $root 'private'
if (!(Test-Path -LiteralPath "$root/dist/index.html" -PathType Leaf) -or
    !(Test-Path -LiteralPath "$root/dist/sw.js" -PathType Leaf)) {
    throw 'Falta la compilación web completa en dist.'
}
if ($Variante -eq 'Debug') {
    if ($Almacen -or $AliasClave -or $CertificadoSHA256) { throw 'Debug solo admite la identidad local de pruebas.' }
    if (!$state.ClaveDebugPresente) { throw 'Falta la identidad local de depuración. No se creará otra.' }
    if (!(Test-Path -LiteralPath "$env:LOCALAPPDATA/HomeGym/jdk-21/bin/java.exe" -PathType Leaf)) {
        throw 'apk-local.ps1 necesita el JDK de HomeGym en LOCALAPPDATA.'
    }
    if ($state.Faltantes -match '^(apksig|zipflinger|annotations)-') {
        throw 'Faltan bibliotecas para el empaquetado local. Revisa android-verificar.ps1.'
    }
    $null = & $verify -Variante BaseCI -CodigoAnterior $CodigoAnterior
    $debugApk = Join-Path $private 'HomeGym-debug.apk'
    if (!$PSCmdlet.ShouldProcess($debugApk, 'Combinar la base de CI con dist y firmar para pruebas')) { return }
    & "$PSScriptRoot/apk-local.ps1" | Out-Host
    & $verify -Variante Debug -CompararWeb -CodigoAnterior $CodigoAnterior
    return
}

if (!$Almacen -or !$AliasClave -or !$CertificadoSHA256) {
    throw 'Release exige -Almacen, -AliasClave y -CertificadoSHA256. No incluyas contraseñas.'
}
$store = Get-Item -LiteralPath $Almacen
if ($store.PSIsContainer -or $store.FullName.StartsWith("$root\", [StringComparison]::OrdinalIgnoreCase) -or
    $store.FullName.StartsWith("$env:LOCALAPPDATA\HomeGym\apk-debug\", [StringComparison]::OrdinalIgnoreCase) -or
    $store.Name -in 'debug.keystore','homegym-debug.p12' -or $AliasClave -eq 'androiddebugkey') {
    throw 'Indica una clave de distribución privada existente fuera del repositorio y distinta de la de depuración.'
}
for ($item = $store; $null -ne $item; $item = [IO.Directory]::GetParent($item.FullName)) {
    if ($item.LinkType) { throw 'Usa la ruta directa al almacén de distribución, sin enlaces.' }
}
$java = Join-Path $state.Jdk 'bin/java.exe'
$signer = Join-Path $state.BuildTools 'lib/apksigner.jar'
$align = Join-Path $state.BuildTools 'zipalign.exe'
$unsigned = Join-Path $root 'android/app/build/outputs/apk/release/app-release-unsigned.apk'
foreach ($file in @($java, $align, $signer, $unsigned)) {
    if (!(Test-Path -LiteralPath $file -PathType Leaf)) { throw "Falta $file" }
}
$output = Join-Path $private "HomeGym-$($state.Version)-release.apk"
if (Test-Path -LiteralPath $output) { throw 'Ya existe la APK privada de esta versión. No se reemplazará.' }
$inputReport = & $verify -Variante ReleaseSinFirma -Apk $unsigned -CompararWeb -CodigoAnterior $CodigoAnterior
if (!$PSCmdlet.ShouldProcess($output, 'Alinear, firmar y verificar la APK privada')) { return }
if ([Console]::IsInputRedirected) { throw 'Firma desde una terminal interactiva para que apksigner solicite la contraseña.' }

# Las salidas temporales usan nombres únicos y se retiran incluso si falla la firma.
[void][IO.Directory]::CreateDirectory($private)
$stem = Join-Path $private ("android-" + [guid]::NewGuid().ToString('N'))
$aligned = "$stem-aligned.apk"
$signed = "$stem-signed.apk"
try {
    & $align -P 16 4 $unsigned $aligned
    if ($LASTEXITCODE -ne 0) { throw 'Falló zipalign antes de firmar.' }
    if ((Get-FileHash -LiteralPath $unsigned -Algorithm SHA256).Hash -ne $inputReport.ApkSHA256) {
        throw 'El APK de entrada cambió durante la alineación.'
    }
    # Usar la consola de Java directamente. Sin contraseñas en argumentos ni variables de entorno.
    & $java -jar $signer sign --ks $store.FullName --ks-key-alias $AliasClave --v2-signing-enabled true --v3-signing-enabled true --v4-signing-enabled false --out $signed $aligned
    if ($LASTEXITCODE -ne 0) { throw 'Falló la firma privada.' }
    & $align -c -P 16 4 $signed
    if ($LASTEXITCODE -ne 0) { throw 'La APK firmada está desalineada.' }
    & $java -jar $signer verify $signed
    if ($LASTEXITCODE -ne 0) { throw 'apksigner rechazó la firma.' }
    $result = & $verify -Variante Release -Apk $signed -CertificadoSHA256 $CertificadoSHA256 -CompararWeb -CodigoAnterior $CodigoAnterior
    [IO.File]::Move($signed, $output, $false)
    $result.Archivo = $output
    $result
} finally {
    foreach ($file in @($aligned, $signed)) {
        if (Test-Path -LiteralPath $file -PathType Leaf) { Remove-Item -LiteralPath $file -ErrorAction Stop }
    }
}
