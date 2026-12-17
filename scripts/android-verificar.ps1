#Requires -Version 7.2
# Inspección local. No descarga herramientas, abre almacenes de claves ni ejecuta Gradle.
[CmdletBinding()]
param(
    [ValidateSet('Entorno', 'BaseCI', 'Debug', 'ReleaseSinFirma', 'Release')]
    [string]$Variante = 'Entorno',
    [string]$Apk,
    [ValidatePattern('^[a-fA-F0-9]{64}$')][string]$CertificadoSHA256,
    [ValidateRange(0, 2100000000)][int]$CodigoAnterior = 0,
    [switch]$CompararWeb,
    [switch]$ReferenciaAnterior
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
if (!$IsWindows -and !$IsLinux) { throw 'Usa PowerShell 7.2 o superior en Windows o Linux.' }
$root = Split-Path -Parent $PSScriptRoot
$local = if ($IsWindows) { Join-Path $env:LOCALAPPDATA 'HomeGym' }
$exe = if ($IsWindows) { '.exe' } else { '' }
$jdk = $env:JAVA_HOME
if ($local) {
    $preferredJdk = Join-Path $local 'jdk-21'
    if (!$jdk -or (Test-Path -LiteralPath (Join-Path $preferredJdk 'bin/jshell.exe') -PathType Leaf)) {
        $jdk = $preferredJdk
    }
}
$sdk = if ($env:ANDROID_HOME) { $env:ANDROID_HOME } else { $env:ANDROID_SDK_ROOT }
if (!$sdk -and $IsWindows) { $sdk = Join-Path $env:LOCALAPPDATA 'Android/Sdk' }
$tools = if ($sdk) { Join-Path $sdk 'build-tools/35.0.0' }
$jshell = if ($jdk) { Join-Path $jdk "bin/jshell$exe" }
$jdk21 = $jdk -and (Test-Path -LiteralPath (Join-Path $jdk 'release') -PathType Leaf) -and
    (Select-String -LiteralPath (Join-Path $jdk 'release') -Pattern '^JAVA_VERSION="21[."]' -Quiet)

function Get-HomeGymSetting([string]$Text, [string]$Pattern, [string]$Name) {
    $found = [regex]::Matches($Text, $Pattern, 'Multiline')
    if ($found.Count -ne 1) { throw "Se esperaba un único valor para $Name." }
    $found[0].Groups[1].Value
}

function Get-HomeGymJar([string]$Group, [string]$Name, [string]$Version, [string]$Expected) {
    $gradle = if ($env:GRADLE_USER_HOME) { $env:GRADLE_USER_HOME } else { Join-Path $HOME '.gradle' }
    $base = Join-Path $gradle "caches/modules-2/files-2.1/$Group/$Name/$Version"
    $file = "$Name-$Version.jar"
    $jar = Get-ChildItem -LiteralPath $base -Filter $file -Recurse -File -ErrorAction SilentlyContinue |
        Select-Object -First 1 -ExpandProperty FullName
    if (!$jar -and $local) { $jar = Join-Path $local "apk-tools/$file" }
    if (!$jar -or !(Test-Path -LiteralPath $jar -PathType Leaf)) { return }
    if ((Get-FileHash -LiteralPath $jar -Algorithm SHA256).Hash -ne $Expected) {
        throw "SHA-256 incorrecto en $file."
    }
    $jar
}

$gradleApp = Get-Content -LiteralPath "$root/android/app/build.gradle" -Raw
$config = Get-Content -LiteralPath "$root/capacitor.config.ts" -Raw
$package = Get-Content -LiteralPath "$root/package.json" -Raw | ConvertFrom-Json
$lock = Get-Content -LiteralPath "$root/package-lock.json" -Raw | ConvertFrom-Json -AsHashtable
$version = Get-HomeGymSetting $gradleApp '^\s*versionName\s+"([^"]+)"\s*$' 'versionName'
$code = [int](Get-HomeGymSetting $gradleApp '^\s*versionCode\s+([0-9]+)\s*$' 'versionCode')
$id = Get-HomeGymSetting $gradleApp '^\s*applicationId\s+"([^"]+)"\s*$' 'applicationId'
if ($version -notmatch '^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$' -or
    $package.version -ne $version -or $lock.version -ne $version -or $lock.packages[''].version -ne $version) {
    throw 'Revisa versionName, package.json y las dos versiones raíz de package-lock.json.'
}
if ($code -le $CodigoAnterior -or $code -gt 2100000000) { throw "versionCode $code inválido o sin incremento." }
if ($id -cne 'com.rseguranot.homegym' -or $config -cnotmatch "appId:\s*'com\.rseguranot\.homegym'" -or
    $gradleApp -cnotmatch 'debug\s*\{[^}]*applicationIdSuffix\s+"\.debug"') {
    throw 'No coinciden los identificadores de Capacitor, release y debug.'
}

if ($ReferenciaAnterior -and ($Variante -notin 'Debug','Release' -or !$Apk -or $CompararWeb -or $CodigoAnterior)) {
    throw 'Una referencia anterior requiere -Apk y Debug o Release, sin -CompararWeb ni -CodigoAnterior.'
}
$apksig = Get-HomeGymJar 'com.android.tools.build' 'apksig' '8.13.0' 'C070ED1394629D74641AA0906F60B2FFA1EE77E6366A1F93437F59717B1AEB89'
if ($Variante -eq 'Entorno') {
    if ($Apk -or $CertificadoSHA256 -or $CompararWeb) { throw 'Selecciona la variante de la APK que quieres verificar.' }
    $nodeTools = if ($IsWindows) { 'node.exe', 'npm.cmd' } else { 'node', 'npm' }
    $sdkmanager = if ($IsWindows) { 'sdkmanager.bat' } else { 'sdkmanager' }
    $projectTools = if ($IsWindows) {
        'node_modules/.bin/cap.cmd', 'android/gradlew.bat', 'private/ci/app-debug.apk', 'private/ci/SHA256SUMS'
    } else {
        'node_modules/.bin/cap', 'android/gradlew'
    }
    $missing = @(
        if (!$jdk21) { 'JDK/21' }
        foreach ($name in $nodeTools) {
            if (!(Get-Command -Name $name -CommandType Application -ErrorAction SilentlyContinue)) { $name }
        }
        foreach ($file in @("bin/java$exe", "bin/javac$exe", "bin/jshell$exe")) {
            if (!$jdk -or !(Test-Path -LiteralPath (Join-Path $jdk $file) -PathType Leaf)) { "JDK/$file" }
        }
        foreach ($file in @("cmdline-tools/latest/bin/$sdkmanager", 'platforms/android-36/android.jar', "build-tools/35.0.0/aapt2$exe",
                "build-tools/35.0.0/zipalign$exe", 'build-tools/35.0.0/lib/apksigner.jar', "platform-tools/adb$exe")) {
            if (!$sdk -or !(Test-Path -LiteralPath (Join-Path $sdk $file) -PathType Leaf)) { "SDK/$file" }
        }
        foreach ($file in $projectTools + @('android/gradle/wrapper/gradle-wrapper.jar', 'dist/index.html', 'dist/sw.js')) {
            if (!(Test-Path -LiteralPath (Join-Path $root $file) -PathType Leaf)) { $file }
        }
        if (!$apksig) { 'apksig-8.13.0.jar' }
        if (!(Get-HomeGymJar 'com.android' 'zipflinger' '8.13.0' '07060069C35E469D7C343ABC15F1D6362BC1356B81BF462539DB88A53ED653F1')) {
            'zipflinger-8.13.0.jar'
        }
        if (!(Get-HomeGymJar 'com.android.tools' 'annotations' '31.13.0' '3B4BB9620C17D19E5BD91AC1988080553573B4C3B739FDD92416F42F2DAF3E78')) {
            'annotations-31.13.0.jar'
        }
    )
    [pscustomobject]@{
        Version = $version
        VersionCode = $code
        Jdk = $jdk
        Sdk = $sdk
        BuildTools = $tools
        ClaveDebugPresente = [bool]$local -and (Test-Path -LiteralPath "$local/apk-debug/homegym-debug.p12" -PathType Leaf) -and
            (Test-Path -LiteralPath "$local/apk-debug/clave.dpapi" -PathType Leaf)
        IndiceWebCoincide = (Test-Path -LiteralPath "$root/dist/index.html" -PathType Leaf) -and
            (Test-Path -LiteralPath "$root/android/app/src/main/assets/public/index.html" -PathType Leaf) -and
            ((Get-FileHash -LiteralPath "$root/dist/index.html").Hash -eq
                (Get-FileHash -LiteralPath "$root/android/app/src/main/assets/public/index.html").Hash)
        Faltantes = $missing
    }
    return
}

if (!$jdk21) { throw 'Falta JDK 21. Revisa JAVA_HOME.' }
if (!(Test-Path -LiteralPath $jshell -PathType Leaf)) { throw 'Falta JShell en JDK 21. Revisa JAVA_HOME.' }
if (!$apksig) { throw 'Falta apksig 8.13.0 en la caché local. Consulta docs/android-operacion.md.' }
if ($Variante -eq 'Release' -and !$CertificadoSHA256) { throw 'Indica la huella SHA-256 del certificado esperado.' }
if ($Variante -eq 'ReleaseSinFirma' -and $CertificadoSHA256) { throw 'Un APK sin firma no tiene certificado.' }
if (!$Apk) {
    $Apk = switch ($Variante) {
        'Debug' { "$root/private/HomeGym-debug.apk" }
        'BaseCI' { "$root/private/ci/app-debug.apk" }
        'ReleaseSinFirma' { "$root/android/app/build/outputs/apk/release/app-release-unsigned.apk" }
        'Release' { "$root/private/HomeGym-$version-release.apk" }
    }
}
$path = (Get-Item -LiteralPath $Apk).FullName
if (![IO.File]::Exists($path) -or [IO.Path]::GetExtension($path) -ne '.apk') { throw 'Se esperaba un archivo APK.' }
$hash = (Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash
if ($Variante -eq 'BaseCI') {
    $sums = Get-Content -LiteralPath (Join-Path (Split-Path -Parent $path) 'SHA256SUMS') -Raw
    if ($sums.Trim() -notmatch '^([0-9a-f]{64})\s+\*?app-debug\.apk$' -or $Matches[1] -ne $hash) {
        throw 'La base de CI no coincide con SHA256SUMS.'
    }
}

# JShell ejecuta el verificador oficial en la misma JVM, sin servidor ni archivos de código temporales.
# La ruta entra en Base64 para conservar espacios y caracteres especiales en Java.
$source = @'
import com.android.apksig.ApkVerifier;
import com.android.apksig.apk.*;
import com.android.apksig.internal.apk.AndroidBinXmlParser;
import com.android.apksig.util.DataSources;
import java.nio.channels.FileChannel;
import java.security.MessageDigest;
{
    var apk = new File(new String(Base64.getDecoder().decode("APK_BASE64"), java.nio.charset.StandardCharsets.UTF_8));
    try (var channel = FileChannel.open(apk.toPath())) {
        var data = DataSources.asDataSource(channel);
        var xml = ApkUtils.getAndroidManifest(data);
        var parser = new AndroidBinXmlParser(xml.duplicate());
        if (parser.next() != AndroidBinXmlParser.EVENT_START_ELEMENT || !"manifest".equals(parser.getName()))
            throw new IOException("manifest");
        String version = "";
        for (int i = 0; i < parser.getAttributeCount(); i++)
            if (parser.getAttributeName(i).equals("versionName")) version = parser.getAttributeStringValue(i);
        String info = ApkUtils.getPackageNameFromBinaryAndroidManifest(xml.duplicate())
            + "|" + version + "|" + ApkUtils.getLongVersionCodeFromBinaryAndroidManifest(xml.duplicate())
            + "|" + ApkUtils.getDebuggableFromBinaryAndroidManifest(xml.duplicate())
            + "|" + ApkUtils.getMinSdkVersionFromBinaryAndroidManifest(xml.duplicate())
            + "|" + ApkUtils.getTargetSdkVersionFromBinaryAndroidManifest(xml.duplicate());
        if (UNSIGNED_INPUT) {
            try {
                ApkUtils.findApkSigningBlock(data);
                throw new IOException("signed");
            } catch (ApkSigningBlockNotFoundException expected) {}
            System.out.println("HG|" + info + "|unsigned");
        } else {
            var result = new ApkVerifier.Builder(apk).build().verify();
            if (!result.isVerified() || !result.isVerifiedUsingV2Scheme() || result.getSignerCertificates().size() != 1)
                throw new IOException("signature");
            var cert = result.getSignerCertificates().getFirst();
            boolean debugKey = cert.getSubjectX500Principal().getName().toLowerCase(Locale.ROOT).contains("cn=android debug");
            var digest = HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(cert.getEncoded()));
            System.out.println("HG|" + info + "|" + digest + "|" + result.isVerifiedUsingV3Scheme() + "|" + debugKey);
        }
    }
}
'@
$unsigned = $Variante -eq 'ReleaseSinFirma'
$source = $source.Replace('APK_BASE64', [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($path)))
$source = $source.Replace('UNSIGNED_INPUT', $unsigned.ToString().ToLowerInvariant())
# En la primera ejecución, Java puede registrar la creación de sus preferencias en stderr.
$lines = @($source | & $jshell "-J--class-path=$apksig" --execution local --class-path $apksig - 2>$null)
if ($LASTEXITCODE -ne 0 -or $lines.Count -ne 1 -or
    $lines[0] -cnotmatch '^HG\|([\w.]+)\|([\d.]+)\|(\d+)\|(true|false)\|(\d+)\|(\d+)\|(unsigned|[a-f0-9]{64}\|(?:true|false)\|(?:true|false))$') {
    throw 'No se pudo validar el manifiesto o la firma del APK con JDK 21 y apksig 8.13.0.'
}
$meta = $lines[0].Split('|')
$debug = $Variante -in 'Debug', 'BaseCI'
$expectedId = if ($debug) { "$id.debug" } else { $id }
if ($meta[1] -cne $expectedId -or $meta[4] -ne $debug.ToString()) { throw "Paquete o indicador debuggable incompatible con $Variante." }
if ($ReferenciaAnterior) {
    if ([version]$meta[2] -ge [version]$version -or [long]$meta[3] -ge $code) {
        throw 'La referencia debe tener una versión y un código inferiores a los de esta rama.'
    }
} elseif ($meta[2] -ne $version -or $meta[3] -ne "$code") {
    throw "APK $($meta[2]) ($($meta[3])) distinto de $version ($code). Obtén la base nativa correspondiente."
}
if ($meta[5] -ne '24' -or $meta[6] -ne '36') { throw 'Se esperaba minSdk 24 y targetSdk 36.' }
if (!$unsigned) {
    if ($meta[7] -eq 'unsigned') { throw 'Falta la firma.' }
    if ($Variante -ne 'BaseCI' -and $meta[8] -ne 'true') { throw 'Falta la firma v3.' }
    if (!$debug -and $meta[9] -eq 'true') { throw 'Certificado de depuración en release.' }
    if ($CertificadoSHA256 -and $CertificadoSHA256 -ne $meta[7]) { throw 'El certificado no coincide con la huella indicada.' }
}

$archive = [IO.Compression.ZipFile]::OpenRead($path)
try {
    if (!$ReferenciaAnterior) {
        $plugins = $archive.GetEntry('assets/capacitor.plugins.json')
        if (!$plugins) { throw 'Falta el registro de complementos nativos en la APK.' }
        $reader = [IO.StreamReader]::new($plugins.Open())
        try { $registered = @($reader.ReadToEnd() | ConvertFrom-Json) }
        finally { $reader.Dispose() }
        if (!($registered | Where-Object {
            $_.pkg -ceq '@capacitor/local-notifications' -and
            $_.classpath -ceq 'com.capacitorjs.plugins.localnotifications.LocalNotificationsPlugin'
        })) { throw 'La APK no registra los avisos locales de HomeGym.' }
    }
    $cap = $archive.GetEntry('assets/capacitor.config.json')
    if (!$cap) { throw 'Falta la configuración de Capacitor en la APK.' }
    $reader = [IO.StreamReader]::new($cap.Open())
    try { $app = $reader.ReadToEnd() | ConvertFrom-Json -AsHashtable }
    finally { $reader.Dispose() }
    if ($app['appId'] -cne $id -or $app['webDir'] -cne 'dist' -or ($app['server'] -and $app['server']['url'])) {
        throw 'La configuración empaquetada de Capacitor no corresponde a HomeGym con web local.'
    }
    if ($unsigned -and ($archive.Entries.FullName -match '^META-INF/[^/]+\.(SF|RSA|DSA|EC)$')) {
        throw 'Se detectó una firma JAR en el APK de entrada.'
    }
    $web = [Collections.Generic.Dictionary[string,object]]::new([StringComparer]::Ordinal)
    foreach ($entry in $archive.Entries) {
        if (!$entry.FullName.StartsWith('assets/public/', [StringComparison]::Ordinal) -or !$entry.Name) { continue }
        $name = $entry.FullName.Substring('assets/public/'.Length)
        if ($name -match '(^|/)(\.|simulador/|node_modules/)|\\|\.map$' -or !$web.TryAdd($name, $entry)) {
            throw "Contenido web inesperado o duplicado en el APK: $name"
        }
        if (!$debug -and $name -match '\.js$') {
            $reader = [IO.StreamReader]::new($entry.Open())
            try {
                if ($reader.ReadToEnd().Contains('updates/android-debug.json')) {
                    throw 'La web de release incluye el canal de actualizaciones debug.'
                }
            } finally { $reader.Dispose() }
        }
    }
    foreach ($name in @('index.html','sw.js','manifest.webmanifest','hg.svg')) {
        if (!$web.ContainsKey($name) -or !$web[$name].Length) { throw "Falta assets/public/$name." }
    }
    $count = $web.Count
    if ($CompararWeb) {
        $dist = Join-Path $root 'dist'
        foreach ($file in Get-ChildItem -LiteralPath $dist -File -Recurse -Force) {
            $name = [IO.Path]::GetRelativePath($dist, $file.FullName).Replace('\','/')
            if (!$web.ContainsKey($name)) { throw "Falta dist/$name en el APK." }
            $stream = $web[$name].Open()
            try { $actual = (Get-FileHash -InputStream $stream -Algorithm SHA256).Hash }
            finally { $stream.Dispose() }
            if ($actual -ne (Get-FileHash -LiteralPath $file.FullName -Algorithm SHA256).Hash) {
                throw "El APK y dist/$name son distintos."
            }
            [void]$web.Remove($name)
        }
        foreach ($entry in $web.Values) {
            if ($entry.Name -cnotin 'cordova.js','cordova_plugins.js' -or $entry.Length -or
                $entry.FullName -cne "assets/public/$($entry.Name)") { throw "Archivo adicional en el APK: $($entry.FullName)" }
        }
    }
} finally { $archive.Dispose() }
if ((Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash -ne $hash) { throw 'El APK cambió durante la revisión.' }
[pscustomobject]@{
    Archivo = $path
    Paquete = $meta[1]
    Version = $meta[2]
    VersionCode = [int]$meta[3]
    ReferenciaAnterior = $ReferenciaAnterior.IsPresent
    FirmaV2 = !$unsigned
    FirmaV3 = !$unsigned -and $meta[8] -eq 'true'
    CertificadoSHA256 = if (!$unsigned) { $meta[7].ToUpperInvariant() }
    ApkSHA256 = $hash
    ArchivosWeb = $count
    ComparadoConDist = $CompararWeb.IsPresent
}
