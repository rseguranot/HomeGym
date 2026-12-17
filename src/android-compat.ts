import 'core-js/modules/es.array.at.js'
import 'core-js/modules/es.array.flat.js'
import 'core-js/modules/es.array.flat-map.js'
import 'core-js/modules/es.global-this.js'
import 'core-js/modules/es.object.has-own.js'
import 'core-js/modules/es.promise.all-settled.js'
import 'core-js/modules/web.queue-microtask.js'
import 'core-js/modules/web.structured-clone.js'

if (isSecureContext && typeof crypto.randomUUID !== 'function') {
  Object.defineProperty(Crypto.prototype, 'randomUUID', {
    configurable: true,
    writable: true,
    value(this: Crypto) {
      const bytes = this.getRandomValues(new Uint8Array(16))
      bytes[6] = (bytes[6] & 0x0f) | 0x40
      bytes[8] = (bytes[8] & 0x3f) | 0x80
      const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')
      return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-')
    },
  })
}
