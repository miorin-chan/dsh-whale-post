import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-settings'
// Bundled from @deepseek-ai/schemastery 3.21.1-alpha.1, src/index.ts (object, union, const, boolean).
import z from '@deepseek-ai/schemastery'
import { BUILT_IN_SKINS, CADENCES, PROFILE_DEFAULTS } from '../lib/profile.js'

export const Config = z.object({
  skin: z.union(BUILT_IN_SKINS.map(skin => z.const(skin))).default(PROFILE_DEFAULTS.skin).volatile(),
  sizeJitter: z.boolean().default(PROFILE_DEFAULTS.sizeJitter).volatile(),
  onlyOtherSessions: z.boolean().default(PROFILE_DEFAULTS.onlyOtherSessions).volatile(),
  suppressAutoExpand: z.boolean().default(PROFILE_DEFAULTS.suppressAutoExpand).volatile(),
  casualVisit: z.union(CADENCES.map(cadence => z.const(cadence))).default(PROFILE_DEFAULTS.casualVisit).volatile(),
  singleVisitor: z.boolean().default(PROFILE_DEFAULTS.singleVisitor).volatile(),
})

export function apply(ctx: Pick<Context, 'fiber' | 'inject'>): void {
  ctx.inject(['settings'], (scope: Pick<Context, 'settings' | 'effect'>) => {
    scope.effect(() => scope.settings.configure({ auto: false }, ctx.fiber))
  })
}
