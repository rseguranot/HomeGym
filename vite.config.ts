import { defineConfig, type ViteUserConfig } from 'vitest/config'
import { loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import { resolve } from 'node:path'
import pkg from './package.json' with { type: 'json' }
import { buildEnvironment } from './scripts/build-target.mjs'

type Destination = 'demo' | 'lab' | 'pilot'

export function homeGymConfig(target: Destination, environment = process.env): ViteUserConfig {
  const { VITE_ANDROID_UPDATE_URL, ...selected } = buildEnvironment(target, environment)
  const debugUpdates = 'https://raw.githubusercontent.com/rseguranot/HomeGym/refs/heads/codex/e1-homegym/updates/android-debug.json'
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
      'import.meta.env.VITE_ANDROID_UPDATE_URL': JSON.stringify(VITE_ANDROID_UPDATE_URL ?? (target === 'demo' ? debugUpdates : '')),
      ...Object.fromEntries(Object.entries(selected).map(([name, value]) =>
        ['import.meta.env.' + name, JSON.stringify(value)])),
    },
    test: { include: ['tests/**/*.test.{ts,tsx}'] },
    build: { target: ['es2020', 'safari16'], outDir: target === 'pilot' ? 'private/pilot' : 'dist' },
  }
}

export default defineConfig(({ mode }) => {
  if (mode === 'pilot') return homeGymConfig('pilot', loadEnv(mode, process.cwd(), 'VITE_'))
  if (mode === 'android' || mode === 'android-release') {
    const config = mode === 'android-release'
      ? homeGymConfig('demo', { ...process.env, VITE_ANDROID_UPDATE_URL: process.env.VITE_ANDROID_UPDATE_URL ?? '' })
      : homeGymConfig('demo')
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
