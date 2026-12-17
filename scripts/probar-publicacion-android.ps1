#Requires -Version 7.2
[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

function Assert-HomeGymPublication([bool]$Condition, [string]$Message) {
    if (!$Condition) { throw $Message }
}

$privateRoot = [IO.Path]::GetFullPath((Join-Path (Split-Path -Parent $PSScriptRoot) 'private'))
$source = Join-Path $PSScriptRoot 'preparar-publicacion-android.ps1'
if (!(Test-Path -LiteralPath $source -PathType Leaf)) {
    throw 'Falta el script preparar-publicacion-android.ps1 que se va a probar.'
}
$fixture = Join-Path $privateRoot ('probar-publicacion-android-' + [guid]::NewGuid().ToString('N'))
$fixtureScripts = Join-Path $fixture 'scripts'
$fixturePrivate = Join-Path $fixture 'private'
$runner = Join-Path $fixtureScripts 'preparar-publicacion-android.ps1'

try {
    [void][IO.Directory]::CreateDirectory($fixtureScripts)
    [void][IO.Directory]::CreateDirectory($fixturePrivate)
    Copy-Item -LiteralPath $source -Destination $runner
    @'
[CmdletBinding()]
param(
    [string]$Variante, [string]$Apk, [string]$CertificadoSHA256,
    [int]$CodigoAnterior, [switch]$CompararWeb, [switch]$ReferenciaAnterior
)
$ErrorActionPreference = 'Stop'
if ($Variante -cne 'Release') { throw 'El harness espera una APK de distribución.' }
$apkPath = (Resolve-Path -LiteralPath $Apk).Path
$apkName = [IO.Path]::GetFileNameWithoutExtension($apkPath)
if ($apkName -eq 'actual') {
    if (!$CompararWeb -or $ReferenciaAnterior) { throw 'La APK nueva debe compararse con el contenido web.' }
} elseif (!$ReferenciaAnterior -or $CompararWeb) {
    throw 'La APK anterior debe inspeccionarse como referencia histórica.'
}
$report = switch ($apkName) {
    actual { @{ Version = '0.15.0'; Code = 15; Cert = 'A' * 64 } }
    anterior { @{ Version = '0.14.0'; Code = 14; Cert = 'A' * 64 } }
    'igual-codigo' { @{ Version = '0.14.0'; Code = 15; Cert = 'A' * 64 } }
    'mayor-version' { @{ Version = '0.16.0'; Code = 14; Cert = 'A' * 64 } }
    'otra-firma' { @{ Version = '0.14.0'; Code = 14; Cert = 'B' * 64 } }
    default { throw 'APK ficticia desconocida.' }
}
if ($CertificadoSHA256 -and $report.Cert -ne $CertificadoSHA256) { throw 'El certificado ficticio no coincide.' }
if ($report.Code -le $CodigoAnterior) { throw 'El código ficticio no aumenta.' }
[pscustomobject]@{
    Archivo = $apkPath
    Paquete = 'com.rseguranot.homegym'
    Version = $report.Version
    VersionCode = $report.Code
    ReferenciaAnterior = $ReferenciaAnterior.IsPresent
    FirmaV2 = $true
    FirmaV3 = $true
    CertificadoSHA256 = $report.Cert
    ApkSHA256 = (Get-FileHash -LiteralPath $apkPath -Algorithm SHA256).Hash
    ArchivosWeb = 3
    ComparadoConDist = $CompararWeb.IsPresent
}
'@ | Set-Content -LiteralPath (Join-Path $fixtureScripts 'android-verificar.ps1') -Encoding utf8

    foreach ($name in 'actual', 'anterior', 'igual-codigo', 'mayor-version', 'otra-firma') {
        Set-Content -LiteralPath (Join-Path $fixturePrivate "$name.apk") -Value "Archivo ficticio $name" -Encoding utf8
    }

    $arguments = @{
        Apk = (Join-Path $fixturePrivate 'actual.apk')
        CertificadoSHA256 = 'A' * 64
        Portal = 'https://piloto.example.test/'
        EndpointManifiesto = 'https://piloto.example.test/android/version.json'
        ClaveObjeto = 'releases/HomeGym-0.15.0.apk'
        VersionId = 'VersionIdFicticio+15='
        Familias = @('00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000002')
    }
    $previous = Join-Path $fixturePrivate 'anterior.apk'
    $expectedHash = (Get-FileHash -LiteralPath $arguments.Apk -Algorithm SHA256).Hash

    function Assert-HomeGymJsonFields($Document, [string[]]$Fields) {
        Assert-HomeGymPublication ($Document -is [System.Collections.IDictionary]) 'Se esperaba un objeto JSON.'
        Assert-HomeGymPublication ($Document.Count -eq $Fields.Count) 'El JSON contiene campos ajenos al contrato o le faltan campos.'
        foreach ($field in $Fields) {
            Assert-HomeGymPublication ($Document.Contains($field)) "Falta $field en el JSON."
        }
    }

    function Read-HomeGymPublication([string]$OutputDirectory) {
        $files = @(Get-ChildItem -LiteralPath $OutputDirectory -Filter '*.json' -File)
        Assert-HomeGymPublication ($files.Count -eq 2) 'Se esperaban dos archivos JSON.'
        $manifest = Get-Content -LiteralPath (Join-Path $OutputDirectory 'manifest.json') -Raw | ConvertFrom-Json -AsHashtable
        $release = Get-Content -LiteralPath (Join-Path $OutputDirectory 'release-config.json') -Raw | ConvertFrom-Json -AsHashtable
        Assert-HomeGymJsonFields $manifest @('version', 'url', 'sha256')
        Assert-HomeGymJsonFields $release @('key', 'objectVersion', 'version', 'versionCode', 'sha256', 'families')
        Assert-HomeGymPublication ($manifest.version -ceq '0.15.0' -and $release.version -ceq '0.15.0') 'Versión inesperada en los JSON.'
        Assert-HomeGymPublication ($manifest.url -ceq $arguments.Portal) 'El manifiesto debe enlazar a la raíz del portal.'
        Assert-HomeGymPublication ($manifest.sha256 -eq $expectedHash -and $release.sha256 -eq $expectedHash) 'El SHA-256 debe identificar los bytes del archivo ficticio.'
        Assert-HomeGymPublication ($release.versionCode -is [ValueType] -and $release.versionCode -eq 15) 'El código de versión debe ser el número 15.'
        Assert-HomeGymPublication ($release.key -ceq $arguments.ClaveObjeto -and $release.objectVersion -ceq $arguments.VersionId) 'La configuración debe conservar la clave y la versión del objeto.'
        Assert-HomeGymPublication ($release.families -is [array] -and
            (($release.families | Sort-Object) -join ',') -ceq (($arguments.Familias | Sort-Object) -join ',')) 'Las familias de la configuración privada no coinciden.'
        return $files
    }

    function Assert-HomeGymPublicationRejected([string]$CaseName, [hashtable]$Overrides, [string]$OutputDirectory) {
        $call = $arguments.Clone()
        $call.DirectorioSalida = $OutputDirectory
        foreach ($item in $Overrides.GetEnumerator()) { $call[$item.Key] = $item.Value }
        $rejected = $false
        if (!$call.ContainsKey('Anterior') -and !$call.ContainsKey('PrimeraDistribucion')) {
            # El runspace sin host impide que el parámetro obligatorio abra una solicitud interactiva.
            $nonInteractive = [PowerShell]::Create()
            try {
                [void]$nonInteractive.AddCommand($runner).AddParameters($call)
                [void]$nonInteractive.Invoke()
                $rejected = $nonInteractive.HadErrors
            } catch { $rejected = $true }
            finally { $nonInteractive.Dispose() }
        } else {
            try { & $runner @call | Out-Null }
            catch { $rejected = $true }
        }
        Assert-HomeGymPublication $rejected "Se aceptó indebidamente el caso $CaseName."
    }

    $updates = Join-Path $fixturePrivate 'actualizacion'
    & $runner @arguments -Anterior $previous -DirectorioSalida $updates | Out-Null
    $files = @(Read-HomeGymPublication $updates)
    $before = @{}
    foreach ($file in $files) { $before[$file.FullName] = (Get-FileHash -LiteralPath $file.FullName).Hash }
    Assert-HomeGymPublicationRejected 'sobrescritura' @{ Anterior = $previous; VersionId = 'OtroVersionIdFicticio' } $updates
    Assert-HomeGymPublication (@(Get-ChildItem -LiteralPath $updates -Filter '*.json' -File).Count -eq 2) 'El rechazo dejó archivos adicionales.'
    foreach ($path in $before.Keys) {
        Assert-HomeGymPublication ((Get-FileHash -LiteralPath $path).Hash -eq $before[$path]) 'Se modificó un JSON existente.'
    }

    $first = Join-Path $fixturePrivate 'primera'
    & $runner @arguments -PrimeraDistribucion -DirectorioSalida $first | Out-Null
    Read-HomeGymPublication $first | Out-Null

    $cases = @(
        @{ Name = 'sin distribución explícita'; Changes = @{} }
        @{ Name = 'opciones incompatibles'; Changes = @{ Anterior = $previous; PrimeraDistribucion = $true } }
        @{ Name = 'código igual'; Changes = @{ Anterior = (Join-Path $fixturePrivate 'igual-codigo.apk') } }
        @{ Name = 'versión anterior superior'; Changes = @{ Anterior = (Join-Path $fixturePrivate 'mayor-version.apk') } }
        @{ Name = 'otra firma anterior'; Changes = @{ Anterior = (Join-Path $fixturePrivate 'otra-firma.apk') } }
        @{ Name = 'huella incorrecta'; Changes = @{ Anterior = $previous; CertificadoSHA256 = ('B' * 64) } }
        @{ Name = 'portal HTTP'; Changes = @{ Anterior = $previous; Portal = 'http://piloto.example.test/' } }
        @{ Name = 'portal con ruta'; Changes = @{ Anterior = $previous; Portal = 'https://piloto.example.test/android/' } }
        @{ Name = 'portal con query'; Changes = @{ Anterior = $previous; Portal = 'https://piloto.example.test/?token=ficticio' } }
        @{ Name = 'manifiesto de otro origen'; Changes = @{ Anterior = $previous; EndpointManifiesto = 'https://otro.example.test/android/version.json' } }
        @{ Name = 'clave con segmento padre'; Changes = @{ Anterior = $previous; ClaveObjeto = 'releases/../HomeGym.apk' } }
        @{ Name = 'versión de objeto nula'; Changes = @{ Anterior = $previous; VersionId = 'null' } }
        @{ Name = 'familia inválida'; Changes = @{ Anterior = $previous; Familias = @('familia-ficticia') } }
        @{ Name = 'familias duplicadas'; Changes = @{ Anterior = $previous; Familias = @($arguments.Familias[0], $arguments.Familias[0]) } }
    )
    for ($index = 0; $index -lt $cases.Count; $index++) {
        $case = $cases[$index]
        $output = Join-Path $fixturePrivate "rechazo-$index"
        Assert-HomeGymPublicationRejected $case.Name $case.Changes $output
        if (Test-Path -LiteralPath $output) {
            Assert-HomeGymPublication (@(Get-ChildItem -LiteralPath $output -Filter '*.json' -File).Count -eq 0) "El caso $($case.Name) dejó un JSON."
        }
    }
    $outside = Join-Path $fixture 'fuera-de-private'
    Assert-HomeGymPublicationRejected 'salida fuera de private' @{ Anterior = $previous } $outside
    Assert-HomeGymPublication (!(Test-Path -LiteralPath $outside)) 'Se creó una carpeta fuera de private.'
    Write-Output "Actualización y primera distribución correctas. $($cases.Count + 2) rechazos, sin archivos sobrescritos."
} finally {
    $resolvedFixture = [IO.Path]::GetFullPath($fixture)
    if ([IO.Path]::GetDirectoryName($resolvedFixture) -eq $privateRoot -and
        [IO.Path]::GetFileName($resolvedFixture) -match '^probar-publicacion-android-[a-f0-9]{32}$' -and
        (Test-Path -LiteralPath $resolvedFixture -PathType Container)) {
        Remove-Item -LiteralPath $resolvedFixture -Recurse -Force
    }
}
