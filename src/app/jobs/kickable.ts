// Which cells of the extract-job matrix have a refresh button (registry.ts
// gives each job its kind). Pure, and with no import, so it is unit-tested
// (test/jobsKickable.test.ts): registry.ts reads vercel.json, which the test
// runner does not load.

// Whether this page offers a refresh button for the job:
//   always     — anyone may kick it for their own characters/corps
//   chancellor — gated on isChancellor() server-side. Every shared-universe job
//                that can be kicked at all is this: those pulls are game-wide,
//                so one account's button spends everyone's rate limit and moves
//                data nobody asked to move. refreshCell re-checks server-side.
//   project    — only for a corporation that has an open industry project of
//                the caller's (corp-freelance-jobs: the job pulls no other
//                corporation). refreshCell checks the project server-side.
//   never      — whole-corp/whole-universe work whose only trigger is the cron
//                (its ?force=1 / CRON_SECRET route stays an operator tool)
export type Kickable = 'always' | 'chancellor' | 'project' | 'never'

// Does a cell of the character or corporation matrix offer its refresh
// button? `hasOpenProject`: the cell's corporation has an open industry
// project of the caller's.
export const cellKickable = (kickable: Kickable, hasOpenProject: boolean): boolean =>
  kickable === 'always' || (kickable === 'project' && hasOpenProject)
