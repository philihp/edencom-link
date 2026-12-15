// Which goon voice MCP `get_goon_voice` answers. The public text is
// docs/goon-voice-SKILL.md, the same file anyone can read on GitHub. The
// members' full text is the `goon-voice` row of private_doc, loaded from the
// owner's machine and never committed. A member of Goonswarm Federation gets
// the full text; everyone else, and a member when no full text is stored,
// gets the public one. Pure: the tool does the reads.
import { includes, map } from 'ramda'

export const GOONSWARM_ALLIANCE_ID = 1354830081
export const GOON_VOICE_DOC = 'goon-voice'

export const isGoonswarmMember = (allianceIds: readonly (number | string)[]): boolean =>
  includes(GOONSWARM_ALLIANCE_ID, map(Number, allianceIds))

export const pickGoonVoice = (
  allianceIds: readonly (number | string)[],
  publicText: string,
  membersText: string | null
): string => (isGoonswarmMember(allianceIds) && membersText ? membersText : publicText)
