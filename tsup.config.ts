import { defineConfig } from 'tsup'

/**
 * Host and Client are built separately: the Host half runs under Node and keeps
 * its dependencies external, while the Client half emits the browser module the
 * Web shell loads through its module table.
 */
export default defineConfig([
  {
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
  },
  {
    outDir: 'lib',
    entry: { client: 'src/client/index.ts' },
    format: ['cjs'],
    platform: 'browser',
    target: 'es2022',
    dts: false,
    clean: false,
    sourcemap: false,
    outExtension: () => ({ js: '.js' }),
    external: ['react', 'react-dom', 'react/jsx-runtime'],
    banner: {
      js: 'window.__ModuleLoader__.load({ id: "@deepseek-ai/ouro-provider", factory: (require) => { var module = { exports: {} }; var exports = module.exports;',
    },
    footer: { js: 'return module.exports; } });' },
  },
])
