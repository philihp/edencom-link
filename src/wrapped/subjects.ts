import * as R from 'ramda'
import { termsOf } from './text.ts'
import type { Post, Term, Topic } from './types.ts'

type Counts = Map<string, number>
type Pair = readonly [number, number]
type Scored = Omit<Term, 'boards'>
type Side = { readonly df: Counts; readonly total: number }
export type Background = { readonly words: Side; readonly phrases: Side }

/** Strength of the prior: how many "virtual" term sightings the whole board lends each poster. */
const PRIOR = 500
const MIN_POSTS_WITH_TERM = 3
const MIN_Z = 3

const add = (m: Counts, terms: Iterable<string>): number => {
  let n = 0
  for (const t of terms) {
    m.set(t, (m.get(t) ?? 0) + 1)
    n += 1
  }
  return n
}

const prune = (m: Counts): void => {
  for (const [k, v] of m) if (v < MIN_POSTS_WITH_TERM) m.delete(k)
}

/** In how many posts of the whole archive does each word and phrase appear? */
export const background = (posts: readonly Post[]): Background => {
  const words: Counts = new Map()
  const phrases: Counts = new Map()
  let nWords = 0
  let nPhrases = 0
  for (const p of posts) {
    const t = termsOf(p.own)
    nWords += add(words, t.words)
    nPhrases += add(phrases, t.phrases)
  }
  // A term a poster uses in 3 posts is in the archive at least 3 times, so rarer ones are never looked up.
  prune(words)
  prune(phrases)
  return { words: { df: words, total: nWords }, phrases: { df: phrases, total: nPhrases } }
}

/**
 * Log-odds ratio with an informative Dirichlet prior (Monroe, Colaresi & Quinn, "Fightin' Words"):
 * how much more often this poster uses a term than everyone else does, in standard deviations.
 * The prior is the board-wide rate, so a term seen a handful of times cannot score high by luck.
 */
const zScore = R.curry((bg: Side, mineTotal: number, term: string, mine: number): number => {
  const all = bg.df.get(term) ?? mine
  const alpha = (PRIOR * all) / bg.total
  const theirs = Math.max(0, all - mine)
  const theirsTotal = Math.max(1, bg.total - mineTotal)
  const a = mine + alpha
  const b = theirs + alpha
  const delta = Math.log(a / (mineTotal + PRIOR - a)) - Math.log(b / (theirsTotal + PRIOR - b))
  return delta / Math.sqrt(1 / a + 1 / b)
})

const boardsOf = (
  term: string,
  sets: readonly Set<string>[],
  forumIds: readonly number[]
): (readonly [number, number])[] =>
  R.pipe(
    (ids: readonly number[]) => ids.filter((_, i) => sets[i]?.has(term)),
    (ids: number[]) => R.countBy(String, ids),
    (counts): Pair[] => Object.entries(counts).map(([id, n]) => [Number(id), n]),
    (pairs: Pair[]) => R.sortBy(([, n]) => -n, pairs),
    (pairs: Pair[]) => R.take(3, pairs)
  )(forumIds)

const pick = (bg: Side, sets: readonly Set<string>[], forumIds: readonly number[], limit: number): Term[] => {
  const mine: Counts = new Map()
  const mineTotal = sets.reduce((n, s) => n + add(mine, s), 0)
  const score = zScore(bg, mineTotal)
  return R.pipe(
    (m: Counts) => [...m].filter(([, n]) => n >= MIN_POSTS_WITH_TERM),
    R.map(([term, n]: [string, number]): Scored => ({ term, posts: n, z: score(term, n) })),
    R.filter((t: Scored) => t.z >= MIN_Z),
    (ts: Scored[]) => R.sortBy((t) => -t.z, ts),
    (ts: Scored[]) => R.take(limit, ts),
    R.map((t: Scored): Term => ({ ...t, boards: boardsOf(t.term, sets, forumIds) }))
  )(mine)
}

/** A listed phrase makes a word redundant when the word hardly appears outside that phrase. */
const dropCovered = (words: readonly Term[], phrases: readonly Term[]): Term[] => {
  const inPhrase = phrases.reduce(
    (m, p) => p.term.split(' ').reduce((acc, w) => acc.set(w, Math.max(acc.get(w) ?? 0, p.posts)), m),
    new Map<string, number>()
  )
  return words.filter((w) => (inPhrase.get(w.term) ?? 0) < 0.8 * w.posts)
}

export const subjectsOf = (
  bg: Background,
  topics: ReadonlyMap<number, Topic>,
  posts: readonly Post[]
): { words: Term[]; phrases: Term[] } => {
  const terms = posts.map((p) => termsOf(p.own))
  const forumIds = posts.map((p) => topics.get(p.topicId)?.forumId ?? 0)
  const phrases = pick(bg.phrases, R.pluck('phrases', terms), forumIds, 12)
  const words = pick(bg.words, R.pluck('words', terms), forumIds, 24)
  return { words: R.take(18, dropCovered(words, phrases)), phrases }
}
