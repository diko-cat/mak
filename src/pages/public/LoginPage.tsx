import { useState } from 'react'
import { ArrowLeft, ArrowRight, ShieldCheck, Sparkles } from 'lucide-react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { login, registerPatient } from '../../api'
import { Button } from '../../components/ui'
import { setSession } from '../../store/session'
import type { LoginCredentials, Role } from '../../types'
import { roleHomePath } from './SiteHeader'

interface LoginPageState {
  message?: string
  from?: { pathname?: string; search?: string; hash?: string }
}

function roleFromPath(pathname = ''): Role | null {
  if (pathname.startsWith('/patient')) return 'patient'
  if (pathname.startsWith('/doctor')) return 'doctor'
  if (pathname.startsWith('/admin')) return 'admin'
  return null
}

export function LoginPage() {
  const location = useLocation()
  const navigate = useNavigate()
  const state = (location.state as LoginPageState | null) ?? null
  const [mode, setMode] = useState<'login' | 'register'>('login')
  const [credentials, setCredentials] = useState<LoginCredentials>({ email: '', password: '' })
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    // Password managers/browser autofill can update the DOM without firing
    // React's onChange handler. Read the submitted controls directly so the
    // visible credentials are the ones sent to the API.
    const formData = new FormData(event.currentTarget)
    const email = String(formData.get('email') ?? '')
    const password = String(formData.get('password') ?? '')
    setLoading(true)
    setError('')
    try {
      let user
      if (mode === 'register') {
        const passwordConfirmation = String(formData.get('passwordConfirmation') ?? '')
        if (password !== passwordConfirmation) {
          setError('Пароли не совпадают.')
          return
        }
        user = await registerPatient({
          name: String(formData.get('name') ?? ''),
          email,
          phone: String(formData.get('phone') ?? ''),
          password,
        })
      } else {
        user = await login({ email, password })
      }
      setSession(user)
      const requestedPath = state?.from?.pathname
      const requestedRole = roleFromPath(requestedPath)
      const destination = requestedPath && requestedRole === user.role
        ? `${requestedPath}${state?.from?.search ?? ''}${state?.from?.hash ?? ''}`
        : user.role === 'patient' ? '/patient' : roleHomePath(user.role)
      navigate(destination, { replace: true, state: null })
    } catch (loginError) {
      setError(loginError instanceof Error ? loginError.message : 'Не удалось войти. Попробуйте ещё раз.')
    } finally {
      setLoading(false)
    }
  }

  return (
    <main className="login-page">
      <div className="container login-layout">
        <aside className="login-story">
          <Link className="login-back" to="/"><ArrowLeft size={16} /> На главную</Link>
          <div className="login-story__content">
            <span className="login-story__icon"><Sparkles size={22} /></span>
            <p className="eyebrow">ДОБРО ПОЖАЛОВАТЬ В САНА</p>
            <h1>Всё о вашем здоровье — <em>в одном месте.</em></h1>
            <p>Записи, результаты и рекомендации врачей собраны в удобном личном кабинете.</p>
            <div className="login-story__quote"><span>“</span><div><p>Здесь вас помнят, слышат и всегда рады помочь.</p><small>Команда клиники «Сана»</small></div></div>
          </div>
          <span className="login-story__watermark">сана</span>
        </aside>

        <section className="login-card">
          <div className="login-card__heading"><p className="eyebrow">ЛИЧНЫЙ КАБИНЕТ</p><h2>{mode === 'login' ? 'Войти в кабинет' : 'Создать кабинет пациента'}</h2><p>{mode === 'login' ? 'Введите email и пароль. Нужный кабинет откроется автоматически.' : 'Заполните данные, чтобы записываться на приём и видеть информацию о визитах.'}</p></div>
          {state?.message && <div className="login-notice" role="status"><span><ShieldCheck size={18} /></span><p>{state.message}</p></div>}

          <form className="login-form" onSubmit={submit}>
            {mode === 'register' && <label className="form-field"><span>Имя и фамилия</span><input name="name" type="text" autoComplete="name" minLength={2} maxLength={120} required /></label>}
            <label className="form-field"><span>Email</span><input name="email" type="email" autoComplete={mode === 'login' ? 'username' : 'email'} maxLength={320} required value={credentials.email} onChange={(event) => setCredentials({ ...credentials, email: event.target.value })} /></label>
            {mode === 'register' && <label className="form-field"><span>Телефон</span><input name="phone" type="tel" autoComplete="tel" minLength={7} maxLength={32} required /></label>}
            <label className="form-field"><span>Пароль</span><input name="password" type="password" autoComplete={mode === 'login' ? 'current-password' : 'new-password'} minLength={mode === 'register' ? 8 : undefined} maxLength={mode === 'register' ? 128 : undefined} required value={credentials.password} onChange={(event) => setCredentials({ ...credentials, password: event.target.value })} /></label>
            {mode === 'register' && <label className="form-field"><span>Повторите пароль</span><input name="passwordConfirmation" type="password" autoComplete="new-password" minLength={8} maxLength={128} required /></label>}
            {error && <p className="form-message form-message--error" role="alert">{error}</p>}
            <Button className="login-submit" type="submit" disabled={loading}>{loading ? (mode === 'login' ? 'Входим…' : 'Создаём кабинет…') : (mode === 'login' ? 'Войти' : 'Зарегистрироваться')} <ArrowRight size={17} /></Button>
          </form>
          <p className="login-mode-switch">
            {mode === 'login' ? 'Ещё нет кабинета?' : 'Уже есть аккаунт?'}{' '}
            <button type="button" onClick={() => { setMode(mode === 'login' ? 'register' : 'login'); setError('') }}>
              {mode === 'login' ? 'Зарегистрироваться' : 'Войти'}
            </button>
          </p>
          {mode === 'register' && <p className="login-card__privacy">Данные профиля используются для работы личного кабинета и записи на приём. <Link to="/privacy">Подробнее</Link></p>}
        </section>
      </div>
    </main>
  )
}
