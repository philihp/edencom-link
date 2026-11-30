// Which corporations' jobs /industry shows by default (the owner's rule,
// 2026-11-30): a corporation is an altcorp when a character of the player's
// directs it: a successful corp-assets pull, which needs the Director role, by a character still in the corp (fetchDirectorships in src/app/structure/directors.ts), and an altcorp's jobs are the
// player's own. A big corp the player is only a member of, such as the
// alliance's main corp, runs jobs for many players, so its box starts
// unticked. The player can still tick it.
//
// Pure: no I/O.
export const notAltcorps = (corporationIds: readonly string[], altcorpIds: readonly string[]): string[] => {
  const alt = new Set(altcorpIds)
  return corporationIds.filter((id) => !alt.has(id))
}
