#Requires -Version 7.2
[CmdletBinding()]
param(
    [Parameter(Mandatory)][ValidateSet('Debug', 'Release')][string]$Variante,
    [Parameter(Mandatory)][string]$Apk,
    [Parameter(Mandatory)][ValidatePattern('\A[a-fA-F0-9]{64}\z')][string]$CertificadoSHA256,
    [Parameter(Mandatory)][ValidatePattern('\A[A-Za-z0-9][A-Za-z0-9._:-]{0,127}\z')][string]$Serial,
    [string]$Adb,
    [switch]$ReferenciaAnterior
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
. (Join-Path $PSScriptRoot 'android-apk-bytes.ps1')
if ($Serial -match '^emulator-') { throw 'Selecciona un teléfono físico de prueba.' }
if (!$Adb) {
    $sdk = if ($env:ANDROID_HOME) { $env:ANDROID_HOME } else { $env:ANDROID_SDK_ROOT }
    if (!$sdk -and $IsWindows) { $sdk = Join-Path $env:LOCALAPPDATA 'Android/Sdk' }
    if (!$sdk) { throw 'Indica -Adb o configura ANDROID_HOME.' }
    $executable = if ($IsWindows) { 'adb.exe' } else { 'adb' }
    $Adb = Join-Path $sdk "platform-tools/$executable"
}
$adbPath = (Get-Item -LiteralPath $Adb).FullName

function Read-Device([string[]]$Arguments) {
    $PSNativeCommandUseErrorActionPreference = $false
    $lines = @(& $adbPath -s $Serial @Arguments 2>$null)
    if ($LASTEXITCODE -ne 0) {
        throw 'ADB no pudo leer el teléfono seleccionado. Revisa la conexión y la autorización de depuración.'
    }
    ($lines -join "`n").Trim()
}

if ((Read-Device @('get-state')) -cne 'device') { throw 'El teléfono seleccionado no está listo en ADB.' }
foreach ($property in 'ro.kernel.qemu', 'ro.boot.qemu') {
    if ((Read-Device @('shell', 'getprop', $property)) -cnotin '', '0') {
        throw 'El dispositivo se identifica como emulador. Usa un teléfono físico de prueba.'
    }
}
$api = Read-Device @('shell', 'getprop', 'ro.build.version.sdk')
if ($api -cnotmatch '\A[0-9]{2,3}\z' -or [int]$api -lt 24) { throw 'No se pudo confirmar una versión compatible de Android.' }

$reference = & (Join-Path $PSScriptRoot 'android-verificar.ps1') -Variante $Variante -Apk $Apk `
    -CertificadoSHA256 $CertificadoSHA256 -ReferenciaAnterior:$ReferenciaAnterior
Assert-AndroidApkBytes -ReadDevice ${function:Read-Device} -Package $reference.Paquete -ExpectedHash $reference.ApkSHA256
[pscustomobject]@{
    Variante = $Variante
    Paquete = $reference.Paquete
    AndroidApi = [int]$api
    Version = $reference.Version
    VersionCode = $reference.VersionCode
    CertificadoSHA256 = $reference.CertificadoSHA256
    ApkSHA256 = $reference.ApkSHA256
    CoincideConApkFirmada = $true
}
