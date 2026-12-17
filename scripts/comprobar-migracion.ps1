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
$new = & $verify -Variante Debug -Apk $Actual -CodigoAnterior $old.VersionCode -CertificadoSHA256 $old.CertificadoSHA256 -CompararWeb
if ($old.VersionCode -notin 7,8 -or $new.VersionCode -ne 9) {
    throw 'Este recorrido valida el paso de 0.7.0 u 0.8.0 a 0.9.0.'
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
$options = @(if ($old.VersionCode -eq 8) { '--desde-08' })
& node (Join-Path $PSScriptRoot 'probar-actualizacion.mjs') $previous $current @options
if ($LASTEXITCODE) { throw 'No se pudo comprobar la continuidad de los datos.' }
$new | Select-Object Version,VersionCode,FirmaV2,FirmaV3,ArchivosWeb,ComparadoConDist,ApkSHA256
