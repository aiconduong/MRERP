// LOCAL PREVIEW ONLY (24/12/2026): trang cá nhân (wall), made-up people. Not deployed.
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import path from 'node:path'
export default defineConfig({
  root: path.resolve(__dirname, '../..'),
  plugins: [react(), tailwindcss(), {
    name: 'wall-mockup', enforce: 'pre',
    transform(code, id) { // opens straight on the screen the mock bar chose, also as a file:// page
      const file = id.split(path.sep).join('/')
      if (file.endsWith('/src/chat/api.ts')) { if (!code.includes('(live ? 20000 : 3000)')) throw new Error('api.ts changed'); return code.replace('(live ? 20000 : 3000)', '600').replace("'EventSource' in window ? new EventSource(`${B}events/`) : null", 'null') } // news as fast as the held connection will bring it
      if (!file.endsWith('/src/App.tsx')) return
      const a = "(() => { const view = new URLSearchParams(", b = "| null>(() => tab === 'wall' && kept ?"
      if (!code.includes(a) || !code.includes(b)) throw new Error('App.tsx changed: update the mockup transform')
      return code.replace(a, "(() => { if ((window as any).__tab) return (window as any).__tab; const view = new URLSearchParams(").replace(b, "| null>(() => (window as any).__wall ? (window as any).__wall : tab === 'wall' && kept ?")
    },
  }],
})
