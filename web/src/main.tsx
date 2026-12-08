import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'

import { App } from './app/App.tsx'
import { applyStoredTheme } from './common/theme.ts'
import './styles/fonts.css'
import './styles/tokens.css'
import './styles/base.css'
import './styles/app.css'
import './styles/brand.css'
import './styles/window.css'
import './styles/palette.css'
import './styles/page.css'
import './styles/search.css'
import './styles/viewer.css'
import './styles/list.css'
import './styles/inbox.css'
import './styles/coming.css'
import './styles/checklist.css'
import './styles/person.css'
import './styles/home.css'
import './styles/person-page.css'
import './styles/area.css'
import './styles/signin.css'
import './styles/serve-warning.css'

applyStoredTheme()
const root = document.getElementById('root')
if (root === null) throw new Error('index.html has no #root')
createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
