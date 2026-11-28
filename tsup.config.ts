import { defineConfig } from 'tsup'

export default defineConfig({
  outDir: 'lib',
  entry: {
    index: 'src/index.ts',
    contract: 'src/contract.ts',
  },
  format: ['esm'],
  dts: true,
  clean: true,
  splitting: false,
  sourcemap: true,
  target: 'es2022',
  external: ['@deepseek-ai/cordis', '@deepseek-ai/dsh-brand', 'dsh-workloom'],
})
