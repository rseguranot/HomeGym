import { defineConfig, mergeConfig } from 'vite'
import base from './vite.config'

// El contenedor de escritorio se excluye de la APK y de la aplicación pública.
export default mergeConfig(
  base,
  defineConfig({
    build: { rolldownOptions: { input: ['index.html', 'simulador/index.html'] } },
  }),
)
