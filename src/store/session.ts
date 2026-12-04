import { useSyncExternalStore } from 'react'
import type { User } from '../types'

let currentSession: User | null = null
const listeners = new Set<() => void>()

function emitChange(): void {
  for (const listener of listeners) listener()
}

export function setSession(user: User): void {
  currentSession = user
  emitChange()
}

export function clearSession(): void {
  currentSession = null
  emitChange()
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

function getSnapshot(): User | null {
  return currentSession
}

export function useSession(): User | null {
  return useSyncExternalStore(subscribe, getSnapshot, () => null)
}

export function getSession(): User | null {
  return currentSession
}
