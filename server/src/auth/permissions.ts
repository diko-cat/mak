/**
 * Права ролей на сервере. Совпадают с `src/auth/permissions.ts` фронтенда;
 * интерфейс показывает кнопки по своей копии, но защищает данные только эта.
 */
export type Role = 'patient' | 'doctor' | 'admin'
export type StaffRole = Exclude<Role, 'patient'>

export type Permission =
  | 'appointments:book'
  | 'appointments:view-own'
  | 'appointments:cancel-own'
  | 'appointments:view-all'
  | 'appointments:confirm'
  | 'appointments:reschedule'
  | 'appointments:cancel-any'
  | 'appointments:complete'
  | 'appointments:cancel-assigned'
  | 'appointments:mark-no-show-assigned'
  | 'appointments:reschedule-assigned'
  | 'appointments:mark-patient-arrived'
  | 'attendance:check-in'
  | 'attendance:view-all'
  | 'attendance:manage'
  | 'results:view-own'
  | 'patients:view-own'
  | 'patients:view-all'
  | 'doctors:manage'
  | 'services:manage'
  | 'schedule:manage'
  | 'calls:manage'

export const rolePermissions: Record<Role, readonly Permission[]> = {
  patient: ['appointments:book', 'appointments:view-own', 'appointments:cancel-own', 'results:view-own'],
  doctor: [
    'appointments:view-own',
    'appointments:complete',
    'appointments:cancel-assigned',
    'appointments:mark-no-show-assigned',
    'appointments:reschedule-assigned',
    'appointments:mark-patient-arrived',
    'attendance:check-in',
    'patients:view-own',
  ],
  admin: [
    'appointments:view-all',
    'appointments:confirm',
    'appointments:reschedule',
    'appointments:cancel-any',
    'patients:view-all',
    'doctors:manage',
    'services:manage',
    'schedule:manage',
    'calls:manage',
    'appointments:mark-patient-arrived',
    'attendance:view-all',
    'attendance:manage',
  ],
}

export const roleLabels: Record<Role, string> = { patient: 'Пациент', doctor: 'Врач', admin: 'Администратор' }

export function hasPermission(user: { role: Role } | null | undefined, permission: Permission): boolean {
  return Boolean(user && rolePermissions[user.role].includes(permission))
}
