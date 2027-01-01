import * as R from 'ramda'
import { subjectsOf, type Background } from './subjects.ts'
import type { Archive, Award, Conversation, Counter, Post, Term } from './types.ts'

/** Below this many posts a poster gets a slim page: no subjects and no activity charts. */
export const FULL_PAGE_POSTS = 10

type Pair = readonly [number, number]
export type Ranked = readonly Pair[]

export type ThreadFav = { readonly topicId: number; readonly posts: number; readonly sample: Post }

export type Poster = {
  readonly id: number
  readonly name: string
  readonly posts: readonly Post[]
  readonly full: boolean
  readonly first: Post
  readonly last: Post
  readonly words: number
  readonly started: number
  readonly quoted: number
  readonly thanked: number
  readonly threadCount: number
  readonly threads: readonly ThreadFav[]
  readonly boards: Ranked
  readonly quotes: Ranked
  readonly quotedBy: Ranked
  readonly neighbours: Ranked
  readonly subjects: { readonly words: readonly Term[]; readonly phrases: readonly Term[] }
  /** [year, month 1-12] -> posts, keyed as year * 12 + month - 1. */
  readonly months: Counter
  readonly hours: readonly number[]
  readonly weekdays: readonly number[]
  readonly awards: readonly Award[]
}

const day = (p: Post): number => Math.floor(p.at / 86400)
const date = (p: Post): Date => new Date(p.at * 1000)

const ranked = (m: ReadonlyMap<number, number> | undefined, limit: number): Ranked =>
  R.pipe(
    (x: ReadonlyMap<number, number>): Pair[] => [...x],
    (xs: Pair[]) => R.sortWith<Pair>([R.descend(([, n]) => n), R.ascend(([id]) => id)], xs),
    (xs: Pair[]) => R.take(limit, xs)
  )(m ?? new Map<number, number>())

const tally = <T>(key: (x: T) => number, xs: readonly T[]): Counter =>
  xs.reduce((m, x) => m.set(key(x), (m.get(key(x)) ?? 0) + 1), new Map<number, number>())

const histogram = (size: number, key: (p: Post) => number, posts: readonly Post[]): number[] =>
  posts.reduce((h, p) => R.adjust(key(p), R.inc, h), R.repeat(0, size))

const best = <T>(score: (x: T) => number, xs: readonly T[]): T | undefined =>
  xs.reduce<T | undefined>((b, x) => (b === undefined || score(x) > score(b) ? x : b), undefined)

const plural = (n: number, one: string, many = `${one}s`): string =>
  `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`

type AwardRule = (ctx: {
  readonly posts: readonly Post[]
  readonly archive: Archive
  readonly talk: Conversation
}) => Award | undefined

const award = (key: string, emoji: string, name: string, citation: string, post: Post): Award => ({
  key,
  emoji,
  name,
  citation,
  post,
})

/**
 * The awards. Each rule looks at one poster's posts and either names a winning post or stays quiet.
 * They only ever celebrate: a rule with nothing nice to say returns undefined.
 */
const AWARD_RULES: readonly AwardRule[] = [
  ({ posts, talk }) => {
    const p = best((x) => talk.quotedBy.get(x.id) ?? 0, posts)
    const n = p ? (talk.quotedBy.get(p.id) ?? 0) : 0
    return p && n >= 2
      ? award(
          'quotable',
          '💬',
          'The Quotable',
          `Their most-quoted post: ${plural(n, 'reply', 'replies')} quoted it.`,
          p
        )
      : undefined
  },
  ({ posts, talk }) => {
    const p = best((x) => talk.thankedBy.get(x.id) ?? 0, posts)
    const n = p ? (talk.thankedBy.get(p.id) ?? 0) : 0
    return p && n >= 1
      ? award('obliged', '🤝', 'Much Obliged', `${plural(n, 'person', 'people')} quoted this post to say thanks.`, p)
      : undefined
  },
  ({ posts, talk }) => {
    const openers = posts.filter((p) => talk.topicInfo.get(p.topicId)?.firstPostId === p.id)
    const p = best((x) => talk.topicInfo.get(x.topicId)?.posts ?? 0, openers)
    const replies = p ? (talk.topicInfo.get(p.topicId)?.posts ?? 1) - 1 : 0
    return p && replies >= 5
      ? award(
          'starter',
          '🔥',
          'Conversation Starter',
          `Opened their longest-running thread: ${plural(replies, 'reply', 'replies')} followed.`,
          p
        )
      : undefined
  },
  ({ posts }) => {
    const p = best((x) => x.words, posts)
    return p && p.words >= 150
      ? award(
          'opus',
          '📜',
          'Magnum Opus',
          `Their longest post: ${plural(p.words, 'word')} of their own, quotes not counted.`,
          p
        )
      : undefined
  },
  ({ posts, archive, talk }) => {
    const mine = new Set(posts.map((p) => p.id))
    const idx = talk.firstReplies.get(posts[0]?.authorId ?? -1) ?? []
    const replies = idx.map((i) => archive.posts[i]).filter((p): p is Post => !!p && mine.has(p.id))
    const p = best((x) => x.at, replies)
    return p && replies.length >= 3
      ? award(
          'responder',
          '🚀',
          'First Responder',
          `First to reply in ${plural(replies.length, 'thread')} someone else started. This is the latest.`,
          p
        )
      : undefined
  },
  ({ posts }) => {
    const perDay = tally(day, posts)
    const top = best(([, n]) => n, [...perDay])
    const p = top ? posts.find((x) => day(x) === top[0]) : undefined
    return p && top && top[1] >= 5
      ? award(
          'roll',
          '🎲',
          'On a Roll',
          `Their busiest day: ${plural(top[1], 'post')} on ${date(p).toISOString().slice(0, 10)}. It began with this one.`,
          p
        )
      : undefined
  },
  ({ posts }) => {
    const first = posts[0]
    const last = posts[posts.length - 1]
    const years = first && last ? (last.at - first.at) / (365.25 * 86400) : 0
    return last && years >= 1
      ? award(
          'haul',
          '🧭',
          'The Long Haul',
          `Still posting ${years.toFixed(1)} years after their first archived post. This is the latest.`,
          last
        )
      : undefined
  },
  ({ posts }) =>
    posts[0] ? award('first', '🌅', 'First Light', 'Their earliest post in the archive.', posts[0]) : undefined,
]

const favouriteThreads = (posts: readonly Post[], limit: number): ThreadFav[] =>
  R.pipe(
    (ps: readonly Post[]) => R.groupBy((p: Post) => String(p.topicId), ps),
    (groups): Post[][] => Object.values(groups).map((ps) => ps ?? []),
    R.map((ps: Post[]) => ({
      topicId: ps[0]?.topicId ?? 0,
      posts: ps.length,
      sample: best((p) => p.words, ps) as Post,
      latest: ps[ps.length - 1]?.at ?? 0,
    })),
    (ts) => R.sortWith([R.descend((t) => t.posts), R.descend((t) => t.latest)], ts),
    (ts) => R.take(limit, ts)
  )(posts)

/** Everything one poster page shows. `mine` must be that poster's posts, oldest first. */
export const describePoster = R.curry(
  (archive: Archive, talk: Conversation, bg: Background, id: number, mine: readonly Post[]): Poster => {
    const full = mine.length >= FULL_PAGE_POSTS
    const forumOf = (p: Post): number => archive.topics.get(p.topicId)?.forumId ?? 0
    const sum = (m: Counter): number => R.sum(mine.map((p) => m.get(p.id) ?? 0))
    return {
      id,
      name: archive.authors.get(id) ?? `Member ${id}`,
      posts: mine,
      full,
      first: mine[0] as Post,
      last: mine[mine.length - 1] as Post,
      words: R.sum(mine.map((p) => p.words)),
      started: mine.filter((p) => talk.topicInfo.get(p.topicId)?.firstPostId === p.id).length,
      quoted: sum(talk.quotedBy),
      thanked: sum(talk.thankedBy),
      threadCount: new Set(mine.map((p) => p.topicId)).size,
      threads: favouriteThreads(mine, 10),
      boards: ranked(tally(forumOf, mine), 100),
      quotes: ranked(talk.quotesGiven.get(id), 8),
      quotedBy: ranked(talk.quotesReceived.get(id), 8),
      neighbours: ranked(talk.neighbours.get(id), 8),
      subjects: full ? subjectsOf(bg, archive.topics, mine) : { words: [], phrases: [] },
      months: tally((p) => date(p).getUTCFullYear() * 12 + date(p).getUTCMonth(), mine),
      hours: histogram(24, (p) => date(p).getUTCHours(), mine),
      weekdays: histogram(7, (p) => (date(p).getUTCDay() + 6) % 7, mine),
      awards: AWARD_RULES.map((rule) => rule({ posts: mine, archive, talk })).filter(
        (a): a is Award => a !== undefined
      ),
    }
  }
)
