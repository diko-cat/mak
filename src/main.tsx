import React from 'react'
import ReactDOM from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import { ChatWidget } from './components/ChatWidget'
import { AppRoutes } from './routes/AppRoutes'
import { SiteFooter } from './pages/public/SiteFooter'
import { SiteHeader } from './pages/public/SiteHeader'
import { getCurrentSession } from './api'
import { clearSession, setSession } from './store/session'
import './styles.css'

const root = ReactDOM.createRoot(document.getElementById('root')!)

root.render(<main className="container loading-note" role="status">Подключаемся к системе…</main>)

async function startApp() {
  try {
    const user = await getCurrentSession()
    if (user) setSession(user)
  } catch {
    clearSession()
  }

  root.render(
    <React.StrictMode>
      <BrowserRouter>
        <div className="flex min-h-screen flex-col">
          <SiteHeader />
          <AppRoutes />
          <SiteFooter />
          <ChatWidget />
        </div>
      </BrowserRouter>
    </React.StrictMode>,
  )
}

void startApp()
