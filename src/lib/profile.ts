export const ENTRY_ID = 'dsh-whale-post'
export const BUILT_IN_SKINS = ['whale-girl', 'sticker-whale'] as const
export const CADENCES = ['off', 'quick', 'short', 'medium'] as const

export interface WhaleProfile {
  readonly skin: typeof BUILT_IN_SKINS[number]
  readonly sizeJitter: boolean
  readonly onlyOtherSessions: boolean
  readonly suppressAutoExpand: boolean
  readonly casualVisit: typeof CADENCES[number]
  readonly singleVisitor: boolean
}

export const PROFILE_DEFAULTS: WhaleProfile = {
  skin: 'whale-girl',
  sizeJitter: false,
  onlyOtherSessions: false,
  suppressAutoExpand: true,
  casualVisit: 'off',
  singleVisitor: true,
}
