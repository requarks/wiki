/**
 * Who an instance-wide authentication setting is for: passkeys, profile editing and personal access
 * tokens each hold one of these (Admin → Authentication → Configuration).
 *
 * - `ALL` — everybody
 * - `ONLY` — the members of any of `groups`
 * - `EXCEPT` — everybody but the members of any of `groups`
 * - `NONE` — nobody
 */
export const AUTH_AUDIENCE_MODES = ['ALL', 'ONLY', 'EXCEPT', 'NONE'] as const
export type AuthAudienceMode = (typeof AUTH_AUDIENCE_MODES)[number]

export interface AuthAudience {
  mode: AuthAudienceMode
  /** What `ONLY` and `EXCEPT` are about. Always empty for the other two. */
  groups: string[]
}

/**
 * Whether somebody belonging to these groups is in the audience.
 *
 * One listed group is enough to decide it, in both directions: with `EXCEPT`, belonging to a group
 * that is not listed does not make up for belonging to one that is. An `ONLY` left with no group,
 * which deleting the last one does, is nobody rather than everybody.
 */
export function isInAudience(audience: AuthAudience, groupIds: readonly string[]): boolean {
  switch (audience.mode) {
    case 'ALL':
      return true
    case 'ONLY':
      return audience.groups.some((id) => groupIds.includes(id))
    case 'EXCEPT':
      return !audience.groups.some((id) => groupIds.includes(id))
    default:
      return false
  }
}

/** Whether there is anybody the audience could include, asked where nobody has been named yet. */
export function hasAudience(audience: AuthAudience): boolean {
  return audience.mode === 'ONLY' ? audience.groups.length > 0 : audience.mode !== 'NONE'
}
