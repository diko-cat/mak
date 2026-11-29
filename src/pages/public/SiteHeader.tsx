import { ArrowUpRight, LogOut, Menu, Moon, Sun } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom'
import { logout } from '../../api'
import { useSession, clearSession } from '../../store/session'
import { toggleTheme, useTheme } from '../../store/theme'
import type { Role } from '../../types'

export const siteLinks = [
  { to: '/about', label: 'О клинике' },
  { to: '/services', label: 'Услуги' },
  { to: '/doctors', label: 'Врачи' },
  { to: '/contacts', label: 'Контакты' },
]

export function roleHomePath(role: Role): string {
  return `/${role}`
}

export function SiteHeader() {
  const user = useSession()
  const theme = useTheme()
  const navigate = useNavigate()
  const { pathname } = useLocation()
  const menuRef = useRef<HTMLDetailsElement>(null)
  const [signingOut, setSigningOut] = useState(false)
  const [error, setError] = useState('')

  // Мобильное меню закрывается после любого перехода.
  useEffect(() => { menuRef.current?.removeAttribute('open') }, [pathname])

  async function signOut() {
    setSigningOut(true)
    setError('')
    try {
      await logout()
      clearSession()
      navigate('/', { state: { notice: 'Вы вышли из аккаунта.' } })
    } catch (logoutError) {
      setError(logoutError instanceof Error ? logoutError.message : 'Не удалось выйти из аккаунта.')
    } finally {
      setSigningOut(false)
    }
  }

  return (
    <header className="site-header">
      <div className="container site-header__inner">
        <Link className="brand" to="/" aria-label="Клиника Сана — на главную">
          <span className="brand__mark"><span /></span>
          <span className="brand__text">сана<span>клиника здоровья</span></span>
        </Link>

        <nav className="site-nav" aria-label="Основная навигация">
          {siteLinks.map(({ to, label }) => <NavLink key={to} to={to}>{label}</NavLink>)}
        </nav>

        <details className="mobile-menu" ref={menuRef}>
          <summary aria-label="Открыть меню"><Menu size={19} /></summary>
          <nav aria-label="Мобильная навигация">
            {siteLinks.map(({ to, label }) => <NavLink key={to} to={to} onClick={() => menuRef.current?.removeAttribute('open')}>{label}</NavLink>)}
          </nav>
        </details>

        <div className="site-header__actions">
          <button className="theme-toggle" type="button" onClick={toggleTheme} aria-label={theme === 'light' ? 'Включить тёмную тему' : 'Включить светлую тему'}>
            {theme === 'light' ? <Moon size={18} /> : <Sun size={18} />}
          </button>
          {user ? (
            <div className="header-account">
              <Link className="button button--primary header-account__link" to={roleHomePath(user.role)}>
                Кабинет <ArrowUpRight size={15} />
              </Link>
              <button className="button button--secondary header-account__link" type="button" onClick={() => void signOut()} disabled={signingOut}>
                <LogOut size={15} />{signingOut ? 'Выходим…' : 'Выйти'}
              </button>
            </div>
          ) : <Link className="button button--primary header-account__link" to="/login">Войти</Link>}
          {error && <span className="form-message form-message--error" role="alert">{error}</span>}
        </div>
      </div>
    </header>
  )
}
