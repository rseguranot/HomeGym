#Requires -Version 7.2
[CmdletBinding(DefaultParameterSetName = 'Actualizacion')]
param(
    [Parameter(Mandatory)][string]$Apk,
    [Parameter(Mandatory)][ValidatePattern('\A[0-9a-fA-F]{64}\z')][string]$CertificadoSHA256,
    [Parameter(Mandatory, ParameterSetName = 'Actualizacion')][string]$Anterior,
    [Parameter(Mandatory, ParameterSetName = 'Primera')][switch]$PrimeraDistribucion,
    [Parameter(Mandatory)][string]$Portal,
    [Parameter(Mandatory)][string]$EndpointManifiesto,
    [Parameter(Mandatory)][string]$ClaveObjeto,
    [Parameter(Mandatory)][string]$VersionId,
    [Parameter(Mandatory)][string[]]$Familias,
    [ValidatePattern('\A[a-z0-9][a-z0-9-]{1,61}[a-z0-9]\z')][string]$BucketPrivado,
    [ValidatePattern('\A[0-9]{12}\z')][string]$CuentaAws,
    [ValidatePattern('\A[a-z]{2}-[a-z]+-[1-9][0-9]*\z')][string]$RegionAws,
    [string]$DirectorioSalida
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
if (!$IsWindows -and !$IsLinux) { throw 'Usa PowerShell 7.2 o superior en Windows o Linux.' }
if ($PSCmdlet.ParameterSetName -eq 'Primera' -and !$PrimeraDistribucion) {
    throw 'Confirma la primera entrega con -PrimeraDistribucion.'
}
$checkObject = $BucketPrivado -or $CuentaAws -or $RegionAws
if ($checkObject -and !($BucketPrivado -and $CuentaAws -and $RegionAws)) {
    throw 'La comprobación de S3 requiere BucketPrivado, CuentaAws y RegionAws juntos.'
}

function Get-PublicationHttpsUri([string]$Value, [string]$Name) {
    $uri = $null
    if ($Value -notmatch '\Ahttps://[^/?#@\\]+(?:/|\z)' -or $Value -match '[\s\\?#\x00-\x1f\x7f]' -or
        ![Uri]::TryCreate($Value, [UriKind]::Absolute, [ref]$uri) -or
        $uri.Scheme -ne 'https' -or $uri.UserInfo -or !$uri.Host) {
        throw "$Name exige una URL HTTPS sin credenciales, consulta ni fragmento."
    }
    $uri
}

$portalUri = Get-PublicationHttpsUri $Portal 'Portal'
$endpointUri = Get-PublicationHttpsUri $EndpointManifiesto 'EndpointManifiesto'
if ($Portal -notmatch '\Ahttps://[^/]+/?\z' -or $portalUri.AbsolutePath -cne '/' -or
    $portalUri.IdnHost -ne $endpointUri.IdnHost -or $portalUri.Port -ne $endpointUri.Port) {
    throw 'Portal debe ser la raíz HTTPS del mismo origen que EndpointManifiesto.'
}
if ($ClaveObjeto.Length -gt 1024 -or $ClaveObjeto -cnotmatch '\A[A-Za-z0-9][A-Za-z0-9._/-]*\.apk\z' -or
    $ClaveObjeto -match '(?:\A|/)(?:\.{1,2})?(?:/|\z)') {
    throw 'ClaveObjeto no es una clave APK válida.'
}
if ($VersionId -ceq 'null' -or $VersionId -cnotmatch '\A[A-Za-z0-9._~+=/-]{1,1024}\z') {
    throw 'VersionId debe identificar una versión de S3.'
}
$ids = [Collections.Generic.HashSet[string]]::new([StringComparer]::Ordinal)
if (!$Familias.Count) { throw 'Indica al menos una familia.' }
foreach ($id in $Familias) {
    if ($id -cnotmatch '\A[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\z' -or
        !$ids.Add($id)) {
        throw 'Familias debe contener UUID v4 en minúsculas y sin duplicados.'
    }
}

$root = Split-Path -Parent $PSScriptRoot
$private = Join-Path $root 'private'
$verify = Join-Path $PSScriptRoot 'android-verificar.ps1'

function New-PublicationDirectory([string]$Path) {
    if ($IsLinux) {
        $mkdir = Get-Command -Name mkdir -CommandType Application -ErrorAction Stop | Select-Object -First 1
        $PSNativeCommandUseErrorActionPreference = $false
        & $mkdir.Source -m 700 -- $Path
        if ($LASTEXITCODE -ne 0) { throw 'No se pudo reservar una carpeta de salida nueva.' }
        return
    }
    if (!('HomeGym.PublicationDirectory' -as [type])) {
        Add-Type -TypeDefinition @'
using System;
using System.ComponentModel;
using System.Runtime.InteropServices;

namespace HomeGym {
    public static class PublicationDirectory {
        [DllImport("kernel32.dll", CharSet = CharSet.Unicode, ExactSpelling = true, SetLastError = true)]
        [return: MarshalAs(UnmanagedType.Bool)]
        private static extern bool CreateDirectoryW(string path, IntPtr attributes);

        public static void CreateExclusive(string path) {
            if (!CreateDirectoryW(path, IntPtr.Zero)) {
                throw new Win32Exception(Marshal.GetLastWin32Error());
            }
        }
    }
}
'@
    }
    [HomeGym.PublicationDirectory]::CreateExclusive($Path)
}

function Assert-PublicationOutput([string]$Path) {
    $relative = [IO.Path]::GetRelativePath($private, $Path)
    $parts = $relative.Split([IO.Path]::DirectorySeparatorChar)
    if ([IO.Path]::IsPathRooted($relative) -or $relative -eq '.') {
        throw 'La carpeta de salida debe estar dentro de private.'
    }
    $current = $private
    foreach ($part in @('') + $parts) {
        if ($part) {
            if ($part -in '.', '..' -or $part.EndsWith('.') -or $part.EndsWith(' ') -or
                $part.Contains('\') -or $part.IndexOfAny([IO.Path]::GetInvalidFileNameChars()) -ge 0 -or
                $part -match '\A(CON|PRN|AUX|NUL|COM[1-9¹²³]|LPT[1-9¹²³])(?:\.|\z)') {
                throw 'La carpeta de salida debe estar dentro de private y usar nombres de directorio válidos.'
            }
            $current = Join-Path $current $part
        }
        $item = Get-Item -LiteralPath $current -Force -ErrorAction SilentlyContinue
        if ($null -ne $item -and (!$item.PSIsContainer -or
                ($item.Attributes -band [IO.FileAttributes]::ReparsePoint))) {
            throw 'La ruta de salida contiene un archivo o un enlace.'
        }
    }
    if (Test-Path -LiteralPath $Path) { throw 'La carpeta de salida ya existe.' }
}

function Invoke-PublicationAws([string[]]$Command) {
    $PSNativeCommandUseErrorActionPreference = $false
    $json = & aws @Command --profile personal --region $RegionAws --output json --no-cli-pager --no-cli-auto-prompt 2>$null
    if ($LASTEXITCODE -ne 0) {
        throw 'AWS CLI no pudo verificar el objeto con el perfil personal.'
    }
    try {
        $data = ($json -join "`n") | ConvertFrom-Json -AsHashtable
        if ($data -isnot [System.Collections.IDictionary]) { throw 'Se esperaba un objeto.' }
        return $data
    } catch {
        throw 'AWS CLI no devolvió una respuesta de verificación válida.'
    }
}

function Assert-UploadedApk([long]$Length, [string]$Hash) {
    $identity = Invoke-PublicationAws @('sts', 'get-caller-identity',
        '--endpoint-url', "https://sts.$RegionAws.amazonaws.com")
    if ($identity['Account'] -cne $CuentaAws) {
        throw 'El perfil personal no corresponde a la cuenta prevista para el piloto.'
    }

    $temp = Join-Path ([IO.Path]::GetTempPath()) ('homegym-s3-' + [guid]::NewGuid().ToString('N'))
    New-PublicationDirectory $temp
    $copy = Join-Path $temp 'release.apk'
    try {
        $object = Invoke-PublicationAws @('s3api', 'get-object', '--bucket', $BucketPrivado,
            '--key', $ClaveObjeto, "--version-id=$VersionId", '--expected-bucket-owner', $CuentaAws,
            '--endpoint-url', "https://s3.$RegionAws.amazonaws.com", $copy)
        if ($object['VersionId'] -cne $VersionId -or $object['ContentLength'] -ne $Length -or
            !(Test-Path -LiteralPath $copy -PathType Leaf) -or
            (Get-Item -LiteralPath $copy).Length -ne $Length -or
            (Get-FileHash -LiteralPath $copy -Algorithm SHA256).Hash -ne $Hash) {
            throw 'La versión descargada de S3 no coincide con la APK firmada.'
        }
    } finally {
        [IO.File]::Delete($copy)
        [IO.Directory]::Delete($temp, $false)
    }
}

if ($DirectorioSalida) {
    if ($DirectorioSalida -match '\A(?:\\\\|//|[a-zA-Z]:[^\\/])' -or
        ([IO.Path]::IsPathRooted($DirectorioSalida) -and ![IO.Path]::IsPathFullyQualified($DirectorioSalida))) {
        throw 'Usa una ruta local dentro de private.'
    }
    $destination = [IO.Path]::TrimEndingDirectorySeparator(
        [IO.Path]::GetFullPath($DirectorioSalida, (Get-Location).ProviderPath))
    Assert-PublicationOutput $destination
}

# Mantener el archivo original abierto mientras se produce y comprueba el reporte.
$apkPath = (Get-Item -LiteralPath $Apk -Force).FullName
$apkLock = [IO.File]::Open($apkPath, [IO.FileMode]::Open, [IO.FileAccess]::Read, [IO.FileShare]::Read)
try {
    $validation = @{
        Variante = 'Release'
        Apk = $apkPath
        CertificadoSHA256 = $CertificadoSHA256
        CompararWeb = $true
    }
    $previous = $null
    if ($PSCmdlet.ParameterSetName -eq 'Actualizacion') {
        $previous = & $verify -Variante Release -Apk $Anterior -CertificadoSHA256 $CertificadoSHA256 -ReferenciaAnterior
        $validation.CodigoAnterior = $previous.VersionCode
    }
    $release = & $verify @validation
    $version = $release.Version
    $versionCode = $release.VersionCode
    $sha256 = $release.ApkSHA256.ToLowerInvariant()
    if ($release.Paquete -cne 'com.rseguranot.homegym' -or !$release.FirmaV2 -or !$release.FirmaV3 -or
        $release.CertificadoSHA256 -ne $CertificadoSHA256 -or !$release.ComparadoConDist -or
        $version -cnotmatch '\A(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\z' -or
        $versionCode -lt 1 -or $versionCode -gt 2100000000 -or $sha256 -cnotmatch '\A[0-9a-f]{64}\z') {
        throw 'El reporte no corresponde a una APK de distribución verificada.'
    }
    if ($null -ne $previous -and ([version]$previous.Version -ge [version]$version -or
            $previous.VersionCode -ge $versionCode -or $previous.CertificadoSHA256 -ne $release.CertificadoSHA256 -or
            $previous.Paquete -cne $release.Paquete)) {
        throw 'La versión y el código anteriores deben ser inferiores y conservar el paquete y el certificado.'
    }

    if ($checkObject) { Assert-UploadedApk $apkLock.Length $sha256 }

    $manifest = [ordered]@{ version = $version; url = $portalUri.AbsoluteUri; sha256 = $sha256 }
    $config = [ordered]@{
        key = $ClaveObjeto
        objectVersion = $VersionId
        version = $version
        versionCode = [int]$versionCode
        sha256 = $sha256
        families = $Familias
    }
    if (!$DirectorioSalida) { $destination = Join-Path $private "publicacion-android/$version" }
    Assert-PublicationOutput $destination
    $parent = [IO.Path]::GetDirectoryName($destination)
    [void][IO.Directory]::CreateDirectory($parent)
    Assert-PublicationOutput $destination
    $manifestPath = Join-Path $destination 'manifest.json'
    $configPath = Join-Path $destination 'release-config.json'
    $utf8 = [Text.UTF8Encoding]::new($false)
    $documents = @(
        @{ Path = $manifestPath; Bytes = $utf8.GetBytes(($manifest | ConvertTo-Json) + [Environment]::NewLine) }
        @{ Path = $configPath; Bytes = $utf8.GetBytes(($config | ConvertTo-Json) + [Environment]::NewLine) }
    )
    $created = [Collections.Generic.List[string]]::new()
    New-PublicationDirectory $destination
    try {
        foreach ($document in $documents) {
            $output = [IO.File]::Open($document.Path, [IO.FileMode]::CreateNew, [IO.FileAccess]::Write, [IO.FileShare]::None)
            try {
                $created.Add($document.Path)
                $output.Write($document.Bytes, 0, $document.Bytes.Length)
            } finally {
                $output.Dispose()
            }
        }
        # Linux permite sustituir una ruta aunque el descriptor anterior siga abierto.
        if ((Get-FileHash -InputStream $apkLock -Algorithm SHA256).Hash -ne $sha256 -or
            (Get-FileHash -LiteralPath $apkPath -Algorithm SHA256).Hash -ne $sha256) {
            throw 'La APK ya no coincide con el reporte de verificación.'
        }
    } catch {
        foreach ($path in $created) {
            try { [IO.File]::Delete($path) } catch { Write-Warning 'No se pudo retirar un archivo de esta ejecución.' }
        }
        try {
            [IO.Directory]::Delete($destination, $false)
        } catch [IO.IOException] {
            # Una carpeta ocupada se conserva.
        } catch [UnauthorizedAccessException] {
            Write-Warning 'No se pudo retirar la carpeta de esta ejecución.'
        }
        throw
    }
    [pscustomobject]@{
        ManifestPath = $manifestPath
        ReleaseConfigPath = $configPath
        ApkSHA256 = $sha256
        ObjetoS3Verificado = $checkObject
    }
} finally {
    $apkLock.Dispose()
}
