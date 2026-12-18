#Requires -Version 7.2
# Comprueba los recursos de dos APK locales de prueba sin instalar ni publicar.
[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$Anterior,
    [Parameter(Mandatory)][string]$Actual
)
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
$root = Split-Path -Parent $PSScriptRoot
$verify = Join-Path $PSScriptRoot 'android-verificar.ps1'
$old = & $verify -Variante Debug -Apk $Anterior -ReferenciaAnterior
$historical = @{ 7 = @(8,9); 8 = @(9); 9 = @(10); 10 = @(11); 11 = @(12); 12 = @(13); 13 = @(14) }
if (($old.VersionCode -ne 14 -and !$historical.ContainsKey($old.VersionCode)) -or $old.Version -cne "0.$($old.VersionCode).0") {
    throw 'Se esperaba una APK de origen entre HomeGym 0.7.0 (7) y 0.14.0 (14).'
}
if ($old.VersionCode -eq 14) {
    $new = & $verify -Variante Debug -Apk $Actual -CodigoAnterior $old.VersionCode -CertificadoSHA256 $old.CertificadoSHA256 -CompararWeb
    if ($new.VersionCode -ne 15 -or $new.Version -cne '0.15.0') {
        throw 'Para actualizar desde 0.14.0 se requiere HomeGym 0.15.0 (15).'
    }
} else {
    # Las dos APK históricas deben compartir certificado. El dist actual corresponde a 0.15.0.
    $new = & $verify -Variante Debug -Apk $Actual -CertificadoSHA256 $old.CertificadoSHA256 -ReferenciaAnterior
    if ($new.VersionCode -notin $historical[$old.VersionCode] -or $new.Version -cne "0.$($new.VersionCode).0") {
        throw 'Las rutas históricas admitidas son 0.7.0 a 0.8.0 o 0.9.0, 0.8.0 a 0.9.0, 0.9.0 a 0.10.0, 0.10.0 a 0.11.0, 0.11.0 a 0.12.0, 0.12.0 a 0.13.0 y 0.13.0 a 0.14.0.'
    }
}

function Export-HomeGymWeb($Package, [string]$Directory) {
    $prefix = 'assets/public/'
    $zip = [IO.Compression.ZipFile]::OpenRead($Package.Archivo)
    try {
        foreach ($entry in $zip.Entries) {
            if (!$entry.FullName.StartsWith($prefix, [StringComparison]::Ordinal) -or !$entry.Name) { continue }
            $name = $entry.FullName.Substring($prefix.Length)
            if ($name -cnotmatch '^[a-zA-Z0-9._/-]+$' -or $name -match '(^|/)\.{0,2}(/|$)') {
                throw 'Ruta inesperada en los recursos web.'
            }
            $path = [IO.Path]::GetFullPath($name, $Directory)
            if (![IO.Path]::GetRelativePath($Directory, $path).Replace('\','/').Equals($name)) {
                throw 'Ruta de recurso ambigua.'
            }
            [void][IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($path))
            [IO.Compression.ZipFileExtensions]::ExtractToFile($entry, $path, $false)
        }
    } finally { $zip.Dispose() }
    if ((Get-FileHash -LiteralPath $Package.Archivo).Hash -ne $Package.ApkSHA256) {
        throw 'La APK cambió durante la extracción.'
    }
}

$folder = Join-Path $root ('private/migracion-' + [guid]::NewGuid().ToString('N'))
$previous = Join-Path $folder 'anterior'
$current = Join-Path $folder 'actual'
Export-HomeGymWeb $old $previous
Export-HomeGymWeb $new $current
$options = @(switch ($old.VersionCode) {
    8 { '--desde-08' }
    9 { '--desde-09' }
    10 { '--desde-10' }
    11 { '--desde-11' }
    12 { '--desde-12' }
    13 { '--desde-13' }
    14 { '--desde-14' }
})
& node (Join-Path $PSScriptRoot 'probar-actualizacion.mjs') $previous $current @options
if ($LASTEXITCODE) { throw 'No se pudo comprobar la continuidad de los datos.' }
$new | Select-Object Version,VersionCode,FirmaV2,FirmaV3,ArchivosWeb,ComparadoConDist,ApkSHA256
