#Requires -Version 7.2
# Solo pruebas privadas de HomeGym en Windows. No envía ni publica el APK.
[CmdletBinding()]
param([switch]$Verificar)

$ErrorActionPreference = 'Stop'
if (!$IsWindows) { throw 'La clave de prueba usa la protección de datos del usuario de Windows.' }
$root = Split-Path -Parent $PSScriptRoot
$homeGym = Join-Path $env:LOCALAPPDATA 'HomeGym'
$java = Join-Path $homeGym 'jdk-21\bin\java.exe'
$keys = Join-Path $homeGym 'apk-debug'
$passwordFile = Join-Path $keys 'clave.dpapi'
$keystore = Join-Path $keys 'homegym-debug.p12'
$cache = Join-Path ($env:GRADLE_USER_HOME ?? (Join-Path $HOME '.gradle')) 'caches\modules-2\files-2.1'

function Resolve-HomeGymJar([string]$Group, [string]$Name, [string]$Version, [string]$Hash) {
    $file = "$Name-$Version.jar"
    $base = Join-Path $cache $Group $Name $Version
    $jar = Get-ChildItem -LiteralPath $base -File -Filter $file -Recurse -ErrorAction SilentlyContinue |
        Select-Object -First 1 -ExpandProperty FullName
    if (!$jar) {
        $folder = Join-Path $homeGym 'apk-tools'
        $jar = Join-Path $folder $file
        if (!(Test-Path -LiteralPath $jar)) {
            New-Item -Path $folder -ItemType Directory -Force | Out-Null
            $groupPath = $Group.Replace('.', '/')
            Invoke-WebRequest -Uri "https://dl.google.com/dl/android/maven2/$groupPath/$Name/$Version/$file" -OutFile $jar
        }
    }
    if ((Get-FileHash -LiteralPath $jar -Algorithm SHA256).Hash -ne $Hash) {
        throw "SHA-256 inesperado en $file. No se ejecutará."
    }
    return $jar
}

Push-Location -LiteralPath $root
try {
    foreach ($file in @($java, 'private/ci/app-debug.apk', 'private/ci/SHA256SUMS', 'dist/index.html')) {
        if (!(Test-Path -LiteralPath $file -PathType Leaf)) { throw "Falta $file" }
    }
    $checksum = (Get-Content -LiteralPath 'private/ci/SHA256SUMS' -Raw).Trim()
    if ($checksum -notmatch '^([0-9a-f]{64})\s+\*?app-debug\.apk$') { throw 'SHA256SUMS de CI inválido.' }
    $expected = $Matches[1]
    if ((Get-FileHash -LiteralPath 'private/ci/app-debug.apk' -Algorithm SHA256).Hash -ne $expected) {
        throw 'El APK de CI no coincide con SHA256SUMS.'
    }
    $classpath = @(
        Resolve-HomeGymJar 'com.android.tools.build' 'apksig' '8.13.0' 'C070ED1394629D74641AA0906F60B2FFA1EE77E6366A1F93437F59717B1AEB89'
        Resolve-HomeGymJar 'com.android' 'zipflinger' '8.13.0' '07060069C35E469D7C343ABC15F1D6362BC1356B81BF462539DB88A53ED653F1'
        Resolve-HomeGymJar 'com.android.tools' 'annotations' '31.13.0' '3B4BB9620C17D19E5BD91AC1988080553573B4C3B739FDD92416F42F2DAF3E78'
    ) -join [IO.Path]::PathSeparator

    if (!(Test-Path -LiteralPath $passwordFile)) {
        if ($Verificar -or (Test-Path -LiteralPath $keystore) -or (Test-Path -LiteralPath 'private/HomeGym-debug.apk')) {
            throw 'Falta la contraseña protegida de la clave de pruebas. No se reemplazará la identidad local.'
        }
        $acl = [Security.AccessControl.DirectorySecurity]::new()
        $acl.SetAccessRuleProtection($true, $false)
        $acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new(
            [Security.Principal.WindowsIdentity]::GetCurrent().User, 'FullControl',
            'ContainerInherit, ObjectInherit', 'None', 'Allow'))
        [IO.FileSystemAclExtensions]::Create([IO.DirectoryInfo]::new($keys), $acl)
        $random = [Convert]::ToBase64String([Security.Cryptography.RandomNumberGenerator]::GetBytes(32))
        $secret = ConvertTo-SecureString $random -AsPlainText -Force
        [IO.File]::WriteAllText($passwordFile, (ConvertFrom-SecureString $secret))
    }
    $secure = Get-Content -LiteralPath $passwordFile -Raw | ConvertTo-SecureString
    $mode = if ($Verificar) { 'verificar' } else { 'crear' }
    # La contraseña viaja únicamente por la entrada estándar del proceso local.
    (ConvertFrom-SecureString -SecureString $secure -AsPlainText) |
        & $java '-Dstdout.encoding=UTF-8' '-Dstderr.encoding=UTF-8' -cp $classpath scripts/ApkLocal.java $mode $keystore $expected
    if ($LASTEXITCODE -ne 0) { throw 'Falló la comprobación del APK local de depuración.' }
} finally {
    Pop-Location
}
