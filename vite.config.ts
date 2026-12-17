import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import pkg from './package.json' with { type:'json' }
export default defineConfig({
  plugins: [react()],
  define: { __VERSION__: JSON.stringify(pkg.version) },
  test: { include: ['tests/**/*.test.{ts,tsx}'] },
  build: {target: ['es2020','safari16']},
})
