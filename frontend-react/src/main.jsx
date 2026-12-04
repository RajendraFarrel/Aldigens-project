import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.jsx'
import { ThemeProvider } from './context/ThemeContext.jsx'
import { PermissionProvider } from './context/PermissionContext.jsx'

window.addEventListener('unhandledrejection', (event) => {
  if (
    event.reason?.message?.includes(
      'A listener indicated an asynchronous response by returning true, but the message channel closed before a response was received'
    )
  ) {
    event.preventDefault()
  }
})

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <ThemeProvider>
      <PermissionProvider>
        <App />
      </PermissionProvider>
    </ThemeProvider>
  </StrictMode>,
)