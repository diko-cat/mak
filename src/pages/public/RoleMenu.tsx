import { useEffect, useRef, useState } from 'react'
import { ChevronDown, LogOut, UserRound } from 'lucide-react'
import { Link, useLocation } from 'react-router-dom'
import type { Role } from '../../types'

const roleTitles: Record<Role, string> = {
  patient: 'Пациент',
  doctor: 'Врач',
  admin: 'Администратор',
}

interface RoleMenuProps {
  currentRole?: Role
  onSignOut: () => void
}

/**
 * Все роли используют одну форму входа; после авторизации роль берётся из ответа сервера.
 */
export function RoleMenu({ currentRole, onSignOut }: RoleMenuProps) {
  const currentTitle = currentRole ? roleTitles[currentRole] : undefined
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const { pathname } = useLocation()

  useEffect(() => setOpen(false), [pathname])

  useEffect(() => {
    if (!open || !currentRole) return
    const closeOutside = (event: MouseEvent) => { if (!rootRef.current?.contains(event.target as Node)) setOpen(false) }
    const closeOnEscape = (event: KeyboardEvent) => { if (event.key === 'Escape') { setOpen(false); buttonRef.current?.focus() } }
    document.addEventListener('mousedown', closeOutside)
    document.addEventListener('keydown', closeOnEscape)
    rootRef.current?.querySelector<HTMLButtonElement>('.role-menu__item')?.focus()
    return () => {
      document.removeEventListener('mousedown', closeOutside)
      document.removeEventListener('keydown', closeOnEscape)
    }
  }, [open, currentRole])

  if (!currentRole) {
    return (
      <Link className="demo-role-switcher" to="/login" aria-label="Войти в личный кабинет">
        <UserRound size={15} aria-hidden="true" />
        <span className="role-menu__label">Войти</span>
      </Link>
    )
  }

  return (
    <div className="role-menu" ref={rootRef}>
      <button ref={buttonRef} type="button" className="demo-role-switcher" aria-haspopup="menu" aria-expanded={open} aria-label={`Вы вошли как «${currentTitle}». Открыть меню аккаунта`} onClick={() => setOpen((value) => !value)}>
        <UserRound size={15} aria-hidden="true" />
        <span className="role-menu__label">{currentTitle}</span>
        <ChevronDown className="role-menu__chevron" size={15} aria-hidden="true" />
      </button>
      {open && (
        <div className="role-menu__list" role="menu" aria-label="Меню аккаунта">
          <p className="role-menu__hint">Роль аккаунта: {currentTitle}</p>
          <button type="button" role="menuitem" className="role-menu__item role-menu__item--logout" onClick={() => { setOpen(false); onSignOut() }}>
            <span className="role-menu__icon"><LogOut size={17} /></span>
            <span className="role-menu__copy"><strong>Выйти</strong><small>Завершить сеанс</small></span>
          </button>
        </div>
      )}
    </div>
  )
}
