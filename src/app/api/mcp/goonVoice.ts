// Which goon voice MCP `get_goon_voice` answers. The public text is
// docs/goon-voice-SKILL.md, the same file anyone can read on GitHub. The
// members' full text is the `goon-voice` row of private_doc, loaded from the
// owner's machine and never committed. A member of Goonswarm Federation gets
// the full text; everyone else, and a member when no full text is stored,
// gets the public one. Pure: the tool does the reads.
//
// The members' text also has lore chapters, one private_doc row each, named
// `goon-voice-lore-<chapter>`. Which chapters exist is whatever rows are
// stored: the names stay out of this public repo, and a new chapter needs no
// deploy. A member asks for one with the tool's `chapter` argument.
import { filter, identity, includes, map, pipe, sortBy, startsWith, toLower, trim } from 'ramda'

export const GOONSWARM_ALLIANCE_ID = 1354830081
export const GOON_VOICE_DOC = 'goon-voice'
export const GOON_VOICE_LORE_PREFIX = 'goon-voice-lore-'

export const isGoonswarmMember = (allianceIds: readonly (number | string)[]): boolean =>
  includes(GOONSWARM_ALLIANCE_ID, map(Number, allianceIds))

export const pickGoonVoice = (
  allianceIds: readonly (number | string)[],
  publicText: string,
  membersText: string | null
): string => (isGoonswarmMember(allianceIds) && membersText ? membersText : publicText)

// The private_doc row a chapter argument names, or null when it cannot be a
// chapter name (so a stray argument never reaches the query).
export const chapterDocName = (chapter: string): string | null => {
  const key = pipe(trim, toLower)(chapter)
  return /^[a-z0-9][a-z0-9-]{0,63}$/.test(key) ? `${GOON_VOICE_LORE_PREFIX}${key}` : null
}

// Stored row names to the chapter names a member can ask for, sorted.
export const chapterNames: (docNames: readonly string[]) => string[] = pipe(
  filter(startsWith(GOON_VOICE_LORE_PREFIX)),
  map((name: string) => name.slice(GOON_VOICE_LORE_PREFIX.length)),
  sortBy(identity)
)

const chapterList = (available: readonly string[]): string =>
  available.length > 0 ? `The lore chapters are: ${available.join(', ')}.` : 'No lore chapters are stored.'

// What a member reads for a chapter. A chapter carries no rules of its own,
// so it opens by pointing back at the text that does.
export const chapterReply = (chapter: string, body: string | null, available: readonly string[]): string =>
  body
    ? `Lore chapter "${pipe(trim, toLower)(chapter)}" of the members' goon voice. It is reference detail, for members only. The hard rules of the main text (get_goon_voice with no chapter) apply to everything here; read that first if you have not.\n\n${body}`
    : `There is no lore chapter named "${chapter}". ${chapterList(available)} Call get_goon_voice with no chapter for the main text.`
