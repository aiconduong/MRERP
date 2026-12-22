import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import { Careers } from './recruitment/Careers'
import './App.css'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {/^\/careers(?:\/|$)/.test(window.location.pathname) ? <Careers /> : <App />}
  </StrictMode>,
)
import './hr-demo.css'
// UI overhaul phase 1 (02/12/2026): the light theme loads last so it wins over module styles.
import './theme/clean.css'
// ADR-0135 (04/12/2026): the ERP menu and Bảng tin page after the "Bảng điểm" mockup; loads after the theme.
import './theme/shell.css'
import './theme/winter.css'
// Dreams + Tailwind UI (user 05/12/2026 "Đưa lên VPS", licensed template): Tailwind tokens/utilities, then the frame overrides.
import './theme/tailwind.css'
import './theme/dreams-shell.css'
import './theme/dreams-skin.css'
// User 16/12/2026: Giao diện Basic / Invenza / Nexora and the colours, chosen at the gear (theme/appearance.ts).
import './theme/skins.css'
import './theme/appearance'
