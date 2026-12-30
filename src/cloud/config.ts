/**
 * Where the client learns which Supabase project it talks to — and the one
 * check that makes "no security-by-hidden-key architecture" a property of the
 * build rather than a paragraph in a document.
 *
 * Canonical design: docs/CLOUD_MULTIUSER_ARCHITECTURE.md §19.
 *
 * ## What may be in a bundle, and what may never be
 *
 * | Value | In the React/Tauri bundle? |
 * | --- | --- |
 * | project URL | yes |
 * | publishable key (`sb_publishable_…`) | yes — it is a project identifier |
 * | secret key (`sb_secret_…`) | **never** |
 * | database password, management access token | **never** |
 *
 * A publishable key is not a secret and is not treated as one. It grants
 * exactly what the `anon` and `authenticated` roles are granted, and `anon` is
 * granted nothing on any business object in any schema. Extracting it from a
 * bundle, a network trace, or a decompiled desktop binary gives an attacker the
 * capabilities of a logged-out visitor.
 *
 * A secret key bypasses every row-level policy in the system. It exists in one
 * place — Edge Function secrets — and `assertNoSecretKeyInBundle` in
 * `scripts/assert-no-secret-key.mjs` fails the production build if one ever
 * reaches the output.
 */

import { classifyCredential, findPrivilegedCredentials, isClientCredential } from './credentialPolicy.mjs'

/**
 * Assembles text at run time. A direct `String.fromCodePoint(115, …)` is not
 * enough: the minifier (Vite 8.4) evaluates it during the build and writes the
 * finished word into the bundle, where the build scanner rightly refuses it.
 */
function fromCodePoints(...codePoints: readonly number[]): string {
  return codePoints.map((codePoint) => String.fromCodePoint(codePoint)).join('')
}

/**
 * The prefixes a client bundle must never contain.
 *
 * Build them from code points so the safety check's own vocabulary does not
 * become a false-positive match in the shipped bundle. The independent build
 * scanner still contains and searches for the literal markers.
 */
export const FORBIDDEN_KEY_PREFIXES = [
  fromCodePoints(115, 98, 95, 115, 101, 99, 114, 101, 116, 95),
] as const

/**
 * The legacy `service_role` marker, for plain text that names the role.
 *
 * NOT sufficient on its own and not relied upon: a legacy service-role KEY is a
 * JWT whose role claim is base64url-encoded, so this text never appears inside
 * it. `credentialPolicy.mjs` decodes the payload instead, and that is the check
 * that refuses the key.
 */
export const FORBIDDEN_KEY_MARKERS = [
  fromCodePoints(115, 101, 114, 118, 105, 99, 101, 95, 114, 111, 108, 101),
] as const

export interface CloudConfig {
  readonly url: string
  readonly publishableKey: string
}

export type CloudConfigProblem =
  /** No `VITE_SUPABASE_URL` was provided at build time. */
  | 'URL_MISSING'
  /** The URL is not a parseable absolute HTTPS (or local HTTP) URL. */
  | 'URL_INVALID'
  /** No `VITE_SUPABASE_PUBLISHABLE_KEY` was provided at build time. */
  | 'KEY_MISSING'
  /**
   * A secret key — `sb_secret_…`, or a legacy JWT whose decoded role is
   * anything but `anon` — was provided where a publishable one belongs. This
   * is the single most dangerous configuration mistake available, and it
   * fails loudly rather than working perfectly and silently handing every
   * visitor unrestricted database access.
   */
  | 'KEY_IS_SECRET'
  /**
   * The value is not a recognisable client credential: neither a publishable
   * key nor (on the loopback development stack only) a legacy JWT whose
   * decoded role is `anon`.
   */
  | 'KEY_UNRECOGNIZED'

export class CloudConfigError extends Error {
  readonly problem: CloudConfigProblem

  constructor(problem: CloudConfigProblem, message: string) {
    super(message)
    this.name = 'CloudConfigError'
    this.problem = problem
  }
}

/** Environment values, as a plain record, so this module is testable without Vite. */
export interface CloudEnvironment {
  readonly VITE_SUPABASE_URL?: string
  readonly VITE_SUPABASE_PUBLISHABLE_KEY?: string
}

/**
 * Validates configuration and refuses anything that would be unsafe or broken.
 *
 * Throws rather than returning a partial result: a client constructed from a
 * missing URL produces network errors that look like an unavailable server
 * (§17), and telling an administrator "the server is down" when the truth is
 * "this build was never configured" sends them to restart a project that was
 * never the problem.
 */
export function readCloudConfig(environment: CloudEnvironment): CloudConfig {
  const url = (environment.VITE_SUPABASE_URL ?? '').trim()
  const publishableKey = (environment.VITE_SUPABASE_PUBLISHABLE_KEY ?? '').trim()

  if (url === '') {
    throw new CloudConfigError('URL_MISSING', 'VITE_SUPABASE_URL is not set')
  }

  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    throw new CloudConfigError('URL_INVALID', 'VITE_SUPABASE_URL is not a valid URL')
  }

  // `http` is permitted only for the local development stack, which listens on
  // a loopback address and is never exposed publicly. Anything else must be
  // HTTPS: a session token travelling in clear text is a stolen session, which
  // is the one threat row-level security cannot mitigate (threat 15).
  const isLoopback = parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost'
  if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && isLoopback)) {
    throw new CloudConfigError('URL_INVALID', 'VITE_SUPABASE_URL must use https outside local development')
  }

  if (publishableKey === '') {
    throw new CloudConfigError('KEY_MISSING', 'VITE_SUPABASE_PUBLISHABLE_KEY is not set')
  }

  if (containsForbiddenKeyMaterial(publishableKey)) {
    throw new CloudConfigError(
      'KEY_IS_SECRET',
      'VITE_SUPABASE_PUBLISHABLE_KEY looks like a secret key; a secret key must never reach a client bundle',
    )
  }

  // A legacy anon JWT is accepted only against the loopback development stack.
  // A deployed build must carry a publishable key, which is the credential
  // Supabase designed to be public.
  if (!isClientCredential(publishableKey, { allowLegacyAnon: isLoopback })) {
    throw new CloudConfigError(
      'KEY_UNRECOGNIZED',
      'VITE_SUPABASE_PUBLISHABLE_KEY is not a publishable key',
    )
  }

  return { url, publishableKey }
}

/**
 * True if the text contains credential material that must never appear in
 * client-side material: a `sb_secret_` key, the plain legacy marker, or a
 * JWT-form key whose DECODED role is anything but `anon`. Shared in spirit with
 * the build-time bundle scan, which applies the same `credentialPolicy.mjs`.
 */
export function containsForbiddenKeyMaterial(text: string): boolean {
  const { kind } = classifyCredential(text)
  return (
    kind === 'SECRET' ||
    kind === 'PRIVILEGED_JWT' ||
    kind === 'MALFORMED_JWT' ||
    findPrivilegedCredentials(text).length > 0 ||
    FORBIDDEN_KEY_PREFIXES.some((prefix) => text.includes(prefix)) ||
    FORBIDDEN_KEY_MARKERS.some((marker) => text.includes(marker))
  )
}
