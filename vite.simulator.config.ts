import { defineConfig, mergeConfig } from 'vite'
import { homeGymConfig } from './vite.config'

export default defineConfig(({ mode }) => {
  if (mode !== 'lab' && mode !== 'simulator') {
    throw new Error('La configuración del simulador requiere el modo lab o simulator.')
  }
  return mergeConfig(homeGymConfig(mode === 'lab' ? 'lab' : 'demo'), {
    build: {
      outDir: mode === 'lab' ? 'private/lab' : 'private/sim-tests',
      rolldownOptions: { input: ['index.html', 'simulador/index.html'] },
    },
  })
})
