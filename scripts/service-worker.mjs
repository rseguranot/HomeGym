import { createHash } from 'node:crypto'
import { readFile, writeFile, readdir } from 'node:fs/promises'
const files = (await readdir('dist', { recursive: true, withFileTypes: true })).filter(
  (x) => x.isFile() && x.name !== 'sw.js',
)
const paths = files.map((x) => (x.parentPath + '/' + x.name).replaceAll('\\', '/').slice(4)).sort()
const hash = createHash('sha256')
for (const path of paths) hash.update(path).update(await readFile('dist' + path))
const cache = 'homegym-' + hash.digest('hex').slice(0, 18)
await writeFile(
  'dist/sw.js',
  `const CACHE=${JSON.stringify(cache)}, FILES=${JSON.stringify(paths)}
self.addEventListener('install',event=>event.waitUntil((async()=>{
 const cache=await caches.open(CACHE)
 await cache.addAll(FILES.map(f=>new Request(f,{cache:'reload'})))
})()))
self.addEventListener('activate',event=>event.waitUntil((async()=>{
 for(const k of await caches.keys()) if(k.startsWith('homegym-')&&k!==CACHE) await caches.delete(k)
 await self.clients.claim()
})()))
self.addEventListener('message',e=>{if(e.data==='INSTALL') e.waitUntil(self.skipWaiting())})
self.addEventListener('fetch',event=>{
 const url=new URL(event.request.url)
 if(event.request.method!=='GET'||url.origin!==self.location.origin)return
 const path=url.pathname==='/'?'/index.html':url.pathname
 if(!FILES.includes(path)) return
 event.respondWith(caches.open(CACHE).then(c=>c.match(path)).then(hit=>hit||fetch(event.request)))
})
`,
)
