import { afterEach, describe, expect, it, vi } from 'vitest'
import { readTheme, setTheme, startTheme, THEME_KEY } from './theme'

const shown = () => document.documentElement.dataset.theme
function device(dark: boolean) {
  const listeners: (() => void)[] = []
  const query = { matches: dark, addEventListener: (_: string, listener: () => void) => { listeners.push(listener) } }
  vi.stubGlobal('matchMedia', () => query)
  return (next: boolean) => { query.matches = next; for (const listener of listeners) listener() }
}

afterEach(() => { vi.unstubAllGlobals(); window.localStorage.removeItem(THEME_KEY); delete document.documentElement.dataset.theme })

describe('the theme', () => {
  it('is light until someone chooses, even on a device in dark mode', () => {
    device(true)
    startTheme()
    expect(readTheme()).toBe('light')
    expect(shown()).toBe('light')
  })

  it('remembers the choice', () => {
    device(false)
    setTheme('dark')
    expect(shown()).toBe('dark')
    delete document.documentElement.dataset.theme
    startTheme()
    expect(shown()).toBe('dark')
  })

  it('follows the device only when asked to', () => {
    const change = device(false)
    startTheme()
    change(true)
    expect(shown()).toBe('light')
    setTheme('system')
    expect(shown()).toBe('dark')
    change(false)
    expect(shown()).toBe('light')
  })

  it('treats a damaged preference as no preference', () => {
    window.localStorage.setItem(THEME_KEY, 'purple')
    expect(readTheme()).toBe('light')
  })
})
