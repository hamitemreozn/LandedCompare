/**
 * Light, dark, or whatever the device uses — chosen in the account menu.
 *
 * Dark until someone chooses otherwise, as the owner asked: the choice is
 * theirs, so a device in light mode does not change the application on its own. The preference stays
 * in this browser, beside the language and the collapsed sidebar.
 */
import { useSyncExternalStore } from 'react'

export const THEME_KEY = 'landedcompare.theme'
export const THEME_CHOICES = ['light', 'dark', 'system'] as const
export type ThemeChoice = (typeof THEME_CHOICES)[number]

/** `index.html` names the same one, so that the page is never white before the script runs. */
const DEFAULT_THEME: ThemeChoice = 'dark'

const listeners = new Set<() => void>()

export function readTheme(): ThemeChoice {
  try {
    const stored = window.localStorage.getItem(THEME_KEY)
    return (THEME_CHOICES as readonly (string | null)[]).includes(stored) ? (stored as ThemeChoice) : DEFAULT_THEME
  } catch {
    return DEFAULT_THEME
  }
}

function deviceIsDark(): boolean {
  return typeof window.matchMedia === 'function' && window.matchMedia('(prefers-color-scheme: dark)').matches
}

function apply(choice: ThemeChoice): void {
  document.documentElement.dataset.theme = choice === 'dark' || (choice === 'system' && deviceIsDark()) ? 'dark' : 'light'
}

export function setTheme(choice: ThemeChoice): void {
  try {
    window.localStorage.setItem(THEME_KEY, choice)
  } catch {
    // Without storage the choice lasts until the page is closed.
  }
  apply(choice)
  for (const listener of listeners) listener()
}

/** Called once, before the first render, so that the page never appears in the other theme first. */
export function startTheme(): void {
  apply(readTheme())
  if (typeof window.matchMedia !== 'function') return
  window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => apply(readTheme()))
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function useTheme(): ThemeChoice {
  return useSyncExternalStore(subscribe, readTheme)
}
