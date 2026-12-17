# Cargar desde probar-actualizacion-emulador.ps1 tras verificar la migración y el plan ficticio.
function Invoke-FixtureReminders {
    function Get-NotificationGrant([string]$Report) {
        $user = [regex]::Match($Report, '(?ms)^[ \t]*User 0:[^\r\n]*\r?\n(.*?)(?=^[ \t]*User \d+:|\z)')
        $grant = [regex]::Match($user.Groups[1].Value, '(?m)^[ \t]*android\.permission\.POST_NOTIFICATIONS:[ \t]+granted=(true|false)\b')
        if (!$grant.Success) { throw 'Android no informó POST_NOTIFICATIONS para el usuario 0.' }
        $grant.Groups[1].Value -ceq 'true'
    }

    function Get-ActiveReminderAlarms([string]$Report, [string]$Package, [int]$AppUid) {
        # AOSP 16: LazyAlarmStore.dump imprime solo su cola activa. AlarmManagerService
        # imprime por separado las alarmas bloqueadas, el historial y los conteos por UID.
        $store = [regex]::Match($Report, '(?ms)^([ \t]*)\d+ pending alarms:[ \t]*\r?\n(.*?)(?=^[ \t]*Pending user blocked background alarms:|\z)')
        $counts = [regex]::Match($Report, '(?m)^[ \t]*Pending alarms per uid: \[([^\r\n]*)\]')
        if (!$counts.Success -or $Report -notmatch '(?m)^[ \t]*Pending user blocked background alarms:') {
            throw 'AlarmManager no presentó el formato esperado de Android 16.'
        }
        $uidLabel = 'u0a' + ($AppUid - 10000)
        $uidPattern = '(?:^|,\s*)(?:' + [regex]::Escape($uidLabel) + '|' + $AppUid + '):(\d+)(?:,|$)'
        $uidCount = [int][regex]::Match($counts.Groups[1].Value, $uidPattern).Groups[1].Value
        if (!$store.Success) { return [pscustomobject]@{ Records = @(); UidCount = $uidCount } }

        $packagePattern = [regex]::Escape($Package)
        $blocks = [regex]::Matches($store.Groups[2].Value, '(?ms)^[ \t]*[^:\r\n]+ #\d+: Alarm\{[^\r\n]*\}[ \t]*\r?$(.*?)(?=^[ \t]*[^:\r\n]+ #\d+: Alarm\{|\z)')
        $records = @(
            foreach ($block in $blocks) {
                if ($block.Value -notmatch ('(?m)Alarm\{[^\r\n]+ ' + $packagePattern + '\}[ \t]*\r?$')) { continue }
                $record = [regex]::Match($block.Groups[1].Value,
                    ('(?m)^[ \t]*operation=PendingIntent\{[^\r\n]*PendingIntentRecord\{([a-f0-9]+) ' +
                        $packagePattern + '(?:/[^\s}]+)? broadcastIntent(?:[ \t]|\})'))
                if ($record.Success) { $record.Groups[1].Value }
            }
        )
        [pscustomobject]@{ Records = $records; UidCount = $uidCount }
    }

    function Get-ReminderBroadcasts([string]$Report, [string]$Package, [int]$AppUid, [string[]]$AlarmRecords) {
        # El id de PendingIntentRecord es el mismo en ambos dumps. El dump detallado
        # del ActivityManager puede mostrar UID, requestCode y destino del Intent.
        $blocks = [regex]::Matches($Report, '(?ms)^[ \t]*#\d+: PendingIntentRecord\{([a-f0-9]+) [^\r\n]+\}\r?$(.*?)(?=^[ \t]*#\d+: PendingIntentRecord\{|\z)')
        foreach ($block in $blocks) {
            if ($block.Groups[1].Value -cnotin $AlarmRecords) { continue }
            $detail = $block.Groups[2].Value
            if ($detail -notmatch "(?m)^[ \t]*uid=$AppUid\b") { continue }
            $code = [regex]::Match($detail, '\brequestCode=(41\d{3})\b')
            $component = 'cmp=' + [regex]::Escape($Package) +
                '/(?:\.|com\.capacitorjs\.plugins\.localnotifications\.)TimedNotificationPublisher\b'
            if ($code.Success -and $detail -match ('(?m)^[ \t]*requestIntent=[^\r\n]*\b' + $component)) {
                $block.Groups[1].Value
            }
        }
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

    function Save-ReminderPreferences {
        $label = 'Guardar avisos'
        try {
            Send-UiTap (Find-ReminderControl $label -InDialog -Scroll Down)
            return
        } catch {
            if ($_.Exception.Message -cne "No se encontró el control visible y alcanzable «$label».") { throw }
        }

        # WebView puede exponer un botón en el formulario sin un área tocable.
        # Solo activar con Enter si el diálogo confirma el foco del botón exacto.
        for ($attempt = 0; $attempt -le 18; $attempt++) {
            $tree = Get-EmulatorScreen
            $scope = Get-ReminderScope $tree -InDialog
            if ($null -eq $scope) { throw 'El diálogo de avisos se cerró antes de guardar.' }
            $focused = @($scope.Node.SelectNodes('.//node[@focused="true"]') | Where-Object {
                $_.GetAttribute('package') -ceq $packageId
            })
            if ($focused.Count -eq 1 -and $focused[0].GetAttribute('class') -ceq 'android.widget.Button' -and
                $focused[0].GetAttribute('enabled') -ceq 'true' -and (Get-UiLabel $focused[0]) -ceq $label) {
                $null = Invoke-EmulatorAdb @('shell','input','keyevent','KEYCODE_ENTER') 6
                Write-Host 'Avisos nativos: se confirmó el foco de Guardar avisos antes de pulsar Enter.'
                return
            }
            if ($attempt -lt 18) { $null = Invoke-EmulatorAdb @('shell','input','keyevent','KEYCODE_TAB') 6 }
        }
        throw "No se encontró «$label» con foco. Captura: $(Get-ReminderTreeDiagnostic $tree $label)."
    }

    function Test-NotificationGrant {
        Get-NotificationGrant (Invoke-EmulatorAdb @('shell','dumpsys','package',$packageId) 8)
    }

    function Assert-ReminderCheckboxState($Checkbox, [bool]$Expected, [string]$Failure) {
        if ($Checkbox.GetAttribute('checkable') -ceq 'true' -and
            ($Checkbox.GetAttribute('checked') -ceq 'true') -ne $Expected) { throw $Failure }
    }

    function Get-ReminderAlarmState {
        Get-ActiveReminderAlarms (Invoke-EmulatorAdb @('shell','dumpsys','alarm') 10) $packageId $appUid
    }

    function Wait-ReminderAlarmState([bool]$Present, [switch]$ConfirmAfterReload) {
        $deadline = [Diagnostics.Stopwatch]::StartNew()
        do {
            $state = Get-ReminderAlarmState
            if ($Present -and $state.Records.Count -gt 0 -and $state.UidCount -ge $state.Records.Count) { return $state }
            if (!$Present -and $state.Records.Count -eq 0 -and $state.UidCount -eq 0) {
                if (!$ConfirmAfterReload -or $deadline.Elapsed.TotalSeconds -ge 3) { return $state }
            } elseif ($ConfirmAfterReload) {
                throw 'HomeGym volvió a programar alarmas después de guardar la desactivación y reabrir.'
            }
            Start-Sleep -Milliseconds 500
        } while ($deadline.Elapsed.TotalSeconds -lt 18)
        throw "AlarmManager no confirmó el estado esperado ($Present). Cola activa del paquete: $($state.Records.Count). Total para su UID: $($state.UidCount)."
    }

    function Accept-NotificationDialog {
        $controllers = @('com.android.permissioncontroller','com.google.android.permissioncontroller')
        Send-UiTap (Find-ReminderControl @('Permitir','Allow') -Packages $controllers -ResourcePattern ':id/permission_allow_button$')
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
        Send-UiTap $checkbox
        Assert-ReminderCheckboxState (Get-ReminderCheckbox $background) $true 'La casilla no se activó.'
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
        $phase = 'comprobar la programación en AlarmManager'
        $scheduled = Wait-ReminderAlarmState $true
        $broadcasts = @()
        try {
            $intents = Invoke-EmulatorAdb @('shell','dumpsys','activity','-a','intents',$packageId) 10
            $broadcasts = @(Get-ReminderBroadcasts $intents $packageId $appUid $scheduled.Records)
        } catch { }
        Write-Host "Avisos nativos: POST_NOTIFICATIONS concedido. Alarmas activas de HomeGym: $($scheduled.Records.Count). Correlaciones con TimedNotificationPublisher: $($broadcasts.Count)."

        $phase = 'reabrir Mis recordatorios y desactivar la casilla'
        Send-UiTap (Find-ReminderControl 'Mis recordatorios' -Scroll Down)
        $checkbox = Get-ReminderCheckbox $background
        Assert-ReminderCheckboxState $checkbox $true 'La activación guardada no se conservó.'
        Send-UiTap $checkbox
        Assert-ReminderCheckboxState (Get-ReminderCheckbox $background) $false 'La casilla no se desactivó.'
        $phase = 'guardar la desactivación'
        Save-ReminderPreferences
        $phase = 'comprobar la retirada en AlarmManager'
        $null = Wait-ReminderAlarmState $false
        if (!(Test-NotificationGrant)) { throw 'Al desactivar los avisos también se perdió el permiso de Android.' }
        # La cancelación ya se comprobó con la app en ejecución. Relanzar obliga a
        # leer la preferencia guardada y permite detectar una nueva programación.
        $phase = 'relanzar HomeGym y volver a Inicio'
        Start-FixtureApp -Restart
        Send-UiTap (Find-ReminderControl 'Inicio')
        $phase = 'reabrir y cerrar Mis recordatorios sin guardar'
        Send-UiTap (Find-ReminderControl 'Mis recordatorios' -Scroll Down)
        Assert-ReminderCheckboxState (Get-ReminderCheckbox $background) $false 'La desactivación guardada no se conservó.'
        $null = Find-ReminderControl 'Tu semana está lista' -InDialog -Scroll Down -Announcement
        Send-UiTap (Find-ReminderControl 'Cerrar' -InDialog -Scroll Up)
        $phase = 'comprobar que las alarmas no reaparecen'
        $null = Wait-ReminderAlarmState $false -ConfirmAfterReload
        if (!(Test-NotificationGrant)) { throw 'El permiso de Android cambió después de reabrir HomeGym.' }
        Write-Host 'Avisos nativos: alarmas retiradas, cero al reabrir y permiso de Android conservado.'
    } catch {
        throw "Ensayo de avisos ($phase). $($_.Exception.Message)"
    }
}
