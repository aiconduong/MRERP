// LOCAL ONLY: builds the mockup into one folder so pack.py can fold it into a single HTML file.
import { defineConfig, mergeConfig } from 'vite'
import base from './vite.config'
import path from 'node:path'
export default mergeConfig(base, defineConfig({
  base: './',
  build: {
    outDir: process.env.OUT_DIR!, emptyOutDir: true, assetsInlineLimit: 100_000_000, cssCodeSplit: false, modulePreload: false,
    rollupOptions: { input: path.resolve(__dirname, 'index.html'), output: { inlineDynamicImports: true } },
  },
}))
