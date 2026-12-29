import React from 'react'
import ReactDOM from 'react-dom/client'
import { QueryClientProvider } from '@tanstack/react-query'
import App from './app/App'
import { queryClient } from './lib/queryClient'
import { reloadForStaleBuild } from './lib/staleBuild'
import '@fontsource-variable/fraunces'
import '@fontsource-variable/inter'
import './styles/frame.css'

window.addEventListener('vite:preloadError', (event) => {
  if (reloadForStaleBuild()) event.preventDefault()
})

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <QueryClientProvider client={queryClient}>
      <App />
    </QueryClientProvider>
  </React.StrictMode>,
)
