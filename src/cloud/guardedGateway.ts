/**
 * The gateway business screens receive: every call is bound to the identity
 * the runtime was booted for (Audit A, A-M2).
 *
 * ## Why the runtime needs a guard as well as auth events
 *
 * All tabs of this application share one session in `localStorage`. When
 * another tab signs out, or signs in as somebody else, Supabase relays the
 * change to this tab — but a relayed event is asynchronous, and a request
 * already on its way carries whichever session is stored at the moment it is
 * sent. Without a guard, a screen booted for user A in organisation A could
 * read or write as user B, and render B's answer inside A's context.
 *
 * So every catalogue and identity call is bracketed: the signed-in user is
 * checked before the request and again after the answer arrives. A mismatch
 * — nobody signed in, or someone else — discards the answer, reports the loss
 * so the application reboots from its authentication gate, and throws. The
 * same happens when the server says the membership is gone
 * (`NO_MEMBERSHIP`) or the session was refused (`SESSION_EXPIRED`).
 *
 * Nothing here weakens a server control: RLS still decides every row. This
 * only stops the client from presenting one identity's answer as another's.
 *
 * ## …and to one organisation (Phase 12, A-L7)
 *
 * A user may now be an ACTIVE member of several organisations, and the
 * runtime is built for exactly one of them. When `expectedOrganizationId` is
 * given, a catalogue or administration call naming any OTHER organisation is
 * refused before it is sent and reported as `ORGANIZATION_CHANGED`, so the
 * application reboots instead of rendering company B's answer inside company
 * A's screen. The server would authorise such a call — the user IS a member of
 * B — which is exactly why the client has to refuse it: the question is not
 * "may this user read B" but "is B the company this screen is showing".
 */
import { CloudError, isCloudError } from './errors'
import type { OperationsGateway } from './operations'
import type { ProjectGateway } from './projects'
import type { RecoveryGateway } from './recovery'
import type { AdministrationGateway, CatalogGateway, DataGateway, IdentityGateway } from './gateway'

export type IdentityLoss =
  | 'SIGNED_OUT'
  | 'IDENTITY_CHANGED'
  | 'NO_MEMBERSHIP'
  | 'SESSION_EXPIRED'
  | 'ORGANIZATION_CHANGED'

type AnyFunction = (...args: never[]) => Promise<unknown>

/** The organisation a call names: its first argument, or the `organizationId` of an input object. */
function organizationOf(args: readonly unknown[]): string | undefined {
  const first = args[0]
  if (typeof first === 'string') return first
  if (first !== null && typeof first === 'object' && typeof (first as { organizationId?: unknown }).organizationId === 'string') {
    return (first as { organizationId: string }).organizationId
  }
  return undefined
}

export function guardRuntimeGateway(
  gateway: DataGateway,
  expectedUserId: string,
  onLoss: (loss: IdentityLoss) => void,
  expectedOrganizationId?: string,
): DataGateway {
  async function assertIdentity(): Promise<void> {
    let current: string | null
    try {
      current = await gateway.currentUserId()
    } catch (cause) {
      if (isCloudError(cause) && cause.code === 'SESSION_EXPIRED') {
        onLoss('SESSION_EXPIRED')
      }
      throw cause
    }
    if (current === null) {
      onLoss('SIGNED_OUT')
      throw new CloudError('SESSION_EXPIRED', 'nobody is signed in any more')
    }
    if (current !== expectedUserId) {
      onLoss('IDENTITY_CHANGED')
      throw new CloudError('SESSION_EXPIRED', 'a different user is now signed in on this device')
    }
  }

  function guard<F extends AnyFunction>(operation: F, organizationScoped: boolean): F {
    return (async (...args: Parameters<F>) => {
      if (organizationScoped && expectedOrganizationId !== undefined) {
        const named = organizationOf(args)
        if (named !== expectedOrganizationId) {
          onLoss('ORGANIZATION_CHANGED')
          throw new CloudError('UNEXPECTED', 'the call names a different organisation from the one this screen was built for')
        }
      }
      await assertIdentity()
      let result: unknown
      try {
        result = await operation(...args)
      } catch (cause) {
        if (isCloudError(cause) && cause.code === 'NO_MEMBERSHIP') onLoss('NO_MEMBERSHIP')
        if (isCloudError(cause) && cause.code === 'SESSION_EXPIRED') onLoss('SESSION_EXPIRED')
        throw cause
      }
      // The answer is only this identity's if the identity is still this one.
      await assertIdentity()
      return result
    }) as F
  }

  function guardAll<T extends object>(target: T, organizationScoped: boolean): T {
    const guarded: Record<string, unknown> = {}
    for (const [name, value] of Object.entries(target)) {
      guarded[name] = typeof value === 'function' ? guard(value.bind(target) as AnyFunction, organizationScoped) : value
    }
    return guarded as T
  }

  return {
    ...gateway,
    identity: guardAll<IdentityGateway>(gateway.identity, false),
    catalog: guardAll<CatalogGateway>(gateway.catalog, true),
    projects: guardAll<ProjectGateway>(gateway.projects, true),
    operations: guardAll<OperationsGateway>(gateway.operations, true),
    admin: guardAll<AdministrationGateway>(gateway.admin, true),
    recovery: guardAll<RecoveryGateway>(gateway.recovery, true),
  }
}
