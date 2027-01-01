import * as R from 'ramda'
import { clausesOf, STOP_WORDS } from './text.ts'
import type { Post } from './types.ts'

export type Counted = readonly [string, number]
export type EmojiUse = { readonly symbol: string; readonly times: number; readonly posts: number }

/** How one poster writes, measured from their own text (quotes removed). Shares are 0 to 1. */
export type Style = {
  readonly words: number
  /** Different words used. */
  readonly vocabulary: number
  readonly topWords: readonly Counted[]
  /** Words no other poster used in the same period, that they used in at least two posts. */
  readonly onlyTheirs: readonly Counted[]
  readonly onlyTheirsCount: number
  /** Three- and four-word runs they repeat, counted once per post. */
  readonly phrases: readonly Counted[]
  readonly emoji: readonly EmojiUse[]
  readonly emojiPosts: number
  readonly p10: number
  readonly median: number
  readonly p90: number
  readonly longest: number
  readonly oneLiners: number
  readonly sentenceWords: number
  readonly lowerStart: number
  readonly bareEnding: number
  readonly exclaim: number
  readonly question: number
  readonly ellipsis: number
  readonly link: number
  readonly quoting: number
  readonly swearing: number
  readonly capsPerThousand: number
  readonly openers: readonly Counted[]
  readonly closers: readonly Counted[]
  readonly samples: readonly Post[]
}

const URL = /https?:\/\/\S+|www\.\S+/g
const EMOJI = /\p{Extended_Pictographic}(?:\uFE0F|\u200D\p{Extended_Pictographic}|[\u{1F3FB}-\u{1F3FF}])*/gu
// Text faces the forum leaves as text. The classic :) and :( are not here on purpose: IP.Board
// turns those into pictures, and the archive keeps no pictures.
const EMOTICON =
  /(?<![\w/:])(?:o7|o\/|\\o\/|\\o|<3|[xX][dD]+|\^_?\^|:3|[:;=]-?[)(DPp/|\][]|-_-|[oO]_[oO]|>_<|T_T|¯\\_\(ツ\)_\/¯)(?![\w/])/g
const SWEARING = /\b(fuck\w*|shit\w*|damn\w*|goddamn\w*|bitch\w*|crap|piss\w*|asshole\w*|bastard\w*)\b/i
const SHOUTED = /^[A-Z]{3,}$/

const sameFace = (s: string): string => (/^x+d+$/i.test(s) ? 'xD' : s.replace(/\uFE0F|[\u{1F3FB}-\u{1F3FF}]/gu, ''))

/** Every emoji and text emoticon in a post, in order, with repeats. */
export const emojiOf = (own: string): string[] => {
  // "▶ Load YouTube video" is what the forum prints for an embedded video, not something typed.
  const text = own.replace(URL, ' ').replaceAll('▶', ' ')
  return [...(text.match(EMOJI) ?? []), ...(text.match(EMOTICON) ?? [])].map(sameFace)
}

/** The distinct words of a post: what vocabulary size and "words only they use" are counted from. */
export const vocabularyOf = (own: string): Set<string> => new Set(clausesOf(own).flat())

const bump = (m: Map<string, number>, k: string, by = 1): void => void m.set(k, (m.get(k) ?? 0) + by)

const top = (limit: number, min: number, m: ReadonlyMap<string, number>): Counted[] =>
  R.pipe(
    (x: ReadonlyMap<string, number>): Counted[] => [...x].filter(([, n]) => n >= min),
    (xs: Counted[]) => R.sortWith<Counted>([R.descend(([, n]) => n), R.ascend(([w]) => w)], xs),
    (xs: Counted[]) => R.take(limit, xs)
  )(m)

const quantile = (sorted: readonly number[], q: number): number =>
  sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))] ?? 0

const runsOf = (n: number, clause: readonly string[]): string[] =>
  R.aperture(n, clause)
    .filter((run) => run.some((w) => !STOP_WORDS.has(w)))
    .map((run) => run.join(' '))

/** Keep the most common runs, skipping one that shares two words in a row with a run already kept. */
const pairsOf = (phrase: string): string[] => R.aperture(2, phrase.split(' ')).map((p) => p.join(' '))
const dropOverlapping = (phrases: readonly Counted[]): Counted[] =>
  phrases.reduce<Counted[]>(
    (kept, c) => (kept.some(([k]) => pairsOf(k).some((pair) => pairsOf(c[0]).includes(pair))) ? kept : [...kept, c]),
    []
  )

const isSubjectWord = (w: string): boolean => w.length >= 2 && !STOP_WORDS.has(w)

/** Up to six of their own posts of ordinary length, spread over the period, one per thread. */
const pickSamples = (posts: readonly Post[], lo: number, hi: number): Post[] => {
  const ordinary = posts.filter((p) => p.words >= lo && p.words <= hi && !/https?:\/\//.test(p.own))
  const distinct = R.uniqBy((p: Post) => p.topicId, ordinary)
  const stride = Math.max(1, Math.floor(distinct.length / 6))
  return R.take(
    6,
    distinct.filter((_, i) => i % stride === 0)
  )
}

/**
 * Measure one poster. `wordAuthors` says how many posters used each word in the same period.
 * One loop over their posts fills the counters; the rankings after it are the functional part.
 */
export const styleOf = R.curry((wordAuthors: ReadonlyMap<string, number>, posts: readonly Post[]): Style => {
  const wordPosts = new Map<string, number>()
  const phrasePosts = new Map<string, number>()
  const faces = new Map<string, { times: number; posts: number }>()
  const openers = new Map<string, number>()
  const closers = new Map<string, number>()
  const share = {
    lower: 0,
    bare: 0,
    exclaim: 0,
    question: 0,
    ellipsis: 0,
    link: 0,
    quoting: 0,
    swearing: 0,
  }
  let written = 0
  let sentences = 0
  let shouted = 0
  let withFace = 0

  for (const p of posts) {
    const own = p.own.trim()
    if (p.quotes.length > 0) share.quoting += 1
    if (own === '') continue
    written += 1
    const clauses = clausesOf(own)
    for (const w of new Set(clauses.flat())) bump(wordPosts, w)
    for (const run of new Set(clauses.flatMap((c) => [...runsOf(3, c), ...runsOf(4, c)]))) bump(phrasePosts, run)

    const found = emojiOf(own)
    if (found.length > 0) withFace += 1
    for (const [symbol, times] of Object.entries(R.countBy(R.identity, found))) {
      const f = faces.get(symbol) ?? { times: 0, posts: 0 }
      faces.set(symbol, { times: f.times + times, posts: f.posts + 1 })
    }

    const opener = clauses[0]?.slice(0, 2).join(' ')
    if (opener) bump(openers, opener)
    const lines = own.split('\n').filter((l) => l.trim() !== '')
    const lastLine = (lines[lines.length - 1] ?? '').trim().toLowerCase()
    if (
      lines.length > 1 &&
      lastLine.split(/\s+/).length <= 4 &&
      /\p{L}/u.test(lastLine) &&
      !/https?:|www\./.test(lastLine)
    )
      bump(closers, lastLine)

    sentences += own.split(/[.!?]+(?:\s+|$)|\n+/).filter((s) => /\p{L}/u.test(s)).length
    shouted += own.split(/\s+/).filter((w) => SHOUTED.test(w.replace(/[^\p{L}]/gu, ''))).length
    if (/^\P{L}*\p{Ll}/u.test(own)) share.lower += 1
    if (/[\p{L}\p{N}]$/u.test(own)) share.bare += 1
    if (own.includes('!')) share.exclaim += 1
    if (own.includes('?')) share.question += 1
    if (/\.{3}|…/.test(own)) share.ellipsis += 1
    if (/https?:\/\//.test(own)) share.link += 1
    if (SWEARING.test(own)) share.swearing += 1
  }

  const lengths = posts.map((p) => p.words).sort((a, b) => a - b)
  const words = R.sum(lengths)
  const of = (n: number): number => n / Math.max(1, written)
  const theirs = [...wordPosts].filter(([w, n]) => n >= 2 && w.length >= 3 && wordAuthors.get(w) === 1)
  const lo = Math.max(4, quantile(lengths, 0.25))
  return {
    words,
    vocabulary: wordPosts.size,
    topWords: top(15, 2, new Map([...wordPosts].filter(([w]) => isSubjectWord(w)))),
    onlyTheirs: top(12, 2, new Map(theirs)),
    onlyTheirsCount: theirs.length,
    phrases: R.take(12, dropOverlapping(top(60, 3, phrasePosts))),
    emoji: R.pipe(
      (m: typeof faces) => [...m].map(([symbol, f]): EmojiUse => ({ symbol, ...f })),
      (xs: EmojiUse[]) => R.sortWith<EmojiUse>([R.descend((e) => e.times), R.ascend((e) => e.symbol)], xs),
      (xs: EmojiUse[]) => R.take(12, xs)
    )(faces),
    emojiPosts: of(withFace),
    p10: quantile(lengths, 0.1),
    median: quantile(lengths, 0.5),
    p90: quantile(lengths, 0.9),
    longest: lengths[lengths.length - 1] ?? 0,
    oneLiners: lengths.filter((n) => n <= 8).length / Math.max(1, lengths.length),
    sentenceWords: words / Math.max(1, sentences),
    lowerStart: of(share.lower),
    bareEnding: of(share.bare),
    exclaim: of(share.exclaim),
    question: of(share.question),
    ellipsis: of(share.ellipsis),
    link: of(share.link),
    quoting: share.quoting / Math.max(1, posts.length),
    swearing: of(share.swearing),
    capsPerThousand: (1000 * shouted) / Math.max(1, words),
    openers: top(6, 3, openers),
    closers: top(6, 3, closers),
    samples: pickSamples(posts, lo, Math.max(lo + 6, Math.min(80, quantile(lengths, 0.75)))),
  }
})
