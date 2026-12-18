import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const plugin = fileURLToPath(new URL('../node_modules/@capacitor/local-notifications/', import.meta.url))
const { version } = JSON.parse(await readFile(join(plugin, 'package.json'), 'utf8'))
if (version !== '8.3.1') throw new Error('Revisa la protección de avisos antes de actualizar Capacitor Local Notifications.')

const kotlin = join(plugin, 'android/src/main/kotlin/com/capacitorjs/plugins/localnotifications')
const changes = {
  'LocalNotificationManager.kt': [
    [
      '        } else {\n            try {\n                val notificationJson = JSObject(localNotification.source ?: "{}")',
      '        } else {\n            if (HomeGymQuietHours.blocks(localNotification.id, localNotification.extra as? org.json.JSONObject)) return\n            try {\n                val notificationJson = JSObject(localNotification.source ?: "{}")',
    ],
    [
      '        notificationIntent.putExtra(TimedNotificationPublisher.NOTIFICATION_KEY, notification)',
      '        notificationIntent.putExtra(TimedNotificationPublisher.NOTIFICATION_KEY, notification)\n        HomeGymQuietHours.copy(notificationIntent, requestId, request.extra as? org.json.JSONObject)',
    ],
  ],
  'TimedNotificationPublisher.kt': [
    [
      '        LocalNotificationsPlugin.fireReceived(notificationJson)\n        notificationManager.notify(id, notification)',
      '        if (!HomeGymQuietHours.blocks(id, intent)) {\n            LocalNotificationsPlugin.fireReceived(notificationJson)\n            notificationManager.notify(id, notification)\n        }',
    ],
  ],
}

const prepared = []
for (const [filename, replacements] of Object.entries(changes)) {
  const path = join(kotlin, filename)
  const original = await readFile(path, 'utf8')
  let source = original.replaceAll('\r\n', '\n')
  for (const [before, after] of replacements) {
    if (source.includes(after)) continue
    if (source.split(before).length !== 2) throw new Error('Cambió el punto de entrega de ' + filename)
    source = source.replace(before, after)
  }
  if (original.includes('\r\n')) source = source.replaceAll('\n', '\r\n')
  if (source !== original) prepared.push([path, source])
}

const policy = await readFile(new URL('../android/notification-delivery/HomeGymQuietHours.kt', import.meta.url))
await writeFile(join(kotlin, 'HomeGymQuietHours.kt'), policy)
for (const [path, source] of prepared) await writeFile(path, source)
