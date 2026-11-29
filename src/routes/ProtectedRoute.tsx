import type { PropsWithChildren } from 'react'
import { Navigate, useLocation } from 'react-router-dom'
import { roleHomePath } from '../pages/public/SiteHeader'
import { initializeSession, useSession, useSessionError, useSessionLoading } from '../store/session'
import type { Role } from '../types'
import { Button } from '../components/ui'

interface ProtectedRouteProps extends PropsWithChildren {
  role: Role
}

export function ProtectedRoute({ role, children }: ProtectedRouteProps) {
  const user = useSession()
  const loading = useSessionLoading()
  const sessionError = useSessionError()
  const location = useLocation()

  if (loading) return <main className="container"><p role="status">Проверяем сессию…</p></main>
  if (sessionError) return <main className="container stack"><p className="form-message form-message--error" role="alert">{sessionError}</p><Button type="button" variant="secondary" onClick={() => void initializeSession()}>Повторить</Button></main>

  if (!user) {
    return <Navigate to="/login" replace state={{
      message: 'Чтобы продолжить, войдите в аккаунт. После входа вы вернётесь в нужный раздел.',
      from: { pathname: location.pathname, search: location.search, hash: location.hash },
    }} />
  }

  if (user.role !== role) {
    return <Navigate to={roleHomePath(user.role)} replace state={{
      notice: `Этот раздел доступен роли «${roleName(role)}». Вы вошли как «${roleName(user.role)}», поэтому открыли свой раздел.`,
    }} />
  }

  return children
}

function roleName(role: Role): string {
  return { patient: 'Пациент', doctor: 'Врач', admin: 'Администратор' }[role]
}
