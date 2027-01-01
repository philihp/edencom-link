// The stored shape of a "Posting Wrapped" page: what `pnpm run wrapped-export` writes as JSON,
// what `pnpm run wrapped-import` loads into wrapped_poster / wrapped_index, and what the
// /2026wrapped pages render. Everything a page shows is resolved to plain text and numbers
// here, so the site needs no forum archive and no lookups of its own.
//
// One poster is TWO documents on purpose:
//   - `doc` is what anyone the owner shared the page with may see.
//   - `ownerDoc` is for the owner alone: the names of the other members they talk with, and the
//     SKILL.md that carries their verbatim example posts and the "Talks with" line.
// The split is made here, at export, so the page for a non-owner never reads the second one.
import { map, sortWith, descend, ascend, take, sum, range, filter, pipe } from 'ramda'

import type { Poster, Ranked } from './poster.ts'
import { excerpt } from './text.ts'
import type { Award, Post, Term } from './types.ts'
import type { Counted, EmojiUse, Style } from './voice.ts'

export type { Counted, EmojiUse }

export type WrappedTerm = { term: string; posts: number; board: string }
export type WrappedPerson = { name: string; times: number }
export type WrappedBoard = { name: string; url: string; posts: number }
export type WrappedThread = { title: string; url: string; board: string; posts: number }
export type WrappedAward = {
  key: string
  emoji: string
  name: string
  citation: string
  /** YYYY-MM-DD, UTC. */
  date: string
  topicTitle: string
  topicUrl: string
  /** Up to 240 characters of the winning post, the poster's own words; empty for a quote only. */
  excerpt: string
  postUrl: string
}
export type WrappedHabits = {
  lowerStart: number
  bareEnding: number
  exclaim: number
  question: number
  ellipsis: number
  link: number
  quoting: number
  swearing: number
  emojiPosts: number
  oneLiners: number
}

export type WrappedPosterDoc = {
  name: string
  posts: number
  perMonth: number[]
  hours: number[]
  weekdays: number[]
  written: { words: number; vocabulary: number; median: number; longest: number; started: number; quoted: number }
  boards: WrappedBoard[]
  threads: WrappedThread[]
  topWords: Counted[]
  signatureWords: WrappedTerm[]
  onlyTheirs: Counted[]
  onlyTheirsCount: number
  phrases: Counted[]
  signaturePhrases: WrappedTerm[]
  openers: Counted[]
  closers: Counted[]
  emoji: EmojiUse[]
  habits: WrappedHabits
  awards: WrappedAward[]
  /** The SKILL.md without the example posts and without the names of other members. */
  skill: string
}

export type WrappedOwnerDoc = {
  quotes: WrappedPerson[]
  quotedBy: WrappedPerson[]
  neighbours: WrappedPerson[]
  /** The whole SKILL.md: up to six verbatim example posts and the "Talks with" line. */
  skill: string
}

export type WrappedIndexCell = { slug: string; name: string; posts: number }
export type WrappedRecord = { label: string; slug: string; name: string; value: string }
export type WrappedIndexRow = {
  place: number
  slug: string
  name: string
  posts: number
  words: number
  vocabulary: number
  board: string
  peakHour: number
  emoji: string
  signature: string
}

export type WrappedIndexDoc = {
  period: string
  /** Everyone who posted in the period, with or without a page. */
  posters: number
  minPosts: number
  /** Share of quote blocks matched to their source, as text ("90.1%"). */
  matched: string
  builtAt: string
  months: string[]
  /** One column per month: its top 20 posters. */
  topOfEach: WrappedIndexCell[][]
  records: WrappedRecord[]
  emoji: EmojiUse[]
  all: WrappedIndexRow[]
}

/** One file of the export, and one row of wrapped_poster. */
export type WrappedPosterFile = {
  year: number
  slug: string
  /** The forum's member number: the archive's author.id, and GICE's `sub`. */
  memberId: number
  name: string
  place: number
  posts: number
  doc: WrappedPosterDoc
  ownerDoc: WrappedOwnerDoc
}

export type WrappedIndexFile = { year: number; doc: WrappedIndexDoc }

export const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** "Kun'mi" -> "kun-mi": the page's address. A colliding slug gets the member number added. */
export const slugOf = (name: string): string =>
  name
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'pilot'

/** What the builders need to turn ids into text. */
export type Lookups = {
  readonly authorName: (authorId: number) => string
  readonly boardName: (forumId: number) => string
  readonly boardUrl: (forumId: number) => string
  readonly topicTitle: (topicId: number) => string
  readonly topicUrl: (topicId: number) => string
  readonly topicBoard: (topicId: number) => number
  readonly postUrl: (p: Post) => string
}

/** A measured poster before it is flattened: what the generator's pipeline hands over. */
export type Entry = {
  readonly slug: string
  readonly place: number
  readonly poster: Poster
  readonly style: Style
  readonly skill: string
  readonly sharedSkill: string
}

const short = excerpt(240)
const isoDate = (at: number): string => new Date(at * 1000).toISOString().slice(0, 10)
const monthOf = (p: Post): number => new Date(p.at * 1000).getUTCMonth()
const num = (n: number): string => n.toLocaleString('en-US')

const termOf =
  (l: Lookups) =>
  (t: Term): WrappedTerm => ({ term: t.term, posts: t.posts, board: l.boardName(t.boards[0]?.[0] ?? 0) })

const peopleOf = (l: Lookups, xs: Ranked): WrappedPerson[] =>
  xs.map(([id, times]) => ({ name: l.authorName(id), times }))

const awardOf =
  (l: Lookups) =>
  (a: Award): WrappedAward => ({
    key: a.key,
    emoji: a.emoji,
    name: a.name,
    citation: a.citation,
    date: isoDate(a.post.at),
    topicTitle: l.topicTitle(a.post.topicId),
    topicUrl: l.topicUrl(a.post.topicId),
    excerpt: short(a.post.own),
    postUrl: l.postUrl(a.post),
  })

const perMonth = (posts: readonly Post[]): number[] =>
  posts.reduce(
    (months, p) => {
      months[monthOf(p)] += 1
      return months
    },
    MONTHS.map(() => 0)
  )

export const posterDoc = (l: Lookups, e: Entry): WrappedPosterDoc => {
  const { poster: p, style: s } = e
  return {
    name: p.name,
    posts: p.posts.length,
    perMonth: perMonth(p.posts),
    hours: [...p.hours],
    weekdays: [...p.weekdays],
    written: {
      words: s.words,
      vocabulary: s.vocabulary,
      median: s.median,
      longest: s.longest,
      started: p.started,
      quoted: p.quoted,
    },
    boards: take(10, p.boards).map(([id, posts]) => ({ name: l.boardName(id), url: l.boardUrl(id), posts })),
    threads: p.threads.map((t) => ({
      title: l.topicTitle(t.topicId),
      url: l.topicUrl(t.topicId),
      board: l.boardName(l.topicBoard(t.topicId)),
      posts: t.posts,
    })),
    topWords: [...s.topWords],
    signatureWords: take(15, p.subjects.words).map(termOf(l)),
    onlyTheirs: [...s.onlyTheirs],
    onlyTheirsCount: s.onlyTheirsCount,
    phrases: [...s.phrases],
    signaturePhrases: take(12, p.subjects.phrases).map(termOf(l)),
    openers: [...s.openers],
    closers: [...s.closers],
    emoji: [...s.emoji],
    habits: {
      lowerStart: s.lowerStart,
      bareEnding: s.bareEnding,
      exclaim: s.exclaim,
      question: s.question,
      ellipsis: s.ellipsis,
      link: s.link,
      quoting: s.quoting,
      swearing: s.swearing,
      emojiPosts: s.emojiPosts,
      oneLiners: s.oneLiners,
    },
    awards: p.awards.map(awardOf(l)),
    skill: e.sharedSkill,
  }
}

export const ownerDoc = (l: Lookups, e: Entry): WrappedOwnerDoc => ({
  quotes: peopleOf(l, e.poster.quotes),
  quotedBy: peopleOf(l, e.poster.quotedBy),
  neighbours: peopleOf(l, e.poster.neighbours),
  skill: e.skill,
})

export const posterFile = (year: number, l: Lookups, e: Entry): WrappedPosterFile => ({
  year,
  slug: e.slug,
  memberId: e.poster.id,
  name: e.poster.name,
  place: e.place,
  posts: e.poster.posts.length,
  doc: posterDoc(l, e),
  ownerDoc: ownerDoc(l, e),
})

type Scored = readonly [Entry, number]

/** The top 20 of each month. */
const topOfEach = (entries: readonly Entry[]): WrappedIndexCell[][] =>
  MONTHS.map((_, month) =>
    pipe(
      map((e: Entry): Scored => [e, e.poster.posts.filter((p) => monthOf(p) === month).length]),
      filter(([, n]: Scored) => n > 0),
      sortWith<Scored>([descend(([, n]) => n), ascend(([e]) => e.place)]),
      take(20),
      map(([e, posts]: Scored): WrappedIndexCell => ({ slug: e.slug, name: e.poster.name, posts }))
    )(entries)
  )

const emojiTimes = (e: Entry): number => sum(e.style.emoji.map((x) => x.times))

const RECORDS: readonly (readonly [string, (e: Entry) => number, string])[] = [
  ['Most posts', (e) => e.poster.posts.length, 'posts'],
  ['Most words written', (e) => e.style.words, 'words'],
  ['Most different words used', (e) => e.style.vocabulary, 'words'],
  ['Most words nobody else said', (e) => e.style.onlyTheirsCount, 'words'],
  ['Longest posts (median)', (e) => e.style.median, 'words'],
  ['Most emoji', emojiTimes, 'times'],
  ['Most quoted', (e) => e.poster.quoted, 'times'],
  ['Most threads started', (e) => e.poster.started, 'threads'],
  ['Most sections posted in', (e) => e.poster.boards.length, 'sections'],
]

const recordsOf = (entries: readonly Entry[]): WrappedRecord[] =>
  RECORDS.flatMap(([label, score, unit]) => {
    const best = sortWith<Entry>([descend(score), ascend((e) => e.place)], entries)[0]
    return best && score(best) > 0
      ? [{ label, slug: best.slug, name: best.poster.name, value: `${num(score(best))} ${unit}` }]
      : []
  })

export type IndexFacts = {
  readonly period: string
  readonly posters: number
  readonly minPosts: number
  readonly matched: string
  readonly builtAt: string
}

export const indexDoc = (
  l: Lookups,
  facts: IndexFacts,
  entries: readonly Entry[],
  boardEmoji: readonly EmojiUse[]
): WrappedIndexDoc => ({
  ...facts,
  months: [...MONTHS],
  topOfEach: topOfEach(entries),
  records: recordsOf(entries),
  emoji: [...boardEmoji],
  all: entries.map((e) => ({
    place: e.place,
    slug: e.slug,
    name: e.poster.name,
    posts: e.poster.posts.length,
    words: e.style.words,
    vocabulary: e.style.vocabulary,
    board: l.boardName(e.poster.boards[0]?.[0] ?? 0),
    peakHour: range(0, 24).reduce((best, h) => ((e.poster.hours[h] ?? 0) > (e.poster.hours[best] ?? 0) ? h : best), 0),
    emoji: e.style.emoji[0]?.symbol ?? '',
    signature: e.poster.subjects.words[0]?.term ?? '',
  })),
})
