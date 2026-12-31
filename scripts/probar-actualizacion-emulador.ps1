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
    [switch]$ProbarInstalador,
    [switch]$ProbarAvisos,
    [switch]$ProbarEntregaAviso,
    [switch]$ProbarEntregaNormal,
    [switch]$ProbarEntrenamientoSinRed
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
. (Join-Path $PSScriptRoot 'android-apk-bytes.ps1')
if ($ProbarInstalador -and !$ProbarSelector) { throw 'El instalador requiere el ensayo del selector.' }
if (($ProbarEntregaAviso -or $ProbarEntregaNormal) -and !$ProbarAvisos) { throw 'La entrega requiere el ensayo de avisos.' }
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
$afterReleaseRestart = $false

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
    [pscustomobject]@{
        Code = [long]$match.Groups[2].Value
        Version = $match.Groups[3].Value
        ApkSHA256 = (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash
    }
}

function Assert-InstalledFixture($ApkInfo) {
    $dump = Invoke-EmulatorAdb @('shell', 'dumpsys', 'package', $packageId)
    $code = [regex]::Match($dump, '(?m)^\s*versionCode=(\d+)\b')
    $version = [regex]::Match($dump, '(?m)^\s*versionName=([^\r\n]+)')
    if (!$code.Success -or [long]$code.Groups[1].Value -ne $ApkInfo.Code -or
        !$version.Success -or $version.Groups[1].Value.Trim() -cne $ApkInfo.Version) {
        throw "Android no informa la versión instalada $($ApkInfo.Version) ($($ApkInfo.Code))."
    }
    Assert-AndroidApkBytes -ReadDevice ${function:Invoke-EmulatorAdb} -Package $packageId -ExpectedHash $ApkInfo.ApkSHA256
    Write-Output "APK instalada $($ApkInfo.Version) ($($ApkInfo.Code)) cotejada con la copia firmada. SHA-256: $($ApkInfo.ApkSHA256)"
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

function Get-NodeDay($Node) {
    $text = $Node.GetAttribute('text') + ' ' + $Node.GetAttribute('content-desc')
    foreach ($day in $weekdays) {
        if ($text -match ('(?<![\p{L}])' + [regex]::Escape($day) + '(?![\p{L}])')) { $day }
    }
}

function Test-ReadableCheckbox($Node) {
    $Node.GetAttribute('checkable') -eq 'true' -and $Node.GetAttribute('checked') -cin 'true', 'false'
}

function Get-UiCheckbox($Node, $Tree, [string]$Day) {
    if (Test-ReadableCheckbox $Node) { return $Node }

    # Dos WebViews pueden exponer el input y su texto en ramas distintas del mismo renglón.
    $scope = $Node.ParentNode
    for ($depth = 0; $depth -lt 2 -and $scope -is [System.Xml.XmlElement]; $depth++) {
        $children = @($scope.SelectNodes('.//node') | Where-Object { $_.GetAttribute('package') -ceq $packageId })
        $names = @($children | ForEach-Object { Get-NodeDay $_ } | Sort-Object -Unique)
        $checkedNodes = @($children | Where-Object { Test-ReadableCheckbox $_ })
        if ($names.Count -eq 1 -and $names[0] -ceq $Day -and $checkedNodes.Count -eq 1) {
            return $checkedNodes[0]
        }
        $scope = $scope.ParentNode
    }

    # Sin ancestro local inequívoco, solo usar una casilla sin rótulo situada
    # a la izquierda en el mismo renglón. Nunca elegir entre varias candidatas.
    $label = Get-UiBounds $Node
    if ($null -eq $label) { return }
    $neighbors = @(
        foreach ($candidate in $Tree.SelectNodes('//node[@checkable="true"]')) {
            if ($candidate.GetAttribute('package') -cne $packageId -or !(Test-ReadableCheckbox $candidate) -or
                (Get-UiLabel $candidate)) { continue }
            $position = Get-UiBounds $candidate
            if ($null -eq $position -or $position.CenterX -gt $label.Left -or
                $position.CenterY -lt $label.Top -or $position.CenterY -ge $label.Bottom -or
                $label.CenterY -lt $position.Top -or $label.CenterY -ge $position.Bottom) { continue }
            $candidate
        }
    )
    if ($neighbors.Count -eq 1) { return $neighbors[0] }
}

function Get-DayUiDiagnostic($Tree) {
    $lines = @(
        foreach ($node in $Tree.SelectNodes('//node')) {
            if ($node.GetAttribute('package') -cne $packageId) { continue }
            $days = @(Get-NodeDay $node)
            $footerLabel = (Get-UiLabel $node)
            if ($footerLabel -notin 'Atrás', 'Continuar') { $footerLabel = '' }
            $class = $node.GetAttribute('class')
            $checkable = $node.GetAttribute('checkable')
            if (!$days.Count -and !$footerLabel -and $class -notmatch '(?i)checkbox' -and $checkable -ne 'true') { continue }
            if ($class -notmatch '^[A-Za-z0-9_.$]+$') { $class = '?' }
            $bounds = $node.GetAttribute('bounds')
            if ($bounds -notmatch '^\[\d+,\d+\]\[\d+,\d+\]$') { $bounds = '?' }
            $checked = $node.GetAttribute('checked')
            if ($checked -cnotin 'true', 'false') { $checked = '?' }
            if ($checkable -cnotin 'true', 'false') { $checkable = '?' }
            "rótulo=$($days -join ',')$footerLabel bounds=$bounds clase=$class checkable=$checkable checked=$checked"
        }
    )
    ($lines | Select-Object -Unique -First 28) -join ' | '
}

function Get-UiBounds($Node) {
    if ($null -eq $Node) { return }
    $match = [regex]::Match($Node.GetAttribute('bounds'), '^\[(\d+),(\d+)\]\[(\d+),(\d+)\]$')
    if (!$match.Success) { return }
    $left, $top, $right, $bottom = 1..4 | ForEach-Object { [int]$match.Groups[$_].Value }
    if ($left -ge $right -or $top -ge $bottom) { return }
    [pscustomobject]@{
        Left = $left; Top = $top; Right = $right; Bottom = $bottom
        CenterX = [int](($left + $right) / 2); CenterY = [int](($top + $bottom) / 2)
    }
}

function Get-QuestionnaireFooterTop($Tree, $Viewport) {
    $tops = @{}
    foreach ($node in $Tree.SelectNodes('//node')) {
        if ($node.GetAttribute('package') -cne $packageId) { continue }
        $label = Get-UiLabel $node
        if ($label -notin 'Atrás', 'Continuar') {
            $label = $node.GetAttribute('content-desc').Trim()
        }
        if ($label -notin 'Atrás', 'Continuar') { continue }
        $bounds = Get-UiBounds $node
        if ($null -ne $bounds) { $tops[$label] = $bounds.Top }
    }
    if ($tops.ContainsKey('Atrás') -and $tops.ContainsKey('Continuar')) {
        # El CSS deja 12 dp por encima de los botones. Sumamos un margen de 2 dp.
        return [Math]::Min($tops['Atrás'], $tops['Continuar']) - $questionnaireTopInset
    }
    if ($null -ne $Viewport) {
        # Reservar espacio para dos filas del pie, sus espacios y el margen.
        # Una sola etiqueta visible puede mover el límite aún más arriba.
        $limit = $Viewport.Bottom - $questionnaireFallbackInset
        foreach ($top in $tops.Values) { $limit = [Math]::Min($limit, $top - $questionnaireTopInset) }
        return $limit
    }
}

function Find-UiNode([string]$Pattern, [string]$ResourcePattern = '', [switch]$Scroll, [switch]$ScrollBack,
        [int]$Attempts = 7, [string]$Day, [switch]$ReadDay) {
    $visible = @()
    $lastCheckboxBounds = ''
    $dayDiagnostics = [Collections.Generic.List[string]]::new()
    for ($i = 0; $i -lt $Attempts; $i++) {
        try { $tree = Get-EmulatorScreen } catch {
            if ($i -eq $Attempts - 1) { throw }
            continue
        }
        $visible = @()
        $viewport = Get-UiBounds ($tree.SelectSingleNode('/hierarchy/node'))
        $footerTop = if ($Day) { Get-QuestionnaireFooterTop $tree $viewport }
        $moveToUncover = $null
        $fallback = $null
        if ($Day) {
            $diagnostic = Get-DayUiDiagnostic $tree
            if ($diagnostic -and !$dayDiagnostics.Contains($diagnostic)) {
                if ($dayDiagnostics.Count -eq 2) { $dayDiagnostics.RemoveAt(0) }
                $dayDiagnostics.Add($diagnostic)
            }
        }
        foreach ($node in $tree.SelectNodes('//node')) {
            $label = Get-UiLabel $node
            $description = ($node.GetAttribute('content-desc') -replace '\s+', ' ').Trim()
            if ($label -and $node.GetAttribute('package') -ceq $packageId) { $visible += $label }
            if ($Day) {
                if ($node.GetAttribute('package') -cne $packageId) { continue }
                $names = @(Get-NodeDay $node)
                if ($names.Count -ne 1 -or $names[0] -cne $Day) { continue }
                $control = Get-UiCheckbox $node $tree $Day
                if ($null -ne $control -and $control.GetAttribute('enabled') -ne 'true') { continue }
                # El fallback debe ser texto visible del día, no un nodo que
                # solo lo menciona en una descripción compuesta.
                if ($null -eq $control -and ($label -ne $Day -or $node.GetAttribute('enabled') -ne 'true')) { continue }
                $target = $control ?? $node
                $bounds = Get-UiBounds $target
                if ($null -eq $bounds -or $null -eq $viewport) { continue }
                # El pie puede ocultar el centro de una casilla que UI Automator aún identifica.
                # Su estado sirve para leer el plan, pero para tocarla hay que despejarla.
                if ($ReadDay -and $null -ne $control -and
                    $bounds.CenterY -ge $viewport.Top -and $bounds.CenterY -lt $viewport.Bottom -and
                    $bounds.CenterX -ge $viewport.Left -and $bounds.CenterX -lt $viewport.Right) {
                    return [pscustomobject]@{ Node = $control; Checked = ($control.GetAttribute('checked') -ceq 'true') }
                }
                $lastCheckboxBounds = " Centro del control: ($($bounds.CenterX), $($bounds.CenterY)); inicio estimado del pie: $footerTop."
                if ($null -eq $footerTop) { continue }
                if ($bounds.CenterY -lt $viewport.Top) { $moveToUncover = 'up'; continue }
                if ($bounds.CenterY -ge $footerTop -or $bounds.CenterY -ge $viewport.Bottom) {
                    $moveToUncover = 'down'
                    continue
                }
                if ($bounds.CenterX -lt $viewport.Left -or $bounds.CenterX -ge $viewport.Right) { continue }
                if ($null -ne $control) {
                    return [pscustomobject]@{ Node = $control; Checked = ($control.GetAttribute('checked') -ceq 'true') }
                }
                if ($null -eq $fallback) { $fallback = [pscustomobject]@{ Node = $node; Checked = $null } }
            } elseif (($Pattern -and ($label -match $Pattern -or $description -match $Pattern)) -or
                ($ResourcePattern -and $node.GetAttribute('resource-id') -match $ResourcePattern)) {
                return $node
            }
        }
        if ($null -ne $fallback -and !$moveToUncover) { return $fallback }
        if (($Scroll -or $ScrollBack) -and $null -ne $viewport -and ($i -ge 1 -or $moveToUncover)) {
            $bottom = $viewport.Bottom
            if ($Day -and $null -ne $footerTop) { $bottom = [Math]::Min($bottom, $footerTop) }
            $height = $bottom - $viewport.Top
            if ($height -le 20) { continue }
            $from = $viewport.Top + [int]($height * 0.77)
            $to = $viewport.Top + [int]($height * 0.38)
            if ($moveToUncover -eq 'up' -or (!$moveToUncover -and $ScrollBack)) { $from, $to = $to, $from }
            $null = Invoke-EmulatorAdb @('shell', 'input', 'swipe', "$($viewport.CenterX)", "$from", "$($viewport.CenterX)", "$to", '350')
        }
    }
    if ($Day) {
        throw "No se encontró un control alcanzable para $Day.$lastCheckboxBounds Capturas de días: $($dayDiagnostics -join ' → ')"
    }
    if ($afterReleaseRestart) { throw "No se encontró el control esperado en Android ($Pattern $ResourcePattern)." }
    $observed = ($visible | Where-Object { $_.Length -le 100 } | Select-Object -Unique -First 20) -join ' | '
    throw "No se encontró el control esperado en Android ($Pattern $ResourcePattern).$lastCheckboxBounds Controles del ensayo: $observed"
}

function Send-UiTap($Node) {
    $bounds = Get-UiBounds $Node
    if ($null -eq $bounds) { throw 'El control no ocupa un área visible.' }
    $null = Invoke-EmulatorAdb @('shell', 'input', 'tap', "$($bounds.CenterX)", "$($bounds.CenterY)")
}

function Select-UiLabel([string]$Label) {
    Send-UiTap (Find-UiNode ('^' + [regex]::Escape($Label) + '$') -Scroll)
}

$weekdays = @('Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Domingo')
$fixtureDays = @('Lunes', 'Miércoles', 'Viernes')

function Get-DayCheckbox([string]$Day, [switch]$ScrollBack, [switch]$ReadDay) {
    try { Find-UiNode -Day $Day -Scroll:(!$ScrollBack) -ScrollBack:$ScrollBack -Attempts 5 -ReadDay:$ReadDay }
    catch {
        $first = $_.Exception.Message
        try { Find-UiNode -Day $Day -Scroll:$ScrollBack -ScrollBack:(!$ScrollBack) -ReadDay:$ReadDay }
        catch { throw "$first Retorno: $($_.Exception.Message)" }
    }
}

function Set-FixtureTrainingDays {
    $null = Find-UiNode '^¿Qué días quieres entrenar\?$'
    $initial = @()
    $withoutState = @()
    foreach ($day in $weekdays) {
        $control = Get-DayCheckbox $day -ReadDay
        $wanted = $day -cin $fixtureDays
        if ($null -eq $control.Checked) {
            $withoutState += $day
            # Perfil nuevo sin días guardados. Tocar el rótulo una sola vez
            # cuando se quiere marcar el día y validar luego la propuesta.
            if ($wanted) { Send-UiTap (Get-DayCheckbox $day).Node }
            continue
        }
        if ($control.Checked) { $initial += $day }
        for ($attempt = 0; $attempt -lt 3 -and $null -ne $control.Checked -and $control.Checked -ne $wanted; $attempt++) {
            $tapTarget = Get-DayCheckbox $day
            if ($null -eq $tapTarget.Checked -or $tapTarget.Checked -eq $wanted) { $control = $tapTarget; break }
            Send-UiTap $tapTarget.Node
            $control = Get-DayCheckbox $day -ReadDay
        }
        if ($null -eq $control.Checked) { $withoutState += $day }
        elseif ($control.Checked -ne $wanted) { throw "Android no cambió el estado de $day al tocar su casilla." }
    }
    $selected = @()
    $unconfirmed = @()
    for ($index = $weekdays.Count - 1; $index -ge 0; $index--) {
        $day = $weekdays[$index]
        $checked = (Get-DayCheckbox $day -ScrollBack -ReadDay).Checked
        if ($null -eq $checked) { $unconfirmed = @($day) + $unconfirmed; continue }
        if ($checked) { $selected = @($day) + $selected }
        if ($checked -ne ($day -cin $fixtureDays)) { throw "La casilla confirmada de $day no coincide con el ensayo." }
    }
    Write-Host "Marcadas antes de tocarlas: $($initial -join ', '). Confirmadas: $($selected -join ', '). Sin estado final: $($unconfirmed -join ', ')."
    if ($withoutState.Count) { Write-Host "WebView omitió el estado de alguna lectura para $($withoutState -join ', '). Se comprueba la propuesta." }
}

function Get-ReachableQuestionnaireControl($Node, $Viewport) {
    if ($null -eq $Viewport -or $Node.GetAttribute('enabled') -cne 'true') { return }
    $bounds = Get-UiBounds $Node
    if ($null -ne $bounds -and $bounds.CenterX -gt $Viewport.Left -and $bounds.CenterX -lt $Viewport.Right -and
        $bounds.CenterY -gt $Viewport.Top -and $bounds.CenterY -lt $Viewport.Bottom) { return $Node }
}

function Get-FixtureClockHour($Tree, $Viewport) {
    # El centro del grupo «Hora de entrenamiento» corresponde a los minutos.
    # WebView puede exponer la etiqueta ARIA, el valor o solo tres selectores.
    $named = @()
    $spinners = @()
    foreach ($node in $Tree.SelectNodes('//node')) {
        if ($node.GetAttribute('package') -cne $packageId) { continue }
        $labels = @((Get-UiLabel $node), $node.GetAttribute('content-desc').Trim())
        $spinner = $node.GetAttribute('class') -ceq 'android.widget.Spinner'
        $hour = $labels -match 'Hora de entrenamiento\s*·\s*hora\b|^–$'
        if (!$spinner -and !$hour) { continue }
        if ($null -eq (Get-ReachableQuestionnaireControl $node $Viewport)) { continue }
        if ($hour) { $named += $node }
        if ($spinner) { $spinners += $node }
    }
    if ($spinners.Count -eq 3) {
        $row = @($spinners | Sort-Object { (Get-UiBounds $_).CenterX })
        $hourBounds = Get-UiBounds $row[0]
        $minutes = Get-UiBounds $row[1]
        $period = Get-UiBounds $row[2]
        if ($hourBounds.Right -le $minutes.Left -and $minutes.Right -le $period.Left -and
            $minutes.CenterY -ge $hourBounds.Top -and $minutes.CenterY -lt $hourBounds.Bottom -and
            $minutes.CenterY -ge $period.Top -and $minutes.CenterY -lt $period.Bottom) { return $row[0] }
    }
    if ($named.Count -eq 1) { return $named[0] }
}

function Read-FixtureTrainingTransition($Tree) {
    $viewport = Get-UiBounds ($Tree.SelectSingleNode('/hierarchy/node'))
    $step = 'indeterminado'
    $dayMarker = $false
    $dayQuestion = $false
    $timeMarker = $false
    $continue = $null
    $continueState = 'ausente'
    $continueDetails = @()
    $focusedContinue = @()
    $alerts = @()
    $time = $null
    foreach ($node in $Tree.SelectNodes('//node')) {
        if ($node.GetAttribute('package') -cne $packageId) { continue }
        $labels = @((Get-UiLabel $node), ($node.GetAttribute('content-desc') -replace '\s+', ' ').Trim())
        if ($labels -match '^(?:Pregunta 10 de \d+|¿Qué días quieres entrenar\?)$') { $dayQuestion = $true }
        if (@($labels | Where-Object { $_ -cin $weekdays }).Count) { $dayMarker = $true }
        if ($labels -match '^(?:Pregunta 11 de \d+|¿A qué hora quieres entrenar\?)$|Hora de entrenamiento\s*·\s*hora\b') { $timeMarker = $true }
        if ($labels -contains 'Elige de uno a siete días distintos, de lunes a domingo.' -or
            $labels -contains 'Selecciona al menos una opción para continuar.') { $alerts += 'días inválidos' }
        if ($labels -contains 'Elige una hora válida en formato HH:mm.' -or
            $labels -contains 'Elige una hora y revisa los minutos y AM o PM.') { $alerts += 'hora inválida' }
        if ($labels -contains 'No se pudo guardar el cambio. Inténtalo de nuevo.') { $alerts += 'error al guardar el cambio' }
        if ($labels -match '^Hora de entrenamiento(?:\s*[,·:]\s*\d{1,2}:\d{2}(?:\s*[ap]\.?\s*m\.?)?)?$') {
            $timeMarker = $true
            $reachable = Get-ReachableQuestionnaireControl $node $viewport
            if ($null -ne $reachable) { $time = $reachable }
        }
        if ($labels -contains 'Continuar' -and
            ($node.GetAttribute('clickable') -ceq 'true' -or $node.GetAttribute('class') -ceq 'android.widget.Button')) {
            $reachable = Get-ReachableQuestionnaireControl $node $viewport
            $clickable = $node.GetAttribute('clickable') -ceq 'true'
            $focused = $node.GetAttribute('focused') -ceq 'true'
            $bounds = Get-UiBounds $node
            $position = if ($null -eq $bounds) { 'ausentes' } else { "[$($bounds.Left),$($bounds.Top)][$($bounds.Right),$($bounds.Bottom)]" }
            $continueDetails += "bounds=$position clickable=$clickable focused=$focused"
            if ($null -ne $reachable) {
                $continue = $reachable
                $continueState = 'habilitado y visible'
                if ($focused) { $focusedContinue += $reachable }
            } elseif ($null -eq $continue) {
                $continueState = if ($node.GetAttribute('enabled') -ceq 'true') { 'fuera de vista' } else { 'deshabilitado' }
            }
        }
    }
    $hour = $null
    if ($timeMarker) {
        $step = 'hora'
        $hour = Get-FixtureClockHour $Tree $viewport
        if ($null -ne $hour) { $time = $hour }
    }
    elseif ($dayQuestion -or $dayMarker) { $step = 'días' }
    [pscustomobject]@{
        Step = $step; DaysConfirmed = $step -eq 'días' -and $dayQuestion
        Continue = $continue; ContinueState = $continueState; FocusedContinue = $focusedContinue.Count -eq 1
        ContinueDetails = @($continueDetails | Select-Object -Unique -First 4)
        Alerts = @($alerts | Select-Object -Unique); Time = $time; SplitTime = $null -ne $hour; Viewport = $viewport
    }
}

function Wait-FixtureTrainingTime([switch]$LegacyKeyboard) {
    $taps = 0
    $scrolls = 0
    $confirmations = 0
    $needsScroll = $true
    $tabs = 0
    $enterSent = $false
    $focusResult = 'sin foco verificado'
    $captureLimit = if ($LegacyKeyboard) { 27 } else { 23 }
    $last = 'sin captura válida'
    for ($capture = 0; $capture -lt $captureLimit; $capture++) {
        try { $screen = Read-FixtureTrainingTransition (Get-EmulatorScreen) }
        catch { Start-Sleep -Milliseconds 400; continue }
        $last = "$($screen.Step), Continuar $($screen.ContinueState)"
        if ($LegacyKeyboard) {
            $details = if ($screen.ContinueDetails.Count) { $screen.ContinueDetails -join ' | ' } else { 'ausente' }
            $alerts = if ($screen.Alerts.Count) { $screen.Alerts -join ', ' } else { 'ninguna conocida' }
            $last += "; botón: $details; alertas: $alerts"
        }
        if ($null -ne $screen.Time) {
            $keys = if ($LegacyKeyboard) { ", $tabs tabulaciones, Enter enviado=$enterSent" } else { '' }
            Write-Host "Campo Hora de entrenamiento visible ($taps toques en Continuar, $scrolls desplazamientos$keys)."
            return $screen
        }
        # Dar tiempo a la transición asíncrona. Un título de hora sin su campo
        # cuenta como transición en curso, no como razón para tocar Continuar.
        if ($confirmations -gt 0) {
            $confirmations--
        } elseif ($LegacyKeyboard -and $screen.Step -eq 'días') {
            if (!$enterSent -and $screen.DaysConfirmed -and $screen.FocusedContinue) {
                $focusResult = 'Continuar enfocado en la pregunta de días'
                $null = Invoke-EmulatorAdb @('shell', 'input', 'keyevent', 'KEYCODE_ENTER')
                $enterSent = $true
            } elseif (!$enterSent -and !$screen.FocusedContinue -and $tabs -lt 12) {
                $null = Invoke-EmulatorAdb @('shell', 'input', 'keyevent', 'KEYCODE_TAB')
                $tabs++
            } elseif (!$enterSent -and $screen.FocusedContinue) {
                $focusResult = 'Continuar enfocado sin confirmar la pregunta de días'
            }
        } elseif (!$LegacyKeyboard -and $screen.Step -eq 'días' -and !$needsScroll -and $null -ne $screen.Continue -and $taps -lt 3) {
            Send-UiTap $screen.Continue
            $taps++
            $confirmations = 4
            $needsScroll = $true
        } elseif ($screen.Step -in 'días','hora' -and $null -ne $screen.Viewport -and $scrolls -lt 6) {
            $view = $screen.Viewport
            $height = $view.Bottom - $view.Top
            $from = $view.Top + [int]($height * 0.72)
            $to = $view.Top + [int]($height * 0.35)
            $null = Invoke-EmulatorAdb @('shell', 'input', 'swipe', "$($view.CenterX)", "$from", "$($view.CenterX)", "$to", '350')
            $scrolls++
            $needsScroll = $false
        }
        Start-Sleep -Milliseconds 400
    }
    $keyboard = if ($LegacyKeyboard) { " Teclado: $tabs tabulaciones, $focusResult, Enter enviado=$enterSent." } else { '' }
    throw "No se abrió el campo Hora de entrenamiento tras confirmar los días ($taps toques, $scrolls desplazamientos).$keyboard Última captura: $last."
}

function Select-QuestionAnswer([string]$Label) {
    Select-UiLabel $Label
    Select-UiLabel 'Continuar'
}

function Skip-Question([string]$Heading, [string]$Action = 'Responder después') {
    $null = Find-UiNode ('^' + [regex]::Escape($Heading) + '$')
    Select-UiLabel $Action
}

function Get-FixtureForeground {
    $report = Invoke-EmulatorAdb @('shell', 'dumpsys', 'activity', 'activities') 4
    foreach ($key in 'topResumedActivity', 'mResumedActivity') {
        $entry = [regex]::Match($report, ('(?m)^\s*' + $key + '\s*[:=][^\r\n]*\bu\d+\s+([A-Za-z0-9_.]+)/([A-Za-z0-9_.$]+)'))
        if ($entry.Success) {
            return [pscustomobject]@{ Package = $entry.Groups[1].Value; Class = $entry.Groups[2].Value; State = 'resumed' }
        }
    }
    [pscustomobject]@{ Package = ''; Class = ''; State = 'unreported' }
}

function Get-FixtureLaunchDiagnostic {
    $where = try { Get-FixtureForeground } catch { [pscustomobject]@{ State = 'unreported' } }
    $crashClass = 'sin registro de error en la app'
    try {
        $crashes = Invoke-EmulatorAdb @('logcat', '-b', 'crash', '-d', '-t', '80', '-v', 'brief') 6
        # Conservar únicamente la clase de excepción vinculada a este proceso.
        $regex = '(?m)Process:\s*' + [regex]::Escape($packageId) +
            ',\s*PID:\s*\d+\s*\r?\n[^\r\n]*?:\s*([A-Za-z0-9_.$]+(?:Exception|Error))\b'
        $matches = [regex]::Matches($crashes, $regex)
        if ($matches.Count) { $crashClass = $matches[$matches.Count - 1].Groups[1].Value }
    } catch { $crashClass = 'registro nativo no disponible' }
    "Primer plano: $($where | ConvertTo-Json -Compress). Error nativo: $crashClass."
}

function Get-FixtureWebViewDiagnostic {
    $appProcess = ''
    try {
        $reported = Invoke-EmulatorAdb @('shell', 'pidof', $packageId) 4
        if ($reported -match '^[0-9]{1,10}$') { $appProcess = $reported }
    } catch { }
    if (!$appProcess) {
        try {
            $processes = Invoke-EmulatorAdb @('shell', 'ps') 4
            $pattern = '(?m)^[ \t]*\S+[ \t]+([0-9]{1,10})[ \t]+[^\r\n]*[ \t]' +
                [regex]::Escape($packageId) + '[ \t]*\r?$'
            $appProcess = [regex]::Match($processes, $pattern).Groups[1].Value
        } catch { }
    }

    $provider = [ordered]@{ State = 'unreported' }
    $console = [ordered]@{ State = 'process-unreported'; Events = @() }
    if ($appProcess) {
        $console.State = 'unavailable'
        try {
            $log = Invoke-EmulatorAdb @('logcat', '-b', 'main', '-d', '-t', '1000', '-v', 'brief',
                'chromium:V', 'WebViewFactory:I', '*:S') 6
            $pidField = '\([ \t]*' + $appProcess + '[ \t]*\)'
            $loadedPattern = '(?m)^[A-Z]/WebViewFactory[ \t]*' + $pidField +
                ':[ \t]*Loading[ \t]+([A-Za-z0-9_.]+)[ \t]+version[ \t]+(\d{1,4}(?:\.\d{1,12}){1,4})[ \t]+\('
            $loaded = [regex]::Matches($log, $loadedPattern)
            if ($loaded.Count) {
                $entry = $loaded[$loaded.Count - 1]
                $provider = [ordered]@{ State = 'loaded-by-app'; Package = $entry.Groups[1].Value; Version = $entry.Groups[2].Value }
            }

            $consolePattern = '(?m)^[A-Z]/chromium[ \t]*' + $pidField +
                ':[ \t]+\[[A-Z]+:CONSOLE\(([0-9]{1,8})\)\][ \t]*"([^\r\n]*)'
            $messages = [regex]::Matches($log, $consolePattern)
            $console.State = if ($messages.Count) { 'observed' } else { 'no-console-records' }
            $console.Events = @($messages | Select-Object -Last 12 | ForEach-Object {
                # La consola incluye el texto y la URL de origen. Emitir solo categorías fijas.
                $message = $_.Groups[2].Value
                $kind = [regex]::Match($message, '^(?:Uncaught(?: \(in promise\))?[ \t]+)?(SyntaxError|TypeError|ReferenceError|RangeError|SecurityError|NotSupportedError|InvalidStateError|Error)\b').Groups[1].Value
                if (!$kind) {
                    $kind = switch -Regex ($message) {
                        '^(?:Failed to load (?:module script|resource)|net::ERR_)' { 'load'; break }
                        '^(?:Refused to (?:load|execute|connect)|Content Security Policy)' { 'policy'; break }
                        default { 'other' }
                    }
                }
                $event = [ordered]@{ Kind = $kind; Line = [int]$_.Groups[1].Value }
                switch -Regex ($message) {
                    '^(?:Uncaught )?SyntaxError: Unexpected token\b' { $event.Detail = 'unexpected-token'; break }
                    '^(?:Uncaught )?SyntaxError: .*outside a module\b' { $event.Detail = 'outside-module'; break }
                    '^(?:Uncaught(?: \(in promise\))? )?TypeError: .* is not a function\b' { $event.Detail = 'not-a-function'; break }
                    '^Failed to load module script\b' { $event.Detail = 'module-script'; break }
                }
                $event
            })
        } catch { }
    }
    if ($provider.State -eq 'unreported') {
        try {
            $service = Invoke-EmulatorAdb @('shell', 'dumpsys', 'webviewupdate') 4
            $current = [regex]::Match($service, '(?mi)^[ \t]*Current WebView package \(name, version\):[ \t]*\(([A-Za-z0-9_.]+),[ \t]*(\d{1,4}(?:\.\d{1,12}){1,4})\)')
            if ($current.Success) {
                $provider = [ordered]@{ State = 'system-selected'; Package = $current.Groups[1].Value; Version = $current.Groups[2].Value }
            }
        } catch { }
    }
    if ($provider.State -eq 'unreported') {
        # En Android 7 la configuración puede estar disponible aunque el servicio no emita un dump.
        try {
            $configured = Invoke-EmulatorAdb @('shell', 'settings', 'get', 'global', 'webview_provider') 4
            if ($configured -match '^[A-Za-z0-9_]+(?:\.[A-Za-z0-9_]+)+$') {
                $metadata = Invoke-EmulatorAdb @('shell', 'dumpsys', 'package', $configured) 4
                $versionName = [regex]::Match($metadata, '(?m)^[ \t]*versionName=(\d{1,4}(?:\.\d{1,12}){1,4})[ \t]*\r?$')
                if ($versionName.Success) {
                    $provider = [ordered]@{ State = 'configured'; Package = $configured; Version = $versionName.Groups[1].Value }
                }
            }
        } catch { }
    }
    [ordered]@{ Provider = $provider; Console = $console } | ConvertTo-Json -Depth 5 -Compress
}

function Start-FixtureApp([switch]$Restart) {
    $arguments = @('shell', 'am', 'start', '-W')
    if ($Restart) { $arguments += '-S' }
    $arguments += @('-n', "$packageId/.MainActivity")
    try { $result = Invoke-EmulatorAdb $arguments 25 }
    catch { throw 'Android no pudo iniciar la actividad de HomeGym.' }
    if ($result -notmatch '(?m)^Status:\s*ok\s*$') {
        $status = [regex]::Match($result, '(?m)^Status:\s*([a-z]{2,16})\s*$', 'IgnoreCase').Groups[1].Value
        if (!$status) { $status = 'unreported' }
        throw "Android no pudo abrir HomeGym (estado: $status)."
    }
    if (!$Restart) { return }

    $deadline = [Diagnostics.Stopwatch]::StartNew()
    while ($deadline.Elapsed.TotalSeconds -lt 20) {
        $activity = try { Get-FixtureForeground } catch { $null }
        if ($null -ne $activity -and $activity.Package -ceq $packageId) { return }
        Start-Sleep -Milliseconds 400
    }
    throw 'HomeGym no volvió al primer plano tras el relanzamiento.'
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

function Get-FixtureAppLabels($Tree) {
    foreach ($node in $Tree.SelectNodes('//node')) {
        if ($node.GetAttribute('package') -cne $packageId) { continue }
        $labels = @((Get-UiLabel $node), ($node.GetAttribute('content-desc') -replace '\s+', ' ').Trim())
        $labels | Where-Object { $_ } | Select-Object -Unique
    }
}

function Get-FixtureAdjustDialog($Tree) {
    $dialogs = @($Tree.SelectNodes('//node[@class="android.app.Dialog"]') | Where-Object {
        $_.GetAttribute('package') -ceq $packageId -and $null -ne (Get-UiBounds $_) -and
        ((Get-UiLabel $_) -eq 'Ajustar horario' -or
            @($_.SelectNodes('.//node[@class="android.widget.TextView"]') |
                Where-Object { $_.GetAttribute('package') -ceq $packageId -and (Get-UiLabel $_) -eq 'Ajustar horario' }).Count)
    })
    if ($dialogs.Count -gt 1) { throw 'Más de un diálogo Ajustar horario está visible.' }
    if ($dialogs.Count -eq 1) { $dialogs[0] }
}

function Get-FixtureAdjustLabel($Node) {
    $labels = @((Get-UiLabel $Node), ($Node.GetAttribute('content-desc') -replace '\s+', ' ').Trim()) |
        ForEach-Object { $_.Normalize() }
    $date = '(?:' + ($weekdays -join '|') + '),\s*\d{1,2}\s+\p{L}+\.?'
    if ($labels -match '^Nueva hora\b' -or $Node.GetAttribute('class') -ceq 'android.widget.TimePicker') { return 'Nueva hora' }
    if ($labels -match ('^Día(?:\s*[:,·]?\s+' + $date + ')?$')) { return 'Día' }
    if ($labels -match ('^' + $date + '$')) { return 'Fecha de la propuesta' }
    if ($labels -match '^\d{1,2}:\d{2}(?:\s*[ap]\.?\s*m\.?)?$') { return 'Hora' }
    if ($labels -contains 'Cerrar') { return 'Cerrar' }
    if ($labels -contains 'Guardar horario') { return 'Guardar horario' }
    if (@($labels | Where-Object { $_ }).Count -eq 0) { return 'Sin rótulo' }
    'Otro rótulo'
}

function Get-FixtureProposedDayControl($Tree, [switch]$Diagnose) {
    $dialog = Get-FixtureAdjustDialog $Tree
    if ($null -eq $dialog) {
        if ($Diagnose) { return 'Ajustar horario no apareció en la captura.' }
        return
    }
    $area = Get-UiBounds $dialog
    $nodes = @($dialog.SelectNodes('.//node') | Where-Object { $_.GetAttribute('package') -ceq $packageId })
    $labels = @{}
    $controls = @(
        foreach ($node in $nodes) {
            $labels[$node] = Get-FixtureAdjustLabel $node
            if ($node.GetAttribute('class') -cin 'android.widget.Spinner','android.widget.Button') { $node }
        }
    )
    $candidates = @($controls | Where-Object { $labels[$_] -cin 'Día','Fecha de la propuesta' } |
        ForEach-Object { Get-ReachableQuestionnaireControl $_ $area })
    # WebView puede emitir el texto de <label> y el control como hermanos. Solo
    # usar la asociación si comparten un grupo local con un único control y sin
    # evidencia del campo Nueva hora. Nunca usar el diálogo entero como grupo.
    foreach ($anchor in $nodes | Where-Object { $labels[$_] -ceq 'Día' -and $_ -cnotin $controls }) {
        $group = $anchor
        for ($depth = 0; $depth -lt 3 -and $group -is [System.Xml.XmlElement] -and $group -cne $dialog; $depth++) {
            $members = @($group.SelectNodes('descendant-or-self::node') | Where-Object { $_ -cin $nodes })
            if (@($members | Where-Object { $labels[$_] -cin 'Nueva hora','Hora' }).Count) { break }
            $fields = @($members | Where-Object { $_ -cin $controls -and $labels[$_] -cnotin 'Cerrar','Guardar horario' })
            if ($fields.Count -gt 1) { break }
            if ($fields.Count -eq 1) {
                $candidates += @(Get-ReachableQuestionnaireControl $fields[0] $area)
                break
            }
            $group = $group.ParentNode
        }
    }
    $positions = @($candidates | Group-Object { $_.GetAttribute('bounds') })
    if ($Diagnose -or $positions.Count -gt 1) {
        $summary = @(
            foreach ($node in $nodes) {
                $class = $node.GetAttribute('class')
                $label = $labels[$node]
                if ($class -cnotin 'android.widget.Spinner','android.widget.Button','android.widget.TimePicker' -and
                    $label -cnotin 'Día','Nueva hora','Fecha de la propuesta','Hora') { continue }
                if ($class -cnotin 'android.widget.Spinner','android.widget.Button','android.widget.TimePicker','android.widget.TextView','android.view.View') {
                    $class = 'Otra clase'
                }
                $reachable = $null -ne (Get-ReachableQuestionnaireControl $node $area)
                "$class [$label, alcanzable=$reachable]"
            }
        ) | Select-Object -Unique -First 10
        $diagnostic = "Candidatos a Día: $($positions.Count). Controles: $($summary -join ' | ')."
        if ($Diagnose) { return $diagnostic }
        throw "Más de un selector Día está visible en Ajustar horario. $diagnostic"
    }
    if ($positions.Count -eq 1) { $positions[0].Group[0] }
}

function Get-FixtureNativeOptionLists($Tree) {
    $Tree.SelectNodes('//node[@class="android.widget.ListView"]') | Where-Object {
        $_.GetAttribute('package') -ceq $packageId -and $null -ne (Get-UiBounds $_) -and
        $null -eq $_.SelectSingleNode('ancestor::node[@class="android.webkit.WebView"]')
    }
}

function Read-FixtureProposedDays($Tree) {
    # El <select> de WebView crea una lista Android separada de la WebView.
    # Si puede desplazarse, los nodos visibles no prueban el conjunto completo.
    $lists = @(Get-FixtureNativeOptionLists $Tree)
    if (!$lists.Count) { return }
    if ($lists.Count -ne 1) { throw 'Más de una lista nativa de opciones está visible.' }
    $list = $lists[0]
    if ($list.GetAttribute('scrollable') -cne 'false') { throw 'La lista nativa de Día no confirma que estén visibles todas las opciones.' }
    $area = Get-UiBounds $list
    $pattern = '^(?<day>' + ($weekdays -join '|') + '),\s*\d{1,2}\s+\p{L}+\.?$'
    $options = [Text.RegularExpressions.RegexOptions]'IgnoreCase, CultureInvariant'
    $rows = @($list.SelectNodes('./node'))
    if (!$rows.Count) { throw 'La lista nativa de Día está vacía.' }
    foreach ($row in $rows) {
        $bounds = Get-UiBounds $row
        $class = $row.GetAttribute('class')
        if ($row.GetAttribute('package') -cne $packageId -or $row.GetAttribute('enabled') -cne 'true' -or
            ($class -cne 'android.widget.CheckedTextView' -and $row.GetAttribute('resource-id') -cne 'android:id/text1') -or
            $null -eq $bounds -or $bounds.Top -lt $area.Top -or $bounds.Bottom -gt $area.Bottom -or
            $bounds.Left -lt $area.Left -or $bounds.Right -gt $area.Right) {
            throw 'La lista nativa de Día contiene una fila incompleta o ajena.'
        }
        $match = [regex]::Match((Get-UiLabel $row).Normalize(), $pattern, $options)
        if (!$match.Success) { throw 'La lista nativa de Día contiene una opción que no identifica una fecha.' }
        $name = $match.Groups['day'].Value
        $weekdays | Where-Object { [string]::Equals($_, $name, [StringComparison]::OrdinalIgnoreCase) }
    }
}

function Assert-FixtureProposedDays {
    try {
        $null = Find-UiNode '^Tu primera semana$' -ScrollBack
        Select-UiLabel 'Hacer ajustes'
        $control = $null
        for ($attempt = 0; $attempt -lt 6 -and $null -eq $control; $attempt++) {
            $tree = Get-EmulatorScreen
            $control = Get-FixtureProposedDayControl $tree
            if ($null -eq $control) { Start-Sleep -Milliseconds 350 }
        }
        if ($null -eq $control) {
            throw "No apareció el selector Día en Ajustar horario. $(Get-FixtureProposedDayControl $tree -Diagnose)"
        }
        Send-UiTap $control
        $actual = @()
        for ($attempt = 0; $attempt -lt 6 -and !$actual.Count; $attempt++) {
            $actual = @(Read-FixtureProposedDays (Get-EmulatorScreen))
            if (!$actual.Count) { Start-Sleep -Milliseconds 350 }
        }
        if (!$actual.Count) { throw 'WebView no expuso las opciones nativas completas de Día. La propuesta no se aceptó.' }
        $extra = @($actual | Where-Object { $_ -cnotin $fixtureDays })
        $missing = @($fixtureDays | Where-Object { $_ -cnotin $actual })
        if ($actual.Count -ne $fixtureDays.Count -or $extra.Count -or $missing.Count) {
            throw "Días esperados: $($fixtureDays -join ', '). Días visibles: $($actual -join ', ')."
        }
        # Cerrar la lista sin elegir una opción y confirmar que seguimos dentro
        # de Ajustar horario antes de cerrar el diálogo sin guardar.
        $null = Invoke-EmulatorAdb @('shell', 'input', 'keyevent', 'KEYCODE_BACK')
        $dialog = $null
        for ($attempt = 0; $attempt -lt 6 -and $null -eq $dialog; $attempt++) {
            $tree = Get-EmulatorScreen
            if (!@(Get-FixtureNativeOptionLists $tree).Count) { $dialog = Get-FixtureAdjustDialog $tree }
            if ($null -eq $dialog) { Start-Sleep -Milliseconds 350 }
        }
        if ($null -eq $dialog) { throw 'No se pudo confirmar el regreso a Ajustar horario después de cerrar Día.' }
        $close = @($dialog.SelectNodes('.//node[@class="android.widget.Button"]') | Where-Object {
            $_.GetAttribute('package') -ceq $packageId -and (Get-UiLabel $_) -eq 'Cerrar'
        } | ForEach-Object { Get-ReachableQuestionnaireControl $_ (Get-UiBounds $dialog) })
        if ($close.Count -ne 1) { throw 'No apareció un botón inequívoco para cerrar Ajustar horario.' }
        Send-UiTap $close[0]
        $null = Find-UiNode '^Tu primera semana$' -ScrollBack
        Write-Host "Días de la propuesta confirmados en el selector Día: $($actual -join ', ')."
    } catch {
        throw "Verificación de días en la propuesta antes de aceptar. $($_.Exception.Message)"
    }
}

function Get-FixtureCalendarDays($Tree) {
    $viewport = Get-UiBounds ($Tree.SelectSingleNode('/hierarchy/node'))
    $pattern = '^(?<day>' + ($weekdays -join '|') + '),\s*\d{1,2}\s+\p{L}+\.?$'
    $options = [Text.RegularExpressions.RegexOptions]'IgnoreCase, CultureInvariant'
    foreach ($node in $Tree.SelectNodes('//node')) {
        if ($node.GetAttribute('package') -cne $packageId -or
            ($node.GetAttribute('class') -cnotin 'android.widget.Button','android.widget.ToggleButton' -and
                $node.GetAttribute('clickable') -cne 'true')) { continue }
        $target = Get-ReachableQuestionnaireControl $node $viewport
        if ($null -eq $target) { continue }
        $description = ($node.GetAttribute('content-desc') -replace '\s+', ' ').Trim().Normalize()
        $found = [regex]::Match($description, $pattern, $options)
        if (!$found.Success) {
            $found = [regex]::Match((Get-UiLabel $node).Normalize(), $pattern, $options)
        }
        if (!$found.Success) { continue }
        $name = $found.Groups['day'].Value
        $day = $weekdays | Where-Object { [string]::Equals($_, $name, [StringComparison]::OrdinalIgnoreCase) }
        if (!$day) { continue }
        [pscustomobject]@{
            Day = $day; DateLabel = $found.Value; Node = $node
            Selected = $node.GetAttribute('selected') -ceq 'true' -or
                ($node.GetAttribute('checkable') -ceq 'true' -and $node.GetAttribute('checked') -ceq 'true')
        }
    }
}

function Get-FixtureCalendarDay($Tree, [string]$Day) {
    $buttons = @(Get-FixtureCalendarDays $Tree | Where-Object Day -CEQ $Day)
    $locations = @($buttons | Group-Object { $_.Node.GetAttribute('bounds') })
    $states = @($buttons | ForEach-Object Selected | Select-Object -Unique)
    if ($locations.Count -gt 1 -or $states.Count -gt 1) {
        throw "Inicio mostró más de un botón o estado para $Day en el calendario semanal."
    }
    if ($buttons.Count) { $buttons[0] }
}

function Test-FixtureHomeWorkoutDuration([string[]]$Labels, [string]$Title) {
    $escaped = [regex]::Escape($Title)
    for ($index = 0; $index -lt $Labels.Count; $index++) {
        $label = $Labels[$index]
        if ($label -match ("^$escaped\s+20\s+min\s*·\s*\d{1,2}:\d{2}")) { return $true }
        if ($label -ne $Title) { continue }
        for ($offset = 1; $offset -le 3 -and $index + $offset -lt $Labels.Count; $offset++) {
            $next = $Labels[$index + $offset]
            if ($next -eq $Title) { continue }
            # La tarjeta de Inicio expone título, «20 min · HH:mm» y «Ver rutina».
            if ($next -match '^20\s+min\s*·\s*\d{1,2}:\d{2}') { return $true }
            break
        }
    }
    $false
}

function Assert-FixtureHomeWeek {
    $workouts = @{
        'Lunes' = 'Fuerza de cuerpo completo'
        'Miércoles' = 'Piernas y estabilidad'
        'Viernes' = 'Fuerza y postura'
    }
    Select-UiLabel 'Inicio'
    $weekPattern = '^(?:' + ($weekdays -join '|') + '),\s*\d{1,2}\s+\p{L}+\.?$'
    $null = Find-UiNode $weekPattern -Scroll
    $calendar = Get-EmulatorScreen
    $dates = @{}
    # Inicio confirma las rutinas de estas fechas. Get-SavedWeek confirma que
    # Progreso cuenta exactamente estas tres sesiones antes y después de actualizar.
    foreach ($day in $fixtureDays) {
        $date = Get-FixtureCalendarDay $calendar $day
        if ($null -eq $date) { throw "No se encontró el botón de $day en el calendario de Inicio." }
        $dates[$day] = $date.DateLabel
    }

    foreach ($day in $fixtureDays) {
        $dateLabel = $dates[$day]
        $null = Find-UiNode $weekPattern -ScrollBack
        $button = Get-FixtureCalendarDay (Get-EmulatorScreen) $day
        if ($null -eq $button -or ![string]::Equals($button.DateLabel, $dateLabel, [StringComparison]::OrdinalIgnoreCase)) {
            throw "Cambió la fecha de $day en el calendario de Inicio."
        }
        Send-UiTap $button.Node
        $selected = $false
        for ($attempt = 0; $attempt -lt 5; $attempt++) {
            $tree = Get-EmulatorScreen
            $button = Get-FixtureCalendarDay $tree $day
            $selectedDays = @(Get-FixtureCalendarDays $tree | Where-Object Selected | ForEach-Object Day | Select-Object -Unique)
            if ($null -ne $button -and [string]::Equals($button.DateLabel, $dateLabel, [StringComparison]::OrdinalIgnoreCase) -and
                $button.Selected -and $selectedDays.Count -eq 1 -and $selectedDays[0] -ceq $day) {
                $selected = $true
                break
            }
            Start-Sleep -Milliseconds 350
        }
        if (!$selected) { throw "UI Automator no confirmó la selección de $dateLabel en Inicio." }

        $title = $workouts[$day]
        try { $null = Find-UiNode ('^' + [regex]::Escape($title) + '(?:\s|$)') -Scroll }
        catch { throw "Inicio no mostró la rutina esperada para $dateLabel ($title)." }
        $confirmed = $false
        for ($attempt = 0; $attempt -lt 4; $attempt++) {
            $tree = Get-EmulatorScreen
            if (Test-FixtureHomeWorkoutDuration @(Get-FixtureAppLabels $tree) $title) {
                $confirmed = $true
                break
            }
            if ($attempt -eq 0) {
                $viewport = Get-UiBounds ($tree.SelectSingleNode('/hierarchy/node'))
                if ($null -ne $viewport) {
                    $height = $viewport.Bottom - $viewport.Top
                    $from = $viewport.Top + [int]($height * 0.65)
                    $to = $viewport.Top + [int]($height * 0.45)
                    $null = Invoke-EmulatorAdb @('shell','input','swipe',"$($viewport.CenterX)","$from","$($viewport.CenterX)","$to",'350')
                }
            }
            Start-Sleep -Milliseconds 400
        }
        if (!$confirmed) { throw "Inicio no mostró 20 minutos en la rutina de $($dateLabel) ($title)." }
        Write-Host "Inicio, $($dateLabel): $title, 20 minutos."
    }
    $null = Find-UiNode '^(?:Hola,\s*)?Ana$' -ScrollBack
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
$density = [regex]::Matches((Invoke-EmulatorAdb @('shell', 'wm', 'density')), '(?m)^(?:Physical|Override) density:\s*(\d+)\s*$')
if (!$density.Count) { throw 'Android no informó la densidad de pantalla.' }
$displayScale = [int]$density[$density.Count - 1].Groups[1].Value / 160
$questionnaireTopInset = [int][Math]::Ceiling(14 * $displayScale)
$questionnaireFallbackInset = [int][Math]::Ceiling(140 * $displayScale)

try {
    Write-Host "Instalando la Release anterior $($old.Version)."
    if ((Invoke-EmulatorAdb @('install', $oldFile) 90) -notmatch '(?m)^Success\s*$') { throw 'Falló la instalación inicial.' }
    Assert-InstalledFixture $old
    Write-Host "Fecha local del emulador: $(Invoke-EmulatorAdb @('shell', 'date', '+%Y-%m-%d'))."
    try {
        Start-FixtureApp
        Select-UiLabel 'Entrar como Ana'
    } catch {
        try {
            Write-Host (Get-FixtureLaunchDiagnostic)
            Write-Host "Arranque WebView: $(Get-FixtureWebViewDiagnostic)"
        } catch {
            Write-Host 'Diagnóstico de arranque de Android no disponible.'
        }
        throw
    }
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
    $legacyTrainingKeyboard = (Invoke-EmulatorAdb @('shell', 'getprop', 'ro.build.version.sdk') 4) -ceq '24'
    $clock = Wait-FixtureTrainingTime -LegacyKeyboard:$legacyTrainingKeyboard
    Send-UiTap $clock.Time
    # La lista de horas usa 1–12 sin relleno. En la de minutos aparece «07».
    # Las APK antiguas conservan el diálogo de hora nativo con botón de aceptar.
    if ($clock.SplitTime) { Send-UiTap (Find-UiNode '^7$') }
    else { Send-UiTap (Find-UiNode '^(OK|Aceptar|Listo)$' '(?:^|:)id/button1$') }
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
    if ($legacyTrainingKeyboard) { Assert-FixtureProposedDays }
    else { $null = Find-UiNode '\bpreparé 3 sesiones de 20 minutos\b' -Scroll }
    Select-UiLabel 'Aceptar mi plan'
    if ($legacyTrainingKeyboard) { Assert-FixtureHomeWeek }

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
    $afterReleaseRestart = $true
    $phase = 'relanzamiento'
    try {
        Start-FixtureApp -Restart
        $phase = 'versión visible en Mi perfil'
        Assert-FixtureProfileVersion $new.Version
        $phase = 'perfil y plan conservados'
        $restored = Get-SavedWeek
        if ($restored.Week -cne $week.Week -or $restored.Sessions -ne $week.Sessions -or $restored.Meals -cne $week.Meals) {
            throw 'La semana, las sesiones o los registros del plan aceptado cambiaron al actualizar.'
        }
    } catch {
        $failure = if ($phase -eq 'relanzamiento') { $_.Exception.Message } else { "Falló la comprobación de $phase." }
        $diagnostic = Get-FixtureLaunchDiagnostic
        throw "$failure $diagnostic"
    }
    Write-Output "Release $($old.Version) → $($new.Version). Mi perfil muestra ambas versiones en su momento y se conservaron Ana, su semana y sus conteos de Progreso."
    if ($ProbarAvisos) {
        . "$PSScriptRoot/probar-avisos-android.ps1"
        Invoke-FixtureReminders -ProbarEntrega:$ProbarEntregaAviso -ProbarEntregaNormal:$ProbarEntregaNormal
    }
    if ($ProbarEntrenamientoSinRed) {
        $probe = "$PSScriptRoot/fixtures/android-workout.mjs"
        & node $probe $Adb $Serial guardar
        if ($LASTEXITCODE -ne 0) { throw 'Falló el guardado del entrenamiento de ensayo sin red.' }
        Start-FixtureApp -Restart
        $null = Find-UiNode '^Entrenamiento$'
        & node $probe $Adb $Serial reabrir
        if ($LASTEXITCODE -ne 0) { throw 'Falló la recuperación del entrenamiento de ensayo sin red.' }
    }
} finally {
    try { $null = Invoke-EmulatorAdb @('shell', 'rm', '-f', $dumpPath) 10 } catch {
        Write-Warning 'No se pudo retirar la captura temporal de accesibilidad del emulador.'
    }
}
