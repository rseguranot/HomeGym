#Requires -Version 7.2
# Ensayo de distribución con una clave efímera y valores ficticios.
param(
    [ValidatePattern('\Aemulator-[0-9]+\z')][string]$SerialEmulador,
    [switch]$ProbarSelector,
    [switch]$ProbarInstalador,
    [switch]$ProbarAvisos,
    [switch]$ProbarEntregaAviso,
    [switch]$ProbarEntregaNormal,
    [switch]$ProbarEntrenamientoSinRed
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
if ($ProbarSelector -and !$SerialEmulador) { throw 'El selector requiere un emulador desechable.' }
if ($ProbarInstalador -and !$ProbarSelector) { throw 'El instalador requiere el ensayo del selector.' }
if ($ProbarAvisos -and !$SerialEmulador) { throw 'Los avisos requieren un emulador desechable.' }
if (($ProbarEntregaAviso -or $ProbarEntregaNormal) -and !$ProbarAvisos) { throw 'La entrega requiere el ensayo de avisos.' }
if ($ProbarEntrenamientoSinRed -and !$SerialEmulador) { throw 'El entrenamiento requiere un emulador desechable.' }
$root = Split-Path -Parent $PSScriptRoot
$sdk = $env:ANDROID_HOME ?? $env:ANDROID_SDK_ROOT
if (!$sdk -or !$env:JAVA_HOME) { throw 'Configura el SDK Android y JAVA_HOME.' }
$exe = if ($IsWindows) { '.exe' } else { '' }
$java = Join-Path $env:JAVA_HOME "bin/java$exe"
$keytool = Join-Path $env:JAVA_HOME "bin/keytool$exe"
$zipalign = Join-Path $sdk "build-tools/35.0.0/zipalign$exe"
$apksigner = Join-Path $sdk 'build-tools/35.0.0/lib/apksigner.jar'
foreach ($tool in @($java, $keytool, $zipalign, $apksigner)) {
    if (!(Test-Path -LiteralPath $tool -PathType Leaf)) { throw 'Falta una herramienta de firma de prueba.' }
}

function Invoke-HomeGymFixtureTool([string]$Executable, [string[]]$Arguments) {
    & $Executable @Arguments
    if ($LASTEXITCODE -ne 0) { throw 'Falló una herramienta del ensayo de distribución.' }
}

function Build-HomeGymFixtureRelease([string]$OutputFile) {
    $arguments = @('-p', 'android', ':app:assembleRelease', '-Pandroid.builder.sdkDownload=false', '--no-daemon')
    if ($IsWindows) {
        Invoke-HomeGymFixtureTool './android/gradlew.bat' $arguments
    } else {
        Invoke-HomeGymFixtureTool 'sh' (@('android/gradlew') + $arguments)
    }
    $unsigned = Join-Path $root 'android/app/build/outputs/apk/release/app-release-unsigned.apk'
    $aligned = [IO.Path]::ChangeExtension($OutputFile, '.aligned.apk')
    Invoke-HomeGymFixtureTool $zipalign @('-P', '16', '4', $unsigned, $aligned)
    Invoke-HomeGymFixtureTool $java @('-jar', $apksigner, 'sign', '--ks', $keyStore,
        '--ks-key-alias', 'fixture', '--ks-pass', 'env:HG_FIXTURE_SIGNING_PASSWORD',
        '--key-pass', 'env:HG_FIXTURE_SIGNING_PASSWORD', '--v1-signing-enabled', 'false',
        '--v2-signing-enabled', 'true', '--v3-signing-enabled', 'true',
        '--v4-signing-enabled', 'false', '--out', $OutputFile, $aligned)
    Invoke-HomeGymFixtureTool $zipalign @('-c', '-P', '16', '4', $OutputFile)
}

function Assert-FixtureWebViewDebugging([string]$Apk, [bool]$Expected) {
    $archive = [IO.Compression.ZipFile]::OpenRead($Apk)
    try {
        $entry = $archive.GetEntry('assets/capacitor.config.json')
        if ($null -eq $entry) { throw 'El APK del ensayo no contiene capacitor.config.json.' }
        $reader = [IO.StreamReader]::new($entry.Open())
        try { $config = $reader.ReadToEnd() | ConvertFrom-Json -AsHashtable }
        finally { $reader.Dispose() }
        $android = $config['android']
        $enabled = $null -ne $android -and $android['webContentsDebuggingEnabled'] -ceq $true
        if ($enabled -ne $Expected) { throw 'La depuración WebView del APK de ensayo no coincide con el alcance previsto.' }
    } finally { $archive.Dispose() }
}

$fixture = Join-Path $root ('private/ensayo-release-' + [guid]::NewGuid().ToString('N'))
[void][IO.Directory]::CreateDirectory($fixture)
$keyStore = Join-Path $fixture 'firma-efimera.p12'
$cert = Join-Path $fixture 'firma-efimera.der'
$gradle = Join-Path $root 'android/app/build.gradle'
$original = [IO.File]::ReadAllText($gradle)
$manifest = Join-Path $root 'package.json'
$originalManifest = [IO.File]::ReadAllText($manifest)
$current = [version](ConvertFrom-Json $originalManifest).version
$npm = if ($IsWindows) { 'npm.cmd' } else { 'npm' }
$codeMatch = [regex]::Match($original, '(?m)^\s*versionCode\s+([0-9]+)\s*$')
if (!$codeMatch.Success -or [int]$codeMatch.Groups[1].Value -lt 2 -or $current -eq [version]'0.0.0') {
    throw 'El ensayo requiere una versión con una predecesora.'
}
$code = [int]$codeMatch.Groups[1].Value
$previous = if ($current.Build -gt 0) {
    "$($current.Major).$($current.Minor).$($current.Build - 1)"
} elseif ($current.Minor -gt 0) {
    "$($current.Major).$($current.Minor - 1).0"
} else {
    "$($current.Major - 1).0.0"
}

Push-Location $root
$oldPassword = $env:HG_FIXTURE_SIGNING_PASSWORD
$oldConfig = $env:HOMEGYM_ANDROID_RELEASE_CONFIG
$oldCdkOut = $env:CDK_OUTDIR
$oldUpdateUrl = $env:VITE_ANDROID_UPDATE_URL
$env:HG_FIXTURE_SIGNING_PASSWORD = [guid]::NewGuid().ToString('N')
try {
    Invoke-HomeGymFixtureTool $keytool @('-genkeypair', '-keystore', $keyStore, '-storetype', 'PKCS12',
        '-alias', 'fixture', '-keyalg', 'RSA', '-keysize', '2048', '-validity', '2',
        '-dname', 'CN=HomeGym CI Ficticio', '-storepass:env', 'HG_FIXTURE_SIGNING_PASSWORD')
    Invoke-HomeGymFixtureTool $keytool @('-exportcert', '-alias', 'fixture', '-keystore', $keyStore,
        '-storepass:env', 'HG_FIXTURE_SIGNING_PASSWORD', '-file', $cert)
    $fingerprint = (Get-FileHash -LiteralPath $cert -Algorithm SHA256).Hash
    $priorApk = Join-Path $fixture 'anterior.apk'
    $currentApk = Join-Path $fixture 'actual.apk'
    if ($SerialEmulador) {
        $env:VITE_ANDROID_UPDATE_URL = ''
        Invoke-HomeGymFixtureTool $npm @('run', 'android:sync:release')
    }
    if ($ProbarAvisos -or $ProbarEntrenamientoSinRed) {
        # Solo el APK posterior con la firma efímera puede exponer la WebView.
        # Cap sync ya generó este asset y volverá a regenerarlo para la APK previa.
        $fixtureCapacitor = Join-Path $root 'android/app/src/main/assets/capacitor.config.json'
        $originalCapacitor = [IO.File]::ReadAllBytes($fixtureCapacitor)
        try {
            $config = [Text.Encoding]::UTF8.GetString($originalCapacitor) | ConvertFrom-Json -AsHashtable
            if ($null -eq $config['android']) { $config['android'] = @{} }
            if ($config['android']['webContentsDebuggingEnabled'] -ceq $true) {
                throw 'La configuración normal de Android ya expone depuración WebView.'
            }
            $config['android']['webContentsDebuggingEnabled'] = $true
            [IO.File]::WriteAllText($fixtureCapacitor, ($config | ConvertTo-Json -Depth 20))
            Build-HomeGymFixtureRelease $currentApk
        } finally {
            [IO.File]::WriteAllBytes($fixtureCapacitor, $originalCapacitor)
        }
    } else {
        Build-HomeGymFixtureRelease $currentApk
    }
    $priorConfig = $original -replace '(?m)^(\s*versionCode\s+)[0-9]+', { $_.Groups[1].Value + ($code - 1) }
    $priorConfig = $priorConfig -replace '(?m)^(\s*versionName\s+)"[^"]+"', { $_.Groups[1].Value + '"' + $previous + '"' }
    try {
        [IO.File]::WriteAllText($gradle, $priorConfig)
        if ($SerialEmulador) {
            if ($ProbarSelector) {
                $env:VITE_ANDROID_UPDATE_URL = 'https://android-selector.example.test/updates/version.json'
            }
            $priorManifest = $originalManifest -replace '(?m)^([ ]*"version": ")[^"]+"', { $_.Groups[1].Value + $previous + '"' }
            [IO.File]::WriteAllText($manifest, $priorManifest)
            Invoke-HomeGymFixtureTool $npm @('run', 'android:sync:release')
            if ($ProbarSelector) {
                $index = Join-Path $root 'android/app/src/main/assets/public/index.html'
                $fixtureIndex = & node "$PSScriptRoot/fixtures/android-selector/manifest.mjs" $index $currentApk $current.ToString(3)
                if ($LASTEXITCODE -ne 0 -or !$fixtureIndex) { throw 'No se pudo generar el anuncio de ensayo.' }
                [IO.File]::WriteAllText($index, ($fixtureIndex -join "`n"))
            }
        }
        Build-HomeGymFixtureRelease $priorApk
    } finally {
        [IO.File]::WriteAllText($gradle, $original)
        if ($SerialEmulador) { [IO.File]::WriteAllText($manifest, $originalManifest) }
    }
    if ($ProbarAvisos -or $ProbarEntrenamientoSinRed) {
        Assert-FixtureWebViewDebugging $currentApk $true
        Assert-FixtureWebViewDebugging $priorApk $false
    }
    if ($SerialEmulador) {
        $env:VITE_ANDROID_UPDATE_URL = ''
        Invoke-HomeGymFixtureTool $npm @('run', 'android:sync:release')
    }
    $wrongCertificateRejected = $false
    try {
        & "$PSScriptRoot/android-verificar.ps1" -Variante Release -Apk $currentApk -CertificadoSHA256 ('0' * 64) | Out-Null
    } catch {
        if ($_.Exception.Message -ne 'El certificado no coincide con la huella indicada.') { throw }
        $wrongCertificateRejected = $true
    }
    if (!$wrongCertificateRejected) { throw 'Se aceptó una huella ajena a la APK de prueba.' }

    $out = Join-Path $fixture 'publicacion'
    $releaseArguments = @{
        Apk = $currentApk; Anterior = $priorApk; CertificadoSHA256 = $fingerprint
        Portal = 'https://piloto.example.test/'; EndpointManifiesto = 'https://piloto.example.test/updates/android.json'
        ClaveObjeto = "releases/HomeGym-$current.apk"; VersionId = 'version-ficticia-ci'
        Familias = @('00000000-0000-4000-8000-000000000001'); DirectorioSalida = $out
    }
    & "$PSScriptRoot/preparar-publicacion-android.ps1" @releaseArguments
    $digest = (Get-FileHash -LiteralPath $currentApk -Algorithm SHA256).Hash.ToLowerInvariant()
    $announcement = Get-Content -LiteralPath "$out/manifest.json" -Raw | ConvertFrom-Json
    $release = Get-Content -LiteralPath "$out/release-config.json" -Raw | ConvertFrom-Json
    if ($announcement.sha256 -cne $digest -or $release.sha256 -cne $digest -or
        $announcement.version -cne $current.ToString(3) -or $release.versionCode -ne $code) {
        throw 'Los metadatos del ensayo difieren de la APK final.'
    }

    $env:HOMEGYM_ANDROID_RELEASE_CONFIG = Join-Path $out 'release-config.json'
    $env:CDK_OUTDIR = Join-Path $fixture 'cdk'
    Invoke-HomeGymFixtureTool $npm @('--prefix', 'infra', 'run', 'synth')
    $template = Get-Content -LiteralPath "$env:CDK_OUTDIR/HomeGymAccounts.template.json" -Raw | ConvertFrom-Json -AsHashtable
    if (!($template.Resources.Values | Where-Object {
        $_['Properties'] -and $_['Properties']['RouteKey'] -eq 'POST /account/android-download'
    })) {
        throw 'CDK no generó la ruta con la configuración verificada.'
    }
    Write-Output 'Dos APK firmadas con una identidad efímera y la configuración de CDK se verificaron.'
    if ($SerialEmulador) {
        & "$PSScriptRoot/probar-actualizacion-emulador.ps1" -Anterior $priorApk -Actual $currentApk -Serial $SerialEmulador `
            -ProbarSelector:$ProbarSelector -ProbarInstalador:$ProbarInstalador -ProbarAvisos:$ProbarAvisos `
            -ProbarEntregaAviso:$ProbarEntregaAviso -ProbarEntregaNormal:$ProbarEntregaNormal `
            -ProbarEntrenamientoSinRed:$ProbarEntrenamientoSinRed
    }
} finally {
    $env:HG_FIXTURE_SIGNING_PASSWORD = $oldPassword
    $env:HOMEGYM_ANDROID_RELEASE_CONFIG = $oldConfig
    $env:CDK_OUTDIR = $oldCdkOut
    $env:VITE_ANDROID_UPDATE_URL = $oldUpdateUrl
    foreach ($file in @($keyStore, $cert)) {
        if (Test-Path -LiteralPath $file -PathType Leaf) { Remove-Item -LiteralPath $file }
    }
    Pop-Location
}
