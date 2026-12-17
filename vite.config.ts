import { defineConfig, type ViteUserConfig } from 'vitest/config'
import { loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import { resolve } from 'node:path'
import pkg from './package.json' with { type: 'json' }
import { buildEnvironment } from './scripts/build-target.mjs'

type Destination = 'demo' | 'lab' | 'pilot'

export function homeGymConfig(target: Destination, environment = process.env): ViteUserConfig {
  const selected = buildEnvironment(target, environment)
  return {
    envDir: false,
    envPrefix: [],
    plugins: [react(), {
      name: 'homegym-dist-reserved-for-demo',
      configResolved(config) {
        if (target !== 'demo' && resolve(config.root, config.build.outDir) === resolve(config.root, 'dist')) {
          throw new Error('La carpeta dist está reservada para HomeGym demo y Android.')
        }
      },
    }],
    define: {
      __VERSION__: JSON.stringify(pkg.version),
      __HOMEGYM_TARGET__: JSON.stringify(target),
      ...Object.fromEntries(Object.entries(selected).map(([name, value]) =>
        ['import.meta.env.' + name, JSON.stringify(value)])),
    },
    test: { include: ['tests/**/*.test.{ts,tsx}'] },
    build: { target: ['es2020', 'safari16'], outDir: target === 'pilot' ? 'private/pilot' : 'dist' },
  }
}

export default defineConfig(({ mode }) => {
  if (mode === 'pilot') return homeGymConfig('pilot', loadEnv(mode, process.cwd(), 'VITE_'))
  if (mode === 'android') {
    const config = homeGymConfig('demo')
    return {
      ...config,
      build: { ...config.build, target: 'chrome69' },
      plugins: [...(config.plugins ?? []), {
        name: 'homegym-android-webview',
        transformIndexHtml: {
          order: 'pre',
          handler: () => [{
            tag: 'script', attrs: { type: 'module', src: '/src/android-compat.ts' }, injectTo: 'body-prepend',
          }],
        },
      }],
    }
  }
  if (!['production', 'development', 'demo', 'test'].includes(mode)) {
    throw new Error('Modo inválido para el punto de entrada de HomeGym.')
  }
  return homeGymConfig('demo')
})
