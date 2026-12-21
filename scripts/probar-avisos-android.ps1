# Cargar desde probar-actualizacion-emulador.ps1 tras verificar la migración y el plan ficticio.
function Invoke-FixtureReminders([switch]$ProbarEntrega, [switch]$ProbarEntregaNormal) {
    function Get-NotificationGrant([string]$Report) {
        $user = [regex]::Match($Report, '(?ms)^[ \t]*User 0:[^\r\n]*\r?\n(.*?)(?=^[ \t]*User \d+:|\z)')
        $grant = [regex]::Match($user.Groups[1].Value, '(?m)^[ \t]*android\.permission\.POST_NOTIFICATIONS:[ \t]+granted=(true|false)\b')
        if (!$grant.Success) { throw 'Android no informó POST_NOTIFICATIONS para el usuario 0.' }
        $grant.Groups[1].Value -ceq 'true'
    }

    function Get-ActiveReminderAlarms([string]$Report, [string]$Package, [int]$AppUid) {
        # AOSP 16: LazyAlarmStore.dump imprime solo su cola activa. AlarmManagerService
        # imprime por separado las alarmas bloqueadas, el historial y los conteos por UID.
        $store = [regex]::Match($Report, '(?ms)^[ \t]*(\d+) pending alarms:[ \t]*\r?\n(.*?)(?=^[ \t]*Pending user blocked background alarms:)')
        $counts = [regex]::Match($Report, '(?m)^[ \t]*Pending alarms per uid: \[([^\r\n]*)\]')
        if (!$counts.Success -or $Report -notmatch '(?m)^[ \t]*Pending user blocked background alarms:') {
            throw 'AlarmManager no presentó el formato esperado de Android 16.'
        }
        $uidLabel = 'u0a' + ($AppUid - 10000)
        $uidPattern = '(?:^|,\s*)(?:' + [regex]::Escape($uidLabel) + '|' + $AppUid + '):(\d+)(?:,|$)'
        $uidCount = [int][regex]::Match($counts.Groups[1].Value, $uidPattern).Groups[1].Value
        if (!$store.Success) {
            $hasUnparsedStore = $Report -match '(?m)^[ \t]*\d+ pending alarms:'
            return [pscustomobject]@{ Records = @(); UidCount = $uidCount; Complete = !$hasUnparsedStore }
        }

        $packagePattern = [regex]::Escape($Package)
        $blocks = [regex]::Matches($store.Groups[2].Value, '(?ms)^[ \t]*[^:\r\n]+ #\d+: Alarm\{[^\r\n]*\}[ \t]*\r?$(.*?)(?=^[ \t]*[^:\r\n]+ #\d+: Alarm\{|\z)')
        $records = @(
            foreach ($block in $blocks) {
                if ($block.Value -notmatch ('(?m)Alarm\{[^\r\n]+ ' + $packagePattern + '\}[ \t]*\r?$')) { continue }
                $record = [regex]::Match($block.Groups[1].Value,
                    ('(?m)^[ \t]*operation=PendingIntent\{[^\r\n]*PendingIntentRecord\{([a-f0-9]+) ' +
                        $packagePattern + '(?:/[^\s}]+)? broadcastIntent(?:[ \t]|\})'))
                $when = [regex]::Match($block.Value, ' origWhen (\d+) whenElapsed ')
                [pscustomobject]@{ Token = $record.Groups[1].Value; When = $when.Groups[1].Value }
            }
        )
        [pscustomobject]@{ Records = $records; UidCount = $uidCount
            Complete = $blocks.Count -eq [int]$store.Groups[1].Value }
    }

    function Classify-ReminderAlarms($State, [string]$Report, [string]$Package, [int]$AppUid) {
        # Correlacionar el token solo dentro de la muestra. El código y la hora
        # permiten comparar un aviso entre procesos sin imprimir identificadores.
        $blocks = [regex]::Matches($Report, '(?ms)^[ \t]*#\d+: PendingIntentRecord\{([a-f0-9]+) [^\r\n]+\}\r?$(.*?)(?=^[ \t]*#\d+: PendingIntentRecord\{|\z)')
        $publisher = '^(?:' + [regex]::Escape($Package) +
            ')/(?:\.|com\.capacitorjs\.plugins\.localnotifications\.)TimedNotificationPublisher$'
        $other = 0
        $matched = @(
            foreach ($record in $State.Records) {
                if (!$record.Token) { continue }
                $entries = @($blocks | Where-Object { $_.Groups[1].Value -ceq $record.Token })
                if ($entries.Count -ne 1) { continue }
                $detail = $entries[0].Groups[2].Value
                if ($detail -notmatch "(?m)^[ \t]*uid=$AppUid\b") { continue }
                $component = [regex]::Match($detail, '(?m)^[ \t]*requestIntent=[^\r\n]*\bcmp=([\w.]+/[\w.$]+)(?=[\s}])')
                if (!$component.Success) { continue }
                $code = [regex]::Match($detail, '(?m)^[ \t]*requestCode=(-?\d+)\b')
                if ($component.Groups[1].Value -cnotmatch $publisher -or
                    ($code.Success -and $code.Groups[1].Value -notmatch '^41\d{3}$')) {
                    $other++
                    continue
                }
                if ($code.Success -and $record.When) { $code.Groups[1].Value + ':' + $record.When }
            }
        )
        $complete = $State.Complete -and $State.Records.Count -eq $State.UidCount -and
            ($matched.Count + $other) -eq $State.UidCount
        [pscustomobject]@{ Complete = $complete; Reminders = $matched; Other = $other
            Candidates = $State.Records.Count; UidCount = $State.UidCount }
    }

    function Read-PostedReminder([string]$Report, [string]$Package, [int]$AppUid, [int]$Id) {
        # Solo la lista de notificaciones activas de AOSP. El archivo de
        # notificaciones retiradas y la cola de encoladas no prueban entrega.
        if ($Report -notmatch '(?m)^Current Notification Manager state.*:\r?$' -or
            $Report -notmatch '(?m)^[ \t]+mArchive=') { throw 'NotificationManager no presentó el formato esperado.' }
        $active = [regex]::Match($Report, '(?ms)^[ \t]+Notification List:[ \t]*\r?\n(.*?)(?=^[ \t]*mArchive=)')
        # AOSP imprime los registros con cuatro espacios y sus campos con seis.
        $records = [regex]::Matches($active.Groups[1].Value, '(?ms)^ {4}NotificationRecord\(([^\r\n]+)\r?\n(.*?)(?=^ {4}NotificationRecord\(|\z)')
        $pkg = [regex]::Escape($Package)
        $owned = @($records | Where-Object { $_.Groups[1].Value -cmatch "\bpkg=$pkg user=UserHandle\{0\} id=$Id\b" })
        if ($owned.Count -eq 0) { return $false }
        if ($owned.Count -ne 1) { throw 'La notificación de prueba no es única.' }
        $entry = $owned[0].Groups[2].Value
        $private = [regex]::Match($entry, '(?ms)^ {6}notification=\r?\n(.*?)(?=^ {6}publicNotification=)')
        $payload = $private.Groups[1].Value
        if ($entry -cnotmatch "(?m)^ {6}uid=$AppUid userId=0\r?$" -or
            !$private.Success -or $payload -cnotmatch '(?m)^\s+vis=0\r?$' -or
            $payload -cnotmatch '(?m)^[ \t]+android\.title=String \(Nueva semana disponible\)\r?$' -or
            $payload -cnotmatch '(?m)^[ \t]+android\.text=String \(Abre HomeGym para revisar el plan semanal\.\)\r?$') {
            throw 'La notificación publicada difiere del contenido genérico y privado esperado.'
        }
        return $true
    }

    function Resolve-ReminderCheckbox($Tree, [string]$Label) {
        $nodes = @($Tree.SelectNodes('//node') | Where-Object { $_.GetAttribute('package') -ceq $packageId })
        $checkboxes = @($nodes | Where-Object {
            $_.GetAttribute('class') -cin 'android.widget.CheckBox','android.widget.CompoundButton','android.view.View' -and
            $_.GetAttribute('checkable') -ceq 'true' -and
            $_.GetAttribute('enabled') -ceq 'true' -and $_.GetAttribute('checked') -cin 'true','false' -and
            $null -ne (Get-UiBounds $_)
        })
        $matches = @(
            foreach ($node in $nodes) {
                $name = Get-UiLabel $node
                $description = ($node.GetAttribute('content-desc') -replace '\s+', ' ').Trim()
                if ($name -cne $Label -and $description -cne $Label) { continue }
                if ($node -cin $checkboxes) { $node; continue }
                # El nombre puede pertenecer al botón de la barra inferior o a
                # su hijo de texto, o a una casilla y su rótulo en el diálogo.
                $navigation = $node.SelectSingleNode('ancestor-or-self::node[@class="android.widget.Button" or @class="android.widget.Link"]')
                if ($null -ne $navigation) { continue }

                $group = $node.ParentNode
                for ($depth = 0; $depth -lt 2 -and $group -is [System.Xml.XmlElement]; $depth++) {
                    $siblings = @($group.SelectNodes('.//node[@checkable="true"]') | Where-Object {
                        $_ -cin $checkboxes -and (!(Get-UiLabel $_) -or (Get-UiLabel $_) -ceq $Label)
                    })
                    if (@($siblings | Group-Object { $_.GetAttribute('bounds') }).Count -eq 1) { $siblings; break }
                    $group = $group.ParentNode
                }
                $position = Get-UiBounds $node
                if ($null -eq $position) { continue }
                foreach ($box in $checkboxes) {
                    if (Get-UiLabel $box) { continue }
                    $bounds = Get-UiBounds $box
                    if ($bounds.CenterX -le $position.Left -and $bounds.CenterY -ge $position.Top -and
                        $bounds.CenterY -lt $position.Bottom -and $position.CenterY -ge $bounds.Top -and
                        $position.CenterY -lt $bounds.Bottom) { $box }
                }
            }
        )
        $locations = @($matches | Group-Object { $_.GetAttribute('bounds') })
        if ($locations.Count -gt 0) {
            $states = @($locations[0].Group | ForEach-Object { $_.GetAttribute('checked') } | Sort-Object -Unique)
            if ($locations.Count -ne 1 -or $states.Count -ne 1) { throw "Android expuso más de un estado o lugar para la casilla ($Label)." }
            return $locations[0].Group[0]
        }

        # WebView puede exponer la casilla HTML por clase y rótulo, con checked=false fijo.
        # En ese caso solo tocar una casilla inequívoca dentro del diálogo visible.
        $fallback = @(
            foreach ($node in $nodes) {
                if ($node.GetAttribute('class') -cne 'android.widget.CheckBox' -or
                    $node.GetAttribute('enabled') -cne 'true' -or $node.GetAttribute('checkable') -cne 'false' -or
                    ((Get-UiLabel $node) -cne $Label -and ($node.GetAttribute('content-desc') -replace '\s+', ' ').Trim() -cne $Label)) { continue }
                $dialog = $node.SelectSingleNode('ancestor::node[@class="android.app.Dialog"][1]')
                if ($null -eq $dialog -or $dialog.GetAttribute('package') -cne $packageId -or
                    (Get-UiLabel $dialog) -cne 'Mis recordatorios') { continue }
                $box = Get-UiBounds $node
                $area = Get-UiBounds $dialog
                if ($null -ne $box -and $null -ne $area -and
                    $box.CenterX -ge $area.Left -and $box.CenterX -lt $area.Right -and
                    $box.CenterY -ge $area.Top -and $box.CenterY -lt $area.Bottom) { $node }
            }
        )
        if ($fallback.Count -gt 1) { throw "Android expuso más de una casilla sin estado para el rótulo ($Label)." }
        if ($fallback.Count -eq 1) { $fallback[0] }
    }

    function Get-ReminderTreeDiagnostic($Tree, [string]$Label) {
        $markers = @('Mis recordatorios', 'Cerrar', $Label, 'Entrenamiento', 'Cierre semanal',
            'Guardar avisos', 'Próximos avisos guardados', 'Tu semana está lista')
        $rows = @(
            foreach ($node in $Tree.SelectNodes('//node')) {
                if ($node.GetAttribute('package') -cne $packageId) { continue }
                $name = Get-UiLabel $node
                $description = $node.GetAttribute('content-desc')
                $marker = $markers | Where-Object {
                    $name.IndexOf($_, [StringComparison]::OrdinalIgnoreCase) -ge 0 -or
                        $description.IndexOf($_, [StringComparison]::OrdinalIgnoreCase) -ge 0
                } | Select-Object -First 1
                $class = $node.GetAttribute('class')
                $checkable = $node.GetAttribute('checkable') -ceq 'true'
                if (!$marker -and !$checkable -and $class -cnotmatch '\.(CheckBox|CompoundButton|Switch)$') { continue }
                if (!$marker) { $marker = 'control sin rótulo conocido' }
                if ($class -cnotmatch '^android\.(?:view|widget|webkit|app)\.[A-Za-z]+$') { $class = 'otra' }
                $parentClass = if ($node.ParentNode -is [System.Xml.XmlElement]) { $node.ParentNode.GetAttribute('class') } else { '' }
                if ($parentClass -cnotmatch '^android\.(?:view|widget|webkit|app)\.[A-Za-z]+$') { $parentClass = 'otra' }
                $bounds = Get-UiBounds $node
                $position = if ($null -ne $bounds) { "$($bounds.Left),$($bounds.Top),$($bounds.Right),$($bounds.Bottom)" } else { 'sin área' }
                $checked = $node.GetAttribute('checked')
                if ($checked -cnotin 'true','false') { $checked = 'ausente' }
                $enabled = $node.GetAttribute('enabled') -ceq 'true'
                "$marker clase=$class padre=$parentClass bounds=$position checkable=$checkable checked=$checked enabled=$enabled"
            }
        )
        $selected = @($rows | Select-Object -Unique -First 12)
        if (!$selected.Count) { return 'sin controles identificables del panel de avisos' }
        $selected -join ' | '
    }

    function Get-ReminderCheckbox([string]$Label) {
        $first = $null
        for ($attempt = 0; $attempt -lt 6; $attempt++) {
            $tree = Get-EmulatorScreen
            try { $checkbox = Resolve-ReminderCheckbox $tree $Label }
            catch { throw "$($_.Exception.Message) Captura: $(Get-ReminderTreeDiagnostic $tree $Label)." }
            if ($null -ne $checkbox) { return $checkbox }
            if ($attempt -eq 0) { $first = Get-ReminderTreeDiagnostic $tree $Label }
            $viewport = Get-UiBounds ($tree.SelectSingleNode('/hierarchy/node'))
            if ($null -ne $viewport -and $attempt -lt 5) {
                $height = $viewport.Bottom - $viewport.Top
                $from = $viewport.Top + [int]($height * 0.30)
                $to = $viewport.Top + [int]($height * 0.72)
                $null = Invoke-EmulatorAdb @('shell','input','swipe',"$($viewport.CenterX)","$from","$($viewport.CenterX)","$to",'350')
            }
        }
        $last = Get-ReminderTreeDiagnostic $tree $Label
        $captureSummary = if ($last -ceq $first) { $last } else { "$first → $last" }
        throw "Android no expuso una casilla accesible asociada al rótulo ($Label). Capturas: $captureSummary."
    }

    function Get-ReminderScope($Tree, [switch]$InDialog) {
        $root = $Tree.SelectSingleNode('/hierarchy/node')
        $viewport = Get-UiBounds $root
        if ($null -eq $viewport) { return }
        if (!$InDialog) { return [pscustomobject]@{ Node = $root; Area = $viewport } }

        $dialogs = @($root.SelectNodes('.//node[@class="android.app.Dialog"]') | Where-Object {
            $_.GetAttribute('package') -ceq $packageId -and $_.GetAttribute('enabled') -ceq 'true' -and
            (Get-UiLabel $_) -ceq 'Mis recordatorios' -and $null -ne (Get-UiBounds $_)
        })
        if ($dialogs.Count -gt 1) { throw 'Android expuso más de un diálogo de recordatorios con área.' }
        if (!$dialogs.Count) { return }
        $bounds = Get-UiBounds $dialogs[0]
        $area = [pscustomobject]@{
            Left = [Math]::Max($viewport.Left, $bounds.Left)
            Top = [Math]::Max($viewport.Top, $bounds.Top)
            Right = [Math]::Min($viewport.Right, $bounds.Right)
            Bottom = [Math]::Min($viewport.Bottom, $bounds.Bottom)
        }
        if ($area.Right -gt $area.Left -and $area.Bottom -gt $area.Top) {
            [pscustomobject]@{ Node = $dialogs[0]; Area = $area }
        }
    }

    function Resolve-ReminderControl($Scope, [string[]]$Packages, [string[]]$Label, [switch]$Announcement, [string]$ResourcePattern) {
        $area = $Scope.Area
        $matches = @(
            foreach ($node in $Scope.Node.SelectNodes('.//node[@enabled="true"]')) {
                if ($node.GetAttribute('package') -cnotin $Packages) { continue }
                $name = Get-UiLabel $node
                $description = ($node.GetAttribute('content-desc') -replace '\s+', ' ').Trim()
                if ($Announcement) {
                    if (!$name.Contains($Label[0]) -and !$description.Contains($Label[0])) { continue }
                } else {
                    if ($node.GetAttribute('class') -cne 'android.widget.Button') { continue }
                    if ($name -cnotin $Label -and $description -cnotin $Label -and
                        (!$ResourcePattern -or $node.GetAttribute('resource-id') -cnotmatch $ResourcePattern)) { continue }
                }
                if ($Scope.Node.GetAttribute('class') -cne 'android.app.Dialog' -and $Packages -ccontains $packageId -and
                    $null -ne $node.SelectSingleNode('ancestor::node[@class="android.app.Dialog"]')) { continue }
                $bounds = Get-UiBounds $node
                if ($null -ne $bounds -and $bounds.CenterX -gt $area.Left -and $bounds.CenterX -lt $area.Right -and
                    $bounds.CenterY -gt $area.Top -and $bounds.CenterY -lt $area.Bottom) { $node }
            }
        )
        $locations = @($matches | Group-Object { $_.GetAttribute('bounds') })
        if (!$Announcement -and $locations.Count -gt 1) { throw "Android expuso varios botones alcanzables con el rótulo «$($Label -join '/')»." }
        if ($locations.Count) { $locations[0].Group[0] }
    }

    function Find-ReminderControl([string[]]$Label, [string[]]$Packages = @($packageId), [switch]$InDialog,
        [ValidateSet('None','Down','Up')][string]$Scroll = 'None', [switch]$Announcement, [string]$ResourcePattern) {
        $deadline = [Diagnostics.Stopwatch]::StartNew()
        for ($attempt = 1; $attempt -le 9 -and $deadline.Elapsed.TotalSeconds -lt 20; $attempt++) {
            $tree = try { Get-EmulatorScreen } catch { $null }
            $scope = if ($null -ne $tree) { Get-ReminderScope $tree -InDialog:$InDialog }
            if ($null -ne $scope) {
                $control = Resolve-ReminderControl $scope $Packages $Label -Announcement:$Announcement -ResourcePattern $ResourcePattern
                if ($null -ne $control) { return $control }
                $area = $scope.Area
                $height = $area.Bottom - $area.Top
                if ($Scroll -cne 'None' -and $height -ge 80 -and $attempt -gt 1 -and $attempt -lt 9 -and
                    $scope.Node.GetAttribute('package') -ceq $packageId -and
                    ($InDialog -or $null -eq $scope.Node.SelectSingleNode('.//node[@class="android.app.Dialog"]'))) {
                    $x = [int](($area.Left + $area.Right) / 2)
                    $upper = $area.Top + [int]($height * 0.30)
                    $lower = $area.Top + [int]($height * 0.70)
                    $from, $to = if ($Scroll -ceq 'Down') { $lower, $upper } else { $upper, $lower }
                    $null = Invoke-EmulatorAdb @('shell','input','swipe',"$x","$from","$x","$to",'350') 6
                }
            }
            Start-Sleep -Milliseconds 300
        }
        throw "No se encontró el control visible y alcanzable «$($Label -join '/')»."
    }

    function Read-ReminderSaveScreen($Tree) {
        $scope = Get-ReminderScope $Tree -InDialog
        if ($null -eq $scope) { throw 'El diálogo de avisos se cerró antes de guardar.' }
        $area = $scope.Area
        $known = [ordered]@{
            'Cerrar' = 'cerrar'; 'Avisos con la app cerrada' = 'avisos'; 'Entrenamiento' = 'entrenamiento'
            'Cierre semanal' = 'cierre'; 'Desayuno' = 'desayuno'; 'Merienda' = 'merienda'
            'Almuerzo' = 'almuerzo'; 'Cena' = 'cena'; 'Próximos avisos guardados' = 'próximos'
        }
        $anchors = @{}
        $points = @{}
        $focused = @()
        $targets = @()
        foreach ($node in $scope.Node.SelectNodes('.//node')) {
            if ($node.GetAttribute('package') -cne $packageId) { continue }
            $name = Get-UiLabel $node
            $description = ($node.GetAttribute('content-desc') -replace '\s+', ' ').Trim()
            $bounds = Get-UiBounds $node
            if ($null -ne $bounds -and $bounds.Top -gt $area.Top + 2 -and $bounds.Bottom -lt $area.Bottom - 2) {
                $marker = if ($name -and $known.Contains($name)) { $known[$name] } elseif ($description -and $known.Contains($description)) { $known[$description] }
                if ($marker) {
                    $boundsKey = "$($bounds.Top):$($bounds.Bottom)"
                    if (!$anchors.ContainsKey($marker)) { $anchors[$marker] = @{} }
                    $anchors[$marker][$boundsKey] = $bounds.CenterY - $area.Top
                }
            }
            if ($name -cne 'Guardar avisos' -and $description -cne 'Guardar avisos') { continue }
            $button = $node.GetAttribute('class') -ceq 'android.widget.Button' -or $node.GetAttribute('clickable') -ceq 'true'
            $enabled = $node.GetAttribute('enabled') -ceq 'true'
            $hasFocus = $node.GetAttribute('focused') -ceq 'true'
            $position = if ($null -eq $bounds) { 'sin área' } else { "$($bounds.Left),$($bounds.Top),$($bounds.Right),$($bounds.Bottom)" }
            $targets += "$position habilitado=$enabled foco=$hasFocus botón=$button"
            if (!$enabled -or !$button) { continue }
            if ($hasFocus) { $focused += $node }
            if ($null -eq $bounds) { continue }
            $left = [Math]::Max($area.Left, $bounds.Left)
            $right = [Math]::Min($area.Right, $bounds.Right)
            $top = [Math]::Max($area.Top, $bounds.Top)
            $bottom = [Math]::Min($area.Bottom, $bounds.Bottom)
            if ($right - $left -le 12 -or $bottom - $top -le 12) { continue }
            $x = [int](($left + $right) / 2)
            $y = [int](($top + $bottom) / 2)
            $points["$x,$y"] = @{ X = $x; Y = $y }
        }
        $positions = [ordered]@{}
        foreach ($marker in $known.Values) {
            if ($anchors.ContainsKey($marker) -and $anchors[$marker].Count -eq 1) {
                $positions[$marker] = @($anchors[$marker].Values)[0]
            }
        }
        [pscustomobject]@{
            Area = $area; Anchors = $positions; Points = @($points.Values)
            Focused = $focused.Count; Targets = @($targets | Select-Object -Unique -First 4)
        }
    }

    function Get-ReminderScrollEvidence($Before, $After) {
        $changes = @(
            foreach ($marker in $Before.Anchors.Keys) {
                if (!$After.Anchors.Contains($marker)) { continue }
                $start = $Before.Anchors[$marker]
                $end = $After.Anchors[$marker]
                [pscustomobject]@{ Label = $marker; Start = $start; End = $end; Delta = $end - $start }
            }
        )
        $content = @($changes | Where-Object Label -CNE 'cerrar')
        $up = @($content | Where-Object Delta -LT -5).Count
        $down = @($content | Where-Object Delta -GT 5).Count
        $status = if ($up -and $down) { 'mixto' } elseif ($up) { 'hacia guardar' } elseif ($down) { 'hacia arriba' }
            elseif ($content.Count) { 'sin movimiento observado' } else { 'sin puntos comunes de contenido' }
        $positions = @($changes | Sort-Object { [Math]::Abs($_.Delta) } -Descending |
            Select-Object -First 3 | ForEach-Object { "$($_.Label)=$($_.Start)→$($_.End)" })
        [pscustomobject]@{ Status = $status; Positions = $positions -join ', ' }
    }

    function Save-ReminderPreferences {
        $lanes = @(0.72, 0.33, 0.58, 0.72, 0.33, 0.58, 0.72, 0.33)
        $history = [Collections.Generic.List[string]]::new()
        $screen = Read-ReminderSaveScreen (Get-EmulatorScreen)
        $deadline = [Diagnostics.Stopwatch]::StartNew()
        $still = 0
        for ($attempt = 0; ; $attempt++) {
            $area = $screen.Area
            $dialog = "$($area.Left),$($area.Top),$($area.Right),$($area.Bottom)"
            $targets = if ($screen.Targets.Count) { $screen.Targets -join ' | ' } else { 'ausente' }
            $trace = $history -join ' / '
            if ($screen.Points.Count -gt 1 -or $screen.Focused -gt 1) {
                throw "Guardar avisos es ambiguo. Diálogo=$dialog. Puntos=$($screen.Points.Count). Guardar=$targets. Gestos: $trace."
            }
            if ($screen.Points.Count -eq 1) {
                $point = $screen.Points[0]
                $null = Invoke-EmulatorAdb @('shell','input','tap',"$($point.X)","$($point.Y)") 6
                if ($history.Count) { Write-Host "Guardar avisos visible. Diálogo=$dialog. Gestos: $trace." }
                return
            }
            # No buscar foco mediante Tab. Enter solo si ya se observa en el
            # único Guardar avisos, habilitado y dentro del diálogo correcto.
            if ($screen.Focused -eq 1) {
                $null = Invoke-EmulatorAdb @('shell','input','keyevent','KEYCODE_ENTER') 6
                Write-Host 'Avisos nativos: se confirmó el foco de Guardar avisos antes de pulsar Enter.'
                return
            }
            $width = $area.Right - $area.Left
            $height = $area.Bottom - $area.Top
            if ($attempt -ge $lanes.Count -or $deadline.Elapsed.TotalSeconds -ge 22 -or $still -ge 3 -or
                $width -lt 80 -or $height -lt 100) {
                Write-Host "UI Automator no encontró un punto para Guardar avisos. Diálogo=$dialog. Guardar=$targets. Gestos: $trace."
                & node "$PSScriptRoot/fixtures/android-reminders/save-cdp.mjs" $Adb $Serial
                if ($LASTEXITCODE -ne 0) { throw 'El fallback CDP no confirmó la activación de Guardar avisos.' }
                return
            }
            # Variar la franja horizontal para evitar casillas o elementos que
            # intercepten el desplazamiento. Empezar siempre dentro del diálogo.
            $x = $area.Left + [int]($width * $lanes[$attempt])
            $from = $area.Top + [int]($height * 0.76)
            $to = $area.Top + [int]($height * 0.59)
            $null = Invoke-EmulatorAdb @('shell','input','swipe',"$x","$from","$x","$to",'380') 6
            Start-Sleep -Milliseconds 300
            $after = Read-ReminderSaveScreen (Get-EmulatorScreen)
            $motion = Get-ReminderScrollEvidence $screen $after
            $still = if ($motion.Status -ceq 'sin movimiento observado') { $still + 1 } else { 0 }
            $nextArea = $after.Area
            $nextDialog = "$($nextArea.Left),$($nextArea.Top),$($nextArea.Right),$($nextArea.Bottom)"
            $shift = if ($nextDialog -cne $dialog) { " diálogo=$dialog→$nextDialog" } else { '' }
            $history.Add("$x,$from→$to $($motion.Status) [$($motion.Positions)]$shift")
            $screen = $after
        }
    }

    function Test-NotificationGrant {
        Get-NotificationGrant (Invoke-EmulatorAdb @('shell','dumpsys','package',$packageId) 8)
    }

    function Assert-ReminderCheckboxState($Checkbox, [bool]$Expected, [string]$Failure) {
        if ($Checkbox.GetAttribute('checkable') -ceq 'true' -and
            ($Checkbox.GetAttribute('checked') -ceq 'true') -ne $Expected) { throw $Failure }
    }

    function Assert-ReminderPreference([string]$Field, [bool]$Expected) {
        $expectation = if ($Expected) { 'on' } else { 'off' }
        & node "$PSScriptRoot/fixtures/android-reminders/save-cdp.mjs" $Adb $Serial $Field $expectation
        if ($LASTEXITCODE -ne 0) { throw "CDP no confirmó el estado de avisos ($Field=$expectation)." }
    }

    function Get-ReminderAlarmState {
        $active = Get-ActiveReminderAlarms (Invoke-EmulatorAdb @('shell','dumpsys','alarm') 10) $packageId $appUid
        $intents = ''
        if ($active.Records.Count) {
            try { $intents = Invoke-EmulatorAdb @('shell','dumpsys','activity','-a','intents',$packageId) 10 }
            catch { } # Sin correlación, la espera debe tratar la muestra como incompleta.
        }
        Classify-ReminderAlarms $active $intents $packageId $appUid
    }

    function Wait-ReminderAlarmState([bool]$Present, [switch]$ConfirmAfterReload, [string[]]$Original = @(), [switch]$OnlyOriginal) {
        if ($OnlyOriginal -and ($Present -or !$Original.Count -or $ConfirmAfterReload)) {
            throw 'El cotejo individual solo admite comprobar la retirada de avisos conocidos.'
        }
        $deadline = [Diagnostics.Stopwatch]::StartNew()
        $stable = [Diagnostics.Stopwatch]::new()
        $previousDiagnostic = ''
        do {
            $state = Get-ReminderAlarmState
            $same = @($state.Reminders | Where-Object { $_ -cin $Original }).Count
            $diagnostic = "completa=$($state.Complete), UID=$($state.UidCount), candidatas=$($state.Candidates), avisos=$($state.Reminders.Count), ajenas=$($state.Other), coinciden con la activación=$same"
            if ($diagnostic -cne $previousDiagnostic) {
                Write-Host "Muestra AlarmManager: $diagnostic."
                $previousDiagnostic = $diagnostic
            }
            if ($state.Complete -and $Present -and $state.Reminders.Count -gt 0) { return $state }
            $remaining = if ($OnlyOriginal) { $same } else { $state.Reminders.Count }
            if ($state.Complete -and !$Present -and $remaining -eq 0) {
                if (!$stable.IsRunning) { $stable.Start() }
                if (!$ConfirmAfterReload -or $stable.Elapsed.TotalSeconds -ge 3) { return $state }
            } else {
                $stable.Reset()
                if ($ConfirmAfterReload -and $state.Complete -and $state.Reminders.Count -gt 0) {
                    throw "HomeGym volvió a programar avisos del publicador después de reabrir. $diagnostic."
                }
            }
            Start-Sleep -Milliseconds 500
        } while ($deadline.Elapsed.TotalSeconds -lt 18)
        if (!$state.Complete) { throw "Lectura de AlarmManager inconclusa. $diagnostic." }
        throw "AlarmManager no confirmó durante el plazo el estado esperado ($Present). $diagnostic."
    }

    function Accept-NotificationDialog {
        $controllers = @('com.android.permissioncontroller','com.google.android.permissioncontroller')
        Send-UiTap (Find-ReminderControl @('Permitir','Allow') -Packages $controllers -ResourcePattern ':id/permission_allow_button$')
    }

    function Test-PostedReminder([int]$Id) {
        Read-PostedReminder (Invoke-EmulatorAdb @('shell','dumpsys','notification','--noredact','--package',$packageId) 10) $packageId $appUid $Id
    }

    function Test-SuppressedReminder([int]$Id) {
        $logs = Invoke-EmulatorAdb @('logcat','-d','-s','HomeGymQuietHours:I','*:S') 8
        $logs -cmatch "(?m)HomeGymQuietHours\s*:\s*Scheduled reminder suppressed \($Id\)\r?$"
    }

    function Enter-ReminderBackground {
        $null = Invoke-EmulatorAdb @('shell','input','keyevent','KEYCODE_HOME') 5
        $deadline = [Diagnostics.Stopwatch]::StartNew()
        do {
            $foreground = Get-FixtureForeground
            if ($foreground.State -ceq 'resumed' -and $foreground.Package -cne $packageId) { return $foreground.Package }
            Start-Sleep -Milliseconds 250
        } while ($deadline.Elapsed.TotalSeconds -lt 6)
        throw 'No se pudo confirmar que HomeGym quedó en segundo plano.'
    }

    function Get-ReminderClock {
        $epoch = Invoke-EmulatorAdb @('shell','date','+%s') 4
        if ($epoch -notmatch '^\d{10}$') { throw 'Android no informó la hora de referencia.' }
        [long]$epoch * 1000
    }

    function Select-SundayReminder([string[]]$Reminders) {
        $matching = @(
            foreach ($reminder in $Reminders) {
                if ($reminder -cnotmatch '^41\d{3}:(\d{10})000$') { throw 'AlarmManager no informó una hora exacta de prueba.' }
                $seconds = $Matches[1]
                $local = Invoke-EmulatorAdb @('shell','date','-d',"@$seconds",'+%u-%H%M') 4
                if ($local -cnotmatch '^[1-7]-(?:[01]\d|2[0-3])[0-5]\d$') { throw 'Android no pudo convertir la hora de un aviso.' }
                if ($local -ceq '7-1700') { $reminder }
            }
        )
        if ($matching.Count -ne 1) { throw 'La programación debe contener un solo aviso de domingo a las 17:00.' }
        return $matching[0]
    }

    function Assert-NormalClockReminderDelivery {
        $network = Invoke-EmulatorAdb @('shell','dumpsys','connectivity') 8
        if ($network -notmatch '(?m)^[ \t]*Active default network: none\r?$') { throw 'El AVD debe estar sin red predeterminada.' }
        $output = & node "$PSScriptRoot/fixtures/android-reminders/schedule-normal.mjs" $Adb $Serial
        if ($LASTEXITCODE -ne 0) { throw 'Falló la programación con reloj normal.' }
        $plan = $output | ConvertFrom-Json
        if ($plan.id -ne 41997 -or "$($plan.when)" -notmatch '^\d{13}$') { throw 'La alarma no devolvió el ID y la hora previstos.' }
        $reminder = "$($plan.id):$($plan.when)"
        $pending = Wait-ReminderAlarmState $true
        if ($pending.Reminders.Count -ne 1 -or $pending.Reminders[0] -cne $reminder -or (Test-PostedReminder $plan.id)) {
            throw 'La alarma debe estar pendiente y aún no publicada.'
        }
        $launcher = Enter-ReminderBackground
        $elapsed = [Diagnostics.Stopwatch]::StartNew()
        $before = Get-ReminderClock
        if ($plan.when - $before -lt 15000 -or $plan.when - $before -gt 90000) {
            throw 'La alarma quedó fuera de la ventana futura del ensayo.'
        }
        do {
            $foreground = Get-FixtureForeground
            if ($foreground.State -cne 'resumed' -or $foreground.Package -cne $launcher) {
                throw 'El lanzador dejó de estar en primer plano durante la espera.'
            }
            $posted = Test-PostedReminder $plan.id
            $now = Get-ReminderClock
            if ([Math]::Abs(($now - $before) - $elapsed.ElapsedMilliseconds) -gt 8000) {
                throw 'El reloj de Android dejó de avanzar al ritmo de la prueba.'
            }
            if ($posted) {
                if ($now + 999 -lt $plan.when) { throw 'Android publicó el aviso antes de la hora prevista.' }
                $null = Wait-ReminderAlarmState $false -Original @($reminder)
                Write-Host 'Reloj normal: Android entregó el aviso inexacto en segundo plano con contenido genérico.'
                return
            }
            Start-Sleep -Seconds 3
        } while ($elapsed.Elapsed.TotalMinutes -lt 5)
        $last = Get-ReminderAlarmState
        throw "Android no confirmó la entrega con reloj normal en el plazo del AVD. Muestra completa=$($last.Complete), alarma pendiente=$($reminder -cin $last.Reminders)."
    }

    function Assert-FixtureReminderDelivery([string]$Reminder, [int]$SuppressedId = 0) {
        if ($Reminder -notmatch '^(41\d{3}):(\d{13})$') { throw 'El aviso de entrega no tiene ID y fecha confirmados.' }
        $id = [int]$Matches[1]
        $when = [long]$Matches[2]
        $before = Get-ReminderClock
        if ($when -le $before -or $when - $before -gt [TimeSpan]::FromDays(8).TotalMilliseconds) {
            throw 'El horario de entrega está fuera de la semana del ensayo.'
        }
        $autoTime = Invoke-EmulatorAdb @('shell','settings','get','global','auto_time') 4
        if ($autoTime -cnotin '0','1') { throw 'No se pudo comprobar la configuración de hora del AVD.' }
        $network = Invoke-EmulatorAdb @('shell','dumpsys','connectivity') 8
        if ($network -notmatch '(?m)^[ \t]*Active default network: none\r?$') { throw 'La entrega de ensayo requiere un AVD sin red predeterminada.' }
        if (Test-PostedReminder $id) { throw 'El aviso ya estaba publicado antes de su hora.' }
        if ($SuppressedId -and ((Test-PostedReminder $SuppressedId) -or (Test-SuppressedReminder $SuppressedId))) {
            throw 'El ensayo de silencio necesita un aviso sin evidencia anterior.'
        }
        $null = Enter-ReminderBackground

        $elapsed = [Diagnostics.Stopwatch]::StartNew()
        try {
            $null = Invoke-EmulatorAdb @('shell','settings','put','global','auto_time','0') 4
            # Avanzar el reloj del AVD más allá de la ventana de una alarma
            # inexacta. El publicador debe ejecutarse por la alarma de Android.
            $target = $when + 65 * 60 * 1000
            $null = Invoke-EmulatorAdb @('shell','cmd','alarm','set-time',[string]$target) 5
            $observed = Invoke-EmulatorAdb @('shell','date','+%s') 4
            if ($observed -notmatch '^\d{10}$' -or [Math]::Abs([long]$observed * 1000 - $target) -gt 10000) {
                throw 'El AVD no adelantó el reloj del ensayo.'
            }
            $wait = [Diagnostics.Stopwatch]::StartNew()
            do {
                if ($SuppressedId -and (Test-PostedReminder $SuppressedId)) {
                    throw 'Android publicó la alarma que llegó durante el intervalo de silencio.'
                }
                if ((Test-PostedReminder $id) -and (!$SuppressedId -or (Test-SuppressedReminder $SuppressedId))) {
                    $null = Wait-ReminderAlarmState $false -Original @($Reminder) -OnlyOriginal:(!$SuppressedId)
                    if ($SuppressedId) {
                        if (Test-PostedReminder $SuppressedId) { throw 'La alarma silenciada apareció activa después de suprimirla.' }
                        Write-Host 'Horas de silencio: Android despachó ambas alarmas. HomeGym publicó el control y suprimió la que llegó durante el silencio.'
                    } else { Write-Host 'Android entregó el aviso dominical en segundo plano con contenido genérico.' }
                    return
                }
                Start-Sleep -Milliseconds 500
            } while ($wait.Elapsed.TotalSeconds -lt 30)
            $lastAlarms = Get-ReminderAlarmState
            $stillPending = @($lastAlarms.Reminders | Where-Object { $_ -ceq $Reminder }).Count
            $keys = Invoke-EmulatorAdb @('shell','cmd','notification','list') 5
            $keyPattern = '(?m)^0\|' + [regex]::Escape($packageId) + "\|$id\|[^|\r\n]*\|$appUid(?:\|[^\r\n]*)?\r?$"
            $activeKeys = [regex]::Matches($keys, $keyPattern).Count
            Write-Host "Sonda de entrega: muestra completa=$($lastAlarms.Complete), alarma original pendiente=$stillPending, claves activas coincidentes=$activeKeys."
            throw 'Android no confirmó la entrega de la alarma del ensayo.'
        } finally {
            try {
                $restored = $before + $elapsed.ElapsedMilliseconds
                $null = Invoke-EmulatorAdb @('shell','cmd','alarm','set-time',[string]$restored) 5
            } finally {
                $null = Invoke-EmulatorAdb @('shell','settings','put','global','auto_time',$autoTime) 4
            }
        }
    }

    function Assert-FixtureQuietHoursDelivery {
        $output = & node "$PSScriptRoot/fixtures/android-reminders/schedule-quiet-hours.mjs" $Adb $Serial
        if ($LASTEXITCODE -ne 0) { throw 'Falló la programación de las dos alarmas del ensayo de silencio.' }
        $pair = $output | ConvertFrom-Json
        if ($pair.control -ne 41998 -or $pair.silent -ne 41999 -or "$($pair.when)" -notmatch '^\d{13}$') {
            throw 'El ensayo no devolvió los dos IDs y la hora previstos.'
        }
        $control = "$($pair.control):$($pair.when)"
        $silent = "$($pair.silent):$($pair.when)"
        $pending = Wait-ReminderAlarmState $true
        if ($pending.Reminders.Count -ne 2 -or $control -cnotin $pending.Reminders -or $silent -cnotin $pending.Reminders) {
            throw 'AlarmManager no confirmó ambas alarmas para la misma hora.'
        }
        Assert-FixtureReminderDelivery $control $pair.silent
        Start-FixtureApp
        $deadline = [Diagnostics.Stopwatch]::StartNew()
        while (Test-PostedReminder $pair.control) {
            if ($deadline.Elapsed.TotalSeconds -ge 12) { throw 'La notificación de control permaneció activa al regresar.' }
            Start-Sleep -Milliseconds 400
        }
    }

    $phase = 'verificar AVD, permiso inicial y cola vacía'
    try {
        if ((Invoke-EmulatorAdb @('shell','getprop','ro.kernel.qemu') 4) -cne '1' -or
            (Invoke-EmulatorAdb @('shell','getprop','ro.build.version.sdk') 4) -cne '36' -or
            (Invoke-EmulatorAdb @('shell','am','get-current-user') 4) -cne '0') {
            throw 'El ensayo de avisos requiere Android API 36 en un AVD desechable con el usuario 0.'
        }
        $packages = Invoke-EmulatorAdb @('shell','pm','list','packages','-U','--user','0',$packageId) 8
        $identity = [regex]::Match($packages, ('(?m)^package:' + [regex]::Escape($packageId) + '[ \t]+uid:(1\d{4})\r?$'))
        if (!$identity.Success) { throw 'Android no informó el UID exacto de HomeGym.' }
        $appUid = [int]$identity.Groups[1].Value

        if (Test-NotificationGrant) { throw 'La APK de ensayo ya tiene permiso de notificaciones.' }
        $null = Wait-ReminderAlarmState $false
        $phase = 'entrar a Inicio'
        Send-UiTap (Find-ReminderControl 'Inicio')
        $phase = 'abrir Mis recordatorios'
        Send-UiTap (Find-ReminderControl 'Mis recordatorios' -Scroll Down)
        $phase = 'confirmar el horario del aviso dominical y activar la casilla'
        $background = 'Avisos con la app cerrada'
        $localTime = Invoke-EmulatorAdb @('shell','date','+%u-%H%M') 4
        if ($localTime -notmatch '^[1-7]-[0-2][0-9][0-5][0-9]$' -or
            ($localTime.StartsWith('7-') -and [int]$localTime.Substring(2) -ge 1658)) {
            throw 'El reloj del AVD no deja margen para el aviso dominical de las 17:00. Configura la zona al arrancar el fixture.'
        }
        $checkbox = Get-ReminderCheckbox $background
        Assert-ReminderCheckboxState $checkbox $false 'Los avisos con la app cerrada ya estaban activos.'
        Assert-ReminderPreference checkbox $false
        Send-UiTap $checkbox
        Assert-ReminderCheckboxState (Get-ReminderCheckbox $background) $true 'La casilla no se activó.'
        Assert-ReminderPreference checkbox $true
        $phase = 'guardar la activación'
        if (Test-NotificationGrant) { throw 'El permiso cambió antes de guardar la preferencia.' }
        Save-ReminderPreferences
        $phase = 'aceptar el permiso de Android'
        Accept-NotificationDialog
        $permissionDeadline = [Diagnostics.Stopwatch]::StartNew()
        do {
            $granted = Test-NotificationGrant
            if ($granted) { break }
            Start-Sleep -Milliseconds 300
        } while ($permissionDeadline.Elapsed.TotalSeconds -lt 8)
        if (!$granted) { throw 'Android no concedió el permiso tras tocar Permitir.' }
        $phase = 'verificar el guardado de la activación'
        Assert-ReminderPreference saved $true
        $phase = 'comprobar la programación en AlarmManager'
        $scheduled = Wait-ReminderAlarmState $true
        Write-Host "Avisos nativos: POST_NOTIFICATIONS concedido. Alarmas correlacionadas con TimedNotificationPublisher: $($scheduled.Reminders.Count)."

        $deliveredId = $null
        if ($ProbarEntrega) {
            $phase = 'comprobar entrega de la alarma dominical'
            $sunday = Select-SundayReminder $scheduled.Reminders
            Assert-FixtureReminderDelivery $sunday
            $deliveredId = [int]($sunday.Split(':')[0])
            Start-FixtureApp
            Send-UiTap (Find-ReminderControl 'Inicio')
        }

        $phase = 'reabrir Mis recordatorios y desactivar la casilla'
        Send-UiTap (Find-ReminderControl 'Mis recordatorios' -Scroll Down)
        $checkbox = Get-ReminderCheckbox $background
        Assert-ReminderCheckboxState $checkbox $true 'La activación guardada no se conservó.'
        Assert-ReminderPreference checkbox $true
        Send-UiTap $checkbox
        Assert-ReminderCheckboxState (Get-ReminderCheckbox $background) $false 'La casilla no se desactivó.'
        Assert-ReminderPreference checkbox $false
        $phase = 'guardar la desactivación'
        Save-ReminderPreferences
        Assert-ReminderPreference saved $false
        $phase = 'comprobar la retirada en AlarmManager'
        $null = Wait-ReminderAlarmState $false -Original $scheduled.Reminders
        if ($null -ne $deliveredId -and (Test-PostedReminder $deliveredId)) {
            throw 'Android mantuvo la notificación publicada después de desactivar los avisos.'
        }
        if (!(Test-NotificationGrant)) { throw 'Al desactivar los avisos también se perdió el permiso de Android.' }
        # La cancelación ya se comprobó con la app en ejecución. Relanzar obliga a
        # leer la preferencia guardada y permite detectar una nueva programación.
        $phase = 'relanzar HomeGym y volver a Inicio'
        Start-FixtureApp -Restart
        Send-UiTap (Find-ReminderControl 'Inicio')
        $phase = 'verificar la preferencia guardada después de relanzar'
        Assert-ReminderPreference saved $false
        $phase = 'reabrir y cerrar Mis recordatorios sin guardar'
        Send-UiTap (Find-ReminderControl 'Mis recordatorios' -Scroll Down)
        Assert-ReminderCheckboxState (Get-ReminderCheckbox $background) $false 'La desactivación guardada no se conservó.'
        Assert-ReminderPreference checkbox $false
        $null = Find-ReminderControl 'Tu semana está lista' -InDialog -Scroll Down -Announcement
        Send-UiTap (Find-ReminderControl 'Cerrar' -InDialog -Scroll Up)
        $phase = 'comprobar que las alarmas no reaparecen'
        $null = Wait-ReminderAlarmState $false -ConfirmAfterReload -Original $scheduled.Reminders
        if (!(Test-NotificationGrant)) { throw 'El permiso de Android cambió después de reabrir HomeGym.' }
        Write-Host 'Avisos nativos: alarmas retiradas, cero avisos del publicador al reabrir y permiso de Android conservado.'
        if ($ProbarEntrega) {
            $phase = 'entrega retrasada al entrar en horas de silencio'
            Assert-FixtureQuietHoursDelivery
        }
        if ($ProbarEntregaNormal) {
            $phase = 'entrega en segundo plano con el reloj normal'
            Assert-NormalClockReminderDelivery
        }
    } catch {
        throw "Ensayo de avisos ($phase). $($_.Exception.Message)"
    }
}
