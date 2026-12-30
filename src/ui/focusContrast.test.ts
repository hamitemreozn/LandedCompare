/**
 * The keyboard focus ring must be seen wherever it can appear.
 *
 * F12.7-02 found one ring colour nearly invisible (~1.32:1) on the sidebar,
 * which was navy then. The sidebar is now the same paper as the page and the
 * separate on-dark ring is gone, so the rule is checked where it always
 * mattered: one ring against every ground a control stands on, in both
 * themes, resolved from the real token files.
 */
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { contrast, themeTokens } from '../test/tokenContrast'

const files = ['src/styles/tokens.css', 'src/ui/tokens.css'].map((file) => readFileSync(join(process.cwd(), file), 'utf-8'))
const GROUNDS = ['--surface-app', '--surface-card', '--surface-nav', '--surface-elevated', '--surface-sunken', '--state-selected-bg']

describe.each(['light', 'dark'] as const)('%s theme', (theme) => {
  const colour = themeTokens(files, theme)

  it.each(GROUNDS)('the focus ring is visible on %s (WCAG 1.4.11, >= 3:1)', (ground) => {
    expect(contrast(colour('--focus-ring'), colour(ground))).toBeGreaterThanOrEqual(3)
  })

  it.each(GROUNDS)('text and quiet text are readable on %s (WCAG AA, >= 4.5:1)', (ground) => {
    for (const ink of ['--text-primary', '--text-secondary', '--text-muted']) expect(contrast(colour(ink), colour(ground)), ink).toBeGreaterThanOrEqual(4.5)
  })

  it('the primary button and its label stand apart', () => {
    expect(contrast(colour('--cta-primary'), colour('--text-on-accent'))).toBeGreaterThanOrEqual(4.5)
  })

  it('the gold dot is visible on the journey, on the page and on the navy band', () => {
    // It is never the only sign: the stop's name is bold and says "you are here" to a screen reader.
    for (const ground of ['--surface-card', '--surface-sunken']) expect(contrast(colour('--mark'), colour(ground)), ground).toBeGreaterThanOrEqual(2)
    expect(contrast(colour('--mark'), colour('--deep'))).toBeGreaterThanOrEqual(3)
  })
})
