#Requires -Version 7.2
# Recorrido del APK demo Release en un emulador desechable y con datos ficticios.
[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$Anterior,
    [Parameter(Mandatory)][string]$Actual,
    [Parameter(Mandatory)][ValidatePattern('\Aemulator-[0-9]+\z')][string]$Serial,
    [string]$Adb,
    [string]$Aapt,
    [switch]$ProbarSelector,
    [switch]$ProbarInstalador
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
if ($ProbarInstalador -and !$ProbarSelector) { throw 'El instalador requiere el ensayo del selector.' }
$packageId = 'com.rseguranot.homegym'
$sdk = $env:ANDROID_HOME ?? $env:ANDROID_SDK_ROOT
$extension = if ($IsWindows) { '.exe' } else { '' }
if (!$Adb) {
    if (!$sdk) { throw 'Indica -Adb o configura ANDROID_HOME.' }
    $Adb = Join-Path $sdk "platform-tools/adb$extension"
}
if (!$Aapt) {
    if (!$sdk) { throw 'Indica -Aapt o configura ANDROID_HOME.' }
    $Aapt = Join-Path $sdk "build-tools/35.0.0/aapt$extension"
}
$Adb = (Get-Item -LiteralPath $Adb).FullName
$Aapt = (Get-Item -LiteralPath $Aapt).FullName
$oldFile = (Get-Item -LiteralPath $Anterior).FullName
$newFile = (Get-Item -LiteralPath $Actual).FullName
$dumpPath = '/data/local/tmp/homegym-ui-' + [guid]::NewGuid().ToString('N') + '.xml'

function Invoke-EmulatorTool([string]$Program, [string[]]$Arguments, [int]$TimeoutSeconds = 35) {
    $start = [Diagnostics.ProcessStartInfo]::new($Program)
    $start.UseShellExecute = $false
    $start.RedirectStandardOutput = $true
    $start.RedirectStandardError = $true
    $start.StandardOutputEncoding = [Text.Encoding]::UTF8
    $start.StandardErrorEncoding = [Text.Encoding]::UTF8
    foreach ($argument in $Arguments) { $start.ArgumentList.Add($argument) }
    $process = [Diagnostics.Process]::Start($start)
    try {
        $stdout = $process.StandardOutput.ReadToEndAsync()
        $stderr = $process.StandardError.ReadToEndAsync()
        if (!$process.WaitForExit($TimeoutSeconds * 1000)) {
            $process.Kill()
            throw "La herramienta $([IO.Path]::GetFileName($Program)) excedió el plazo."
        }
        [pscustomobject]@{ Code = $process.ExitCode; Text = $stdout.GetAwaiter().GetResult(); Error = $stderr.GetAwaiter().GetResult() }
    } finally { $process.Dispose() }
}

function Invoke-EmulatorAdb([string[]]$Arguments, [int]$TimeoutSeconds = 35) {
    $result = Invoke-EmulatorTool $Adb (@('-s', $Serial) + $Arguments) $TimeoutSeconds
    if ($result.Code -ne 0) { throw "ADB falló al ejecutar $($Arguments[0]) ($($result.Code)). $($result.Error.Trim())" }
    $result.Text.Trim()
}

function Get-FixtureApk([string]$Path) {
    $result = Invoke-EmulatorTool $Aapt @('dump', 'badging', $Path)
    $match = [regex]::Match($result.Text, "(?m)^package: name='([^']+)' versionCode='([0-9]+)' versionName='([^']+)'")
    if ($result.Code -ne 0 -or !$match.Success -or $match.Groups[1].Value -cne $packageId -or
        $result.Text -match '(?m)^application-debuggable') {
        throw 'El ensayo requiere dos APK Release de com.rseguranot.homegym.'
    }
    [pscustomobject]@{ Code = [long]$match.Groups[2].Value; Version = $match.Groups[3].Value }
}

function Assert-InstalledFixture($ApkInfo) {
    $dump = Invoke-EmulatorAdb @('shell', 'dumpsys', 'package', $packageId)
    $code = [regex]::Match($dump, '(?m)^\s*versionCode=(\d+)\b')
    $version = [regex]::Match($dump, '(?m)^\s*versionName=([^\r\n]+)')
    if (!$code.Success -or [long]$code.Groups[1].Value -ne $ApkInfo.Code -or
        !$version.Success -or $version.Groups[1].Value.Trim() -cne $ApkInfo.Version) {
        throw "Android no informa la versión instalada $($ApkInfo.Version) ($($ApkInfo.Code))."
    }
}

function Get-EmulatorScreen {
    $result = Invoke-EmulatorAdb @('shell', 'uiautomator', 'dump', $dumpPath) 15
    if ($result -match '(?m)^\s*ERROR:') { throw 'UI Automator no produjo una captura nueva.' }
    $raw = Invoke-EmulatorAdb @('exec-out', 'cat', $dumpPath) 10
    if (!$raw.StartsWith('<?xml') -and !$raw.StartsWith('<hierarchy')) { throw 'La captura de accesibilidad está vacía.' }
    [xml]$raw
}

function Get-UiLabel($Node) {
    $text = $Node.GetAttribute('text')
    if ($text) { return ($text -replace '\s+', ' ').Trim() }
    ($Node.GetAttribute('content-desc') -replace '\s+', ' ').Trim()
}

function Get-UiCheckbox($Node) {
    if ($Node.GetAttribute('checkable') -eq 'true') { return $Node }

    # WebView puede exponer el rótulo al lado de un checkbox sin texto.
    # Solo asociarlo dentro de un contenedor local con una única casilla.
    $parent = $Node.ParentNode
    if ($parent -is [System.Xml.XmlElement]) {
        $options = @($parent.SelectNodes('.//node[@checkable="true"]'))
        if ($options.Count -eq 1) { return $options[0] }
    }
}

function Find-UiNode([string]$Pattern, [string]$ResourcePattern = '', [switch]$Scroll, [switch]$ScrollBack,
        [int]$Attempts = 7, [switch]$Checkbox) {
    $visible = @()
    for ($i = 0; $i -lt $Attempts; $i++) {
        try { $tree = Get-EmulatorScreen } catch {
            if ($i -eq $Attempts - 1) { throw }
            continue
        }
        $visible = @()
        foreach ($node in $tree.SelectNodes('//node')) {
            $label = Get-UiLabel $node
            $description = ($node.GetAttribute('content-desc') -replace '\s+', ' ').Trim()
            if ($label -and $node.GetAttribute('package') -ceq $packageId) { $visible += $label }
            if (($Pattern -and ($label -match $Pattern -or $description -match $Pattern)) -or
                ($ResourcePattern -and $node.GetAttribute('resource-id') -match $ResourcePattern)) {
                if ($Checkbox) {
                    if ($node.GetAttribute('package') -cne $packageId) { continue }
                    $control = Get-UiCheckbox $node
                    if ($null -eq $control -or $control.GetAttribute('enabled') -ne 'true') { continue }
                    return $control
                }
                return $node
            }
        }
        if (($Scroll -or $ScrollBack) -and $i -ge 1) {
            $surface = $tree.SelectSingleNode('/hierarchy/node')
            $bounds = [regex]::Match($surface.GetAttribute('bounds'), '^\[(\d+),(\d+)\]\[(\d+),(\d+)\]$')
            if ($bounds.Success) {
                $left, $top, $right, $bottom = 1..4 | ForEach-Object { [int]$bounds.Groups[$_].Value }
                $x = [int](($left + $right) / 2)
                $height = $bottom - $top
                $from = $top + [int]($height * 0.77)
                $to = $top + [int]($height * 0.38)
                if ($ScrollBack) { $from, $to = $to, $from }
                $null = Invoke-EmulatorAdb @('shell', 'input', 'swipe', "$x", "$from", "$x", "$to", '350')
            }
        }
    }
    $observed = ($visible | Where-Object { $_.Length -le 100 } | Select-Object -Unique -First 20) -join ' | '
    throw "No se encontró el control esperado en Android ($Pattern $ResourcePattern). Controles del ensayo: $observed"
}

function Send-UiTap($Node) {
    $bounds = [regex]::Match($Node.GetAttribute('bounds'), '^\[(\d+),(\d+)\]\[(\d+),(\d+)\]$')
    if (!$bounds.Success) { throw 'El control no tiene coordenadas visibles.' }
    $left, $top, $right, $bottom = 1..4 | ForEach-Object { [int]$bounds.Groups[$_].Value }
    if ($left -ge $right -or $top -ge $bottom) { throw 'El control no ocupa un área visible.' }
    $null = Invoke-EmulatorAdb @('shell', 'input', 'tap', ([string][int](($left + $right) / 2)), ([string][int](($top + $bottom) / 2)))
}

function Select-UiLabel([string]$Label) {
    Send-UiTap (Find-UiNode ('^' + [regex]::Escape($Label) + '$') -Scroll)
}

$weekdays = @('Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Domingo')
$fixtureDays = @('Lunes', 'Miércoles', 'Viernes')

function Get-DayCheckbox([string]$Day, [switch]$ScrollBack) {
    $pattern = '^' + [regex]::Escape($Day) + '$'
    try { Find-UiNode $pattern -Checkbox -Scroll:(!$ScrollBack) -ScrollBack:$ScrollBack -Attempts 5 }
    catch { Find-UiNode $pattern -Checkbox -Scroll:$ScrollBack -ScrollBack:(!$ScrollBack) }
}

function Set-FixtureTrainingDays {
    $null = Find-UiNode '^¿Qué días quieres entrenar\?$'
    $initial = @()
    foreach ($day in $weekdays) {
        $control = Get-DayCheckbox $day
        $checked = $control.GetAttribute('checked') -eq 'true'
        if ($checked) { $initial += $day }
        $wanted = $day -cin $fixtureDays
        for ($attempt = 0; $attempt -lt 3 -and $checked -ne $wanted; $attempt++) {
            Send-UiTap $control
            $control = Get-DayCheckbox $day
            $checked = $control.GetAttribute('checked') -eq 'true'
        }
        if ($checked -ne $wanted) { throw "Android no cambió el estado de $day al tocar su casilla." }
    }
    $selected = @()
    for ($index = $weekdays.Count - 1; $index -ge 0; $index--) {
        $day = $weekdays[$index]
        if ((Get-DayCheckbox $day -ScrollBack).GetAttribute('checked') -eq 'true') { $selected = @($day) + $selected }
    }
    Write-Host "Casillas marcadas antes de tocarlas: $($initial -join ', '). Selección confirmada: $($selected -join ', ')."
    if (($selected -join '|') -cne ($fixtureDays -join '|')) {
        throw 'Las casillas confirmadas no coinciden con los tres días del ensayo.'
    }
}

function Select-QuestionAnswer([string]$Label) {
    Select-UiLabel $Label
    Select-UiLabel 'Continuar'
}

function Skip-Question([string]$Heading, [string]$Action = 'Responder después') {
    $null = Find-UiNode ('^' + [regex]::Escape($Heading) + '$')
    Select-UiLabel $Action
}

function Start-FixtureApp {
    $result = Invoke-EmulatorAdb @('shell', 'am', 'start', '-W', '-n', "$packageId/.MainActivity")
    if ($result -notmatch '(?m)^Status:\s*ok\s*$') { throw 'Android no pudo abrir HomeGym.' }
}

function Assert-FixtureProfileVersion([string]$Version) {
    Select-UiLabel 'Mi perfil'
    $escaped = [regex]::Escape($Version)
    $null = Find-UiNode "^HomeGym $escaped · Simulación local$" -Scroll
    # El encabezado puede quedar fuera de la vista cuando el texto está al pie.
    Send-UiTap (Find-UiNode '^Cerrar$' -ScrollBack)
}

function Get-SavedWeek {
    # WebView puede exponer el saludo con salto de línea como uno o dos nodos.
    $null = Find-UiNode '^(?:Hola,\s*)?Ana$'
    Select-UiLabel 'Progreso'
    $week = Get-UiLabel (Find-UiNode '^Semana del\s+.+$' -Scroll)
    $countPattern = '\b(?<count>\d+) sesi(?:ón prevista|ones previstas)\b'
    try { $sessions = Find-UiNode $countPattern -Scroll -Attempts 4 }
    catch { $sessions = Find-UiNode $countPattern -ScrollBack }
    $sessionText = @((Get-UiLabel $sessions), $sessions.GetAttribute('content-desc')) |
        ForEach-Object { $_ -replace '\s+', ' ' } | Where-Object { $_ -match $countPattern } | Select-Object -First 1
    $count = [int][regex]::Match($sessionText, $countPattern, 'IgnoreCase').Groups['count'].Value
    if ($count -ne $fixtureDays.Count) { throw "$week informa $count sesiones. El ensayo confirmó $($fixtureDays.Count) días." }
    $meals = Get-UiLabel (Find-UiNode '^0 de 35 comidas registradas$' -Scroll)
    [pscustomobject]@{ Week = $week; Sessions = $count; Meals = $meals }
}

$old = Get-FixtureApk $oldFile
$new = Get-FixtureApk $newFile
if ($new.Code -le $old.Code -or [version]$new.Version -le [version]$old.Version) {
    throw 'La APK actual debe aumentar la versión y el código de la anterior.'
}
if ((Invoke-EmulatorAdb @('shell', 'getprop', 'ro.kernel.qemu')) -ne '1' -or
    (Invoke-EmulatorAdb @('shell', 'getprop', 'sys.boot_completed')) -ne '1') {
    throw 'Selecciona un emulador ya iniciado.'
}
if ((Invoke-EmulatorAdb @('shell', 'pm', 'list', 'packages', $packageId)).Split([char]10).Trim() -ccontains "package:$packageId") {
    throw 'El emulador debe estar limpio. Usa un AVD desechable sin una instalación anterior al ensayo.'
}

try {
    Write-Host "Instalando la Release anterior $($old.Version)."
    if ((Invoke-EmulatorAdb @('install', $oldFile) 90) -notmatch '(?m)^Success\s*$') { throw 'Falló la instalación inicial.' }
    Assert-InstalledFixture $old
    Write-Host "Fecha local del emulador: $(Invoke-EmulatorAdb @('shell', 'date', '+%Y-%m-%d'))."
    Start-FixtureApp
    Select-UiLabel 'Entrar como Ana'
    Assert-FixtureProfileVersion $old.Version
    Send-UiTap (Find-UiNode '^Edad ficticia en años$')
    $null = Invoke-EmulatorAdb @('shell', 'input', 'text', '28')
    $ime = Invoke-EmulatorAdb @('shell', 'dumpsys', 'input_method')
    if ($ime -match '\bmInputShown=true\b') {
        $null = Invoke-EmulatorAdb @('shell', 'input', 'keyevent', 'KEYCODE_BACK')
    }
    Select-UiLabel 'Continuar'
    Select-QuestionAnswer 'Femenino'
    Select-QuestionAnswer 'Ganar fuerza'
    Skip-Question '¿Qué zonas quieres trabajar?'
    Skip-Question '¿Qué capacidades quieres mejorar?'
    Skip-Question '¿Cuál será tu próxima meta?'
    Select-QuestionAnswer 'Principiante'
    Skip-Question '¿Cuánto pesas?'
    Skip-Question '¿Cuál es tu estatura?'
    Set-FixtureTrainingDays
    Select-UiLabel 'Continuar'
    Send-UiTap (Find-UiNode '^Hora de entrenamiento$')
    # El selector de hora del WebView arranca con valores válidos en el emulador.
    # Confirmarlo evita depender del idioma del reloj o de su formato de 12/24 horas.
    Send-UiTap (Find-UiNode '^(OK|Aceptar|Listo)$' '(?:^|:)id/button1$')
    Select-UiLabel 'Continuar'
    Select-QuestionAnswer '20 min'
    Select-QuestionAnswer 'Casa'
    Select-QuestionAnswer 'Sin equipo'
    Skip-Question '¿Qué tienes en casa?'
    Select-QuestionAnswer 'Sin saltos'
    Select-QuestionAnswer 'Vegetariana'
    Select-QuestionAnswer 'Ninguna'
    Skip-Question '¿Qué alimentos prefieres evitar?'
    Select-QuestionAnswer 'Dame ánimo'
    Skip-Question '¿Cómo más puedo motivarte?' 'Ver mi plan'
    $null = Find-UiNode '\bpreparé 3 sesiones de 20 minutos\b' -Scroll
    Select-UiLabel 'Aceptar mi plan'

    if ($ProbarSelector) {
        & node "$PSScriptRoot/probar-selector-android.mjs" --serial $Serial --anterior $oldFile --actual $newFile --adb $Adb --aapt $Aapt
        if ($LASTEXITCODE -ne 0) { throw 'Falló el ensayo del selector de APK.' }
    }
    $week = Get-SavedWeek
    Write-Host "Actualizando a $($new.Version) sobre el mismo perfil."
    if ($ProbarInstalador) {
        Select-UiLabel 'Inicio'
        & node "$PSScriptRoot/probar-instalador-android.mjs" --serial $Serial --anterior $oldFile --actual $newFile --adb $Adb --aapt $Aapt
        if ($LASTEXITCODE -ne 0) { throw 'Falló el ensayo del instalador del sistema.' }
    } else {
        $null = Invoke-EmulatorAdb @('shell', 'am', 'force-stop', $packageId)
        if ((Invoke-EmulatorAdb @('install', '-r', $newFile) 90) -notmatch '(?m)^Success\s*$') { throw 'Falló la actualización de la APK.' }
    }
    Assert-InstalledFixture $new
    Start-FixtureApp
    Assert-FixtureProfileVersion $new.Version
    $restored = Get-SavedWeek
    if ($restored.Week -cne $week.Week -or $restored.Sessions -ne $week.Sessions -or $restored.Meals -cne $week.Meals) {
        throw 'La semana, las sesiones o los registros del plan aceptado cambiaron al actualizar.'
    }
    Write-Output "Release $($old.Version) → $($new.Version). Mi perfil muestra ambas versiones en su momento y se conservaron Ana, su semana y sus conteos de Progreso."
} finally {
    try { $null = Invoke-EmulatorAdb @('shell', 'rm', '-f', $dumpPath) 10 } catch {
        Write-Warning 'No se pudo retirar la captura temporal de accesibilidad del emulador.'
    }
}
