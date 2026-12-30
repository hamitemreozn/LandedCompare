/** Reads the real token files the way the cascade does, for tests of colour rules. */

function declarations(css: string, selector: string): Map<string, string> {
  const start = css.indexOf(`${selector} {`)
  if (start < 0) throw new Error(`no ${selector} block`)
  const block = css.slice(start, css.indexOf('\n}', start)).replace(/\/\*[\s\S]*?\*\//g, '')
  return new Map([...block.matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/gi)].map((match) => [match[1]!, match[2]!.trim()]))
}

/** A function from a token's name to its colour in one theme. Later files win, and the dark block wins over the light one. */
export function themeTokens(files: readonly string[], theme: 'light' | 'dark'): (name: string) => string {
  const all = new Map([
    ...files.flatMap((css) => [...declarations(css, ':root')]),
    ...(theme === 'dark' ? files.flatMap((css) => [...declarations(css, ":root[data-theme='dark']")]) : []),
  ])
  return function resolve(name: string): string {
    const value = all.get(name)
    if (value === undefined) throw new Error(`${name} is not declared`)
    const reference = /^var\((--[a-z0-9-]+)\)$/i.exec(value)
    return reference === null ? value.toLowerCase() : resolve(reference[1]!)
  }
}

function luminance(hex: string): number {
  if (!/^#[0-9a-f]{6}$/i.test(hex)) throw new Error(`expected #rrggbb, got "${hex}"`)
  const [red, green, blue] = [1, 3, 5].map((at) => {
    const part = parseInt(hex.slice(at, at + 2), 16) / 255
    return part <= 0.03928 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4
  }) as [number, number, number]
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue
}

export function contrast(one: string, other: string): number {
  const [lighter, darker] = [luminance(one), luminance(other)].sort((a, b) => b - a) as [number, number]
  return (lighter + 0.05) / (darker + 0.05)
}
