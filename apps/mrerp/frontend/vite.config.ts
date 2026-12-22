import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { defineConfig } from 'vite'
import { resolve } from 'node:path'
import { staticCareers } from './static-careers.mjs'

const apiTarget = process.env.VITE_API_PROXY_TARGET ?? 'http://127.0.0.1:8000'

export default defineConfig({
  plugins: [staticCareers({
    root: process.env.MRERP_STATIC_JD_ROOT ?? resolve(import.meta.dirname, '../../../config-private/recruitment-static'),
    apiTarget,
    required: !!process.env.MRERP_STATIC_JD_ROOT,
  }), react(), tailwindcss()],
  // iPhones below iOS 16.4 ignore media queries written as (width >= 1024px), so the phone menu stayed open over the
  // page. Compiling the CSS for Safari 15 writes them as (min-width: 1024px), which every phone reads.
  build: { cssTarget: ['safari15', 'chrome100'] },
  server: {
    host: '127.0.0.1',
    port: 4173,
    fs: { deny: ['.env', '.env.*', '*.{crt,pem}', '**/.git/**', '**/recruitment-static/**'] },
    proxy: {
      '/api/v1/crm': process.env.VITE_CRM_PROXY_TARGET ?? 'http://127.0.0.1:8010',
      '/api': apiTarget,
    },
  },
})
