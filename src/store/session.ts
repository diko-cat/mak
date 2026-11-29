import { useSyncExternalStore } from 'react'
import { request } from '../api/request'
import { ApiError, type User } from '../types'
import { clearSeenIds } from './seenIds'

let currentSession: User | null = null
let loading = true
let loadError: string | null = null
let initialization: Promise<void> | null = null
let sessionRevision = 0
const listeners = new Set<() => void>()

function emitChange(): void {
  for (const listener of listeners) listener()
}

export function initializeSession(): Promise<void> {
  if (initialization) return initialization
  loading = true
  loadError = null
  emitChange()
  const revision = sessionRevision
  initialization = request<User>('GET', '/api/auth/session')
    .then((user) => {
      if (sessionRevision === revision) {
        if (currentSession?.id !== user.id) clearSeenIds()
        currentSession = user
      }
    })
    .catch((error: unknown) => {
      if (sessionRevision !== revision) return
      if (error instanceof ApiError && error.code === 'UNAUTHORIZED') {
        clearSeenIds()
        currentSession = null
        return
      }
      loadError = error instanceof Error ? error.message : 'Не удалось проверить сессию.'
    })
    .finally(() => {
      loading = false
      initialization = null
      emitChange()
    })
  return initialization
}

export function setSession(user: User): void {
  sessionRevision += 1
  if (currentSession?.id !== user.id) clearSeenIds()
  currentSession = user
  loadError = null
  loading = false
  emitChange()
}

export function clearSession(): void {
  sessionRevision += 1
  clearSeenIds()
  currentSession = null
  loadError = null
  loading = false
  emitChange()
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

function getSnapshot(): User | null {
  return currentSession
}

function getLoadingSnapshot(): boolean {
  return loading
}

function getErrorSnapshot(): string | null {
  return loadError
}

export function useSession(): User | null {
  return useSyncExternalStore(subscribe, getSnapshot, () => null)
}

export function useSessionLoading(): boolean {
  return useSyncExternalStore(subscribe, getLoadingSnapshot, () => true)
}

export function useSessionError(): string | null {
  return useSyncExternalStore(subscribe, getErrorSnapshot, () => null)
}

export function getSession(): User | null {
  return currentSession
}
