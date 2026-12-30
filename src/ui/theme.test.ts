import { readFileSync } from 'node:fs'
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
  it('is dark until someone chooses, even on a device in light mode', () => {
    device(false)
    startTheme()
    expect(readTheme()).toBe('dark')
    expect(shown()).toBe('dark')
    expect(readFileSync('index.html', 'utf8')).toContain('data-theme="dark"')
  })

  it('remembers the choice', () => {
    device(false)
    setTheme('light')
    expect(shown()).toBe('light')
    delete document.documentElement.dataset.theme
    startTheme()
    expect(shown()).toBe('light')
  })

  it('follows the device only when asked to', () => {
    const change = device(true)
    startTheme()
    change(false)
    expect(shown()).toBe('dark')
    setTheme('system')
    expect(shown()).toBe('light')
    change(true)
    expect(shown()).toBe('dark')
  })

  it('treats a damaged preference as no preference', () => {
    window.localStorage.setItem(THEME_KEY, 'purple')
    expect(readTheme()).toBe('dark')
  })
})
