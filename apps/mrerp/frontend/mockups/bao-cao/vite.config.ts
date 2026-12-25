// LOCAL PREVIEW ONLY (25/12/2026): Báo cáo mới, made-up people. Not deployed.
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import path from 'node:path'
export default defineConfig({
  root: path.resolve(__dirname, '../..'),
  plugins: [react(), tailwindcss(), {
    name: 'report-mockup', enforce: 'pre',
    transform(code, id) { // opens straight on the screen the mock bar chose, also as a file:// page
      if (!id.split(path.sep).join('/').endsWith('/src/App.tsx')) return
      const a = "(() => { const view = new URLSearchParams("
      if (!code.includes(a)) throw new Error('App.tsx changed: update the mockup transform')
      return code.replace(a, "(() => { if ((window as any).__tab) return (window as any).__tab; const view = new URLSearchParams(")
    },
  }],
})
