import '@fontsource/inter/400.css'
import '@fontsource/inter/500.css'
import '@fontsource/inter/600.css'
import '@fontsource/inter/700.css'
import '@fontsource/jetbrains-mono/400.css'
import '@fontsource/jetbrains-mono/500.css'
import './styles/theme.css'
import './styles/global.css'
import './styles/controls.css'
import './styles/layout.css'
import './styles/request.css'
import './styles/response.css'
import './styles/http-file.css'
import './styles/acp.css'
import './styles/polish.css'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { InternalError } from '@postman-studio/shared'
import { App } from './App'
import { AppProvider } from './state/store'

const container = document.getElementById('root')
if (container === null) throw new InternalError('Root element #root is missing from index.html')

createRoot(container).render(
  <StrictMode>
    <AppProvider>
      <App />
    </AppProvider>
  </StrictMode>,
)
