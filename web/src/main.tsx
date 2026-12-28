import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'

import { App } from './app/App.tsx'
import { registerUpdates } from './app/updates.ts'
import { ask as askWhoIsThere } from './app/useSession.ts'
import { applyStoredTheme } from './common/theme.ts'
import './styles/fonts.css'
import './styles/tokens.css'
import './styles/base.css'
import './styles/app.css'
import './styles/sheet.css'
import './styles/brand.css'
import './styles/window.css'
import './styles/palette.css'
import './styles/page.css'
import './styles/search.css'
import './styles/viewer.css'
import './styles/list.css'
import './styles/inbox.css'
import './styles/add.css'
import './styles/coming.css'
import './styles/checklist.css'
import './styles/card-upload.css'
import './styles/person.css'
import './styles/household.css'
import './styles/home.css'
import './styles/person-page.css'
import './styles/area.css'
import './styles/visit.css'
import './styles/signin.css'
import './styles/serve-warning.css'
import './styles/whose.css'
import './styles/reach.css'
import './styles/phone.css'
import './styles/touch.css'

applyStoredTheme()
askWhoIsThere()
// The service worker is part of the built app only: the dev server has none to register.
if (import.meta.env.PROD) void registerUpdates(navigator.serviceWorker)
const root = document.getElementById('root')
if (root === null) throw new Error('index.html has no #root')
createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
