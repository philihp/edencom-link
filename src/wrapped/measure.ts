// The pipeline for one year: the whole archive in, one document per poster and one for the
// index out. Pure apart from the clock it is handed; `src/wrappedExport.ts` does the reading
// and writing around it.
import { ascend, countBy, descend, identity, reject, sortWith, take } from 'ramda'

import { GUEST, readConversations } from './conversation.ts'
import {
  indexDoc,
  posterFile,
  slugOf,
  type Entry,
  type Lookups,
  type WrappedIndexFile,
  type WrappedPosterFile,
} from './doc.ts'
import { describePoster, type Poster } from './poster.ts'
import { skillOf } from './skill.ts'
import { background } from './subjects.ts'
import { clausesOf } from './text.ts'
import type { Archive, Post, Term } from './types.ts'
import { emojiOf, styleOf, vocabularyOf, type Counted, type EmojiUse, type Style } from './voice.ts'

export type Measured = {
  readonly posters: WrappedPosterFile[]
  readonly index: WrappedIndexFile
  readonly stats: { posts: number; posters: number; quoteBlocks: number; quoteBlocksMatched: number }
}

const yearOf = (p: Post): number => new Date(p.at * 1000).getUTCFullYear()

/**
 * People type their own name all the time ("contract to Sir Cuddles"), so it would top every
 * list of theirs. It says nothing about how they write, so words and phrases with it are dropped.
 */
const withoutName = (name: string) => {
  const own = new Set(
    clausesOf(name)
      .flat()
      .filter((w) => w.length >= 3)
  )
  return <T>(said: (x: T) => string, xs: readonly T[]): T[] =>
    xs.filter(
      (x) =>
        !said(x)
          .split(' ')
          .some((w) => own.has(w))
    )
}

const groupByAuthor = (posts: readonly Post[]): Map<number, Post[]> =>
  sortWith<Post>(
    [ascend((p) => p.at), ascend((p) => p.id)],
    reject((p: Post) => p.authorId === GUEST, posts)
  ).reduce((m, p) => {
    const list = m.get(p.authorId)
    if (list) list.push(p)
    else m.set(p.authorId, [p])
    return m
  }, new Map<number, Post[]>())

const countWordAuthors = (byAuthor: ReadonlyMap<number, Post[]>): Map<string, number> => {
  const m = new Map<string, number>()
  for (const mine of byAuthor.values()) {
    const words = new Set(mine.flatMap((p) => [...vocabularyOf(p.own)]))
    for (const w of words) m.set(w, (m.get(w) ?? 0) + 1)
  }
  return m
}

const countBoardEmoji = (posts: readonly Post[]): EmojiUse[] => {
  const m = new Map<string, { times: number; posts: number }>()
  for (const p of posts)
    for (const [symbol, times] of Object.entries(countBy(identity<string>, emojiOf(p.own)))) {
      const e = m.get(symbol) ?? { times: 0, posts: 0 }
      m.set(symbol, { times: e.times + times, posts: e.posts + 1 })
    }
  return take(
    20,
    sortWith<EmojiUse>(
      [descend((e) => e.times)],
      [...m].map(([symbol, e]) => ({ symbol, ...e }))
    )
  )
}

const boardNameOf =
  (archive: Archive) =>
  (forumId: number): string => {
    const f = archive.forums.get(forumId)
    const parent = f?.parentId == null ? undefined : archive.forums.get(f.parentId)
    return f ? (parent ? `${parent.name} › ${f.name}` : f.name) : 'Unknown board'
  }

const lookupsOf = (archive: Archive): Lookups => ({
  authorName: (id) => archive.authors.get(id) ?? `Member ${id}`,
  boardName: boardNameOf(archive),
  boardUrl: (id) => archive.forums.get(id)?.url ?? '#',
  topicTitle: (id) => archive.topics.get(id)?.title ?? `Topic ${id}`,
  topicUrl: (id) => archive.topics.get(id)?.url ?? '#',
  topicBoard: (id) => archive.topics.get(id)?.forumId ?? 0,
  // IP.Board 3 jumps to a post when a topic address carries ?p=POST. Never tested against the
  // forum: the export must not fetch from it.
  postUrl: (p) => {
    const t = archive.topics.get(p.topicId)
    return t ? `${t.url}?p=${p.id}#entry${p.id}` : '#'
  },
})

export const measureYear = (archive: Archive, year: number, minPosts: number, builtAt: Date): Measured => {
  const inPeriod = (p: Post): boolean => yearOf(p) === year
  const talk = readConversations(archive.posts, inPeriod)
  const posts = archive.posts.filter(inPeriod)
  const bg = background(posts)
  const byAuthor = groupByAuthor(posts)
  const wordAuthors = countWordAuthors(byAuthor)
  const lookups = lookupsOf(archive)

  const withPage = sortWith<[number, Post[]]>(
    [descend(([, ps]) => ps.length), ascend(([id]) => id)],
    [...byAuthor]
  ).filter(([, ps]) => ps.length >= minPosts)

  // A page is named for the poster alone ("sir-cuddles"); two names that make the same slug both
  // get their member number added.
  const bare = withPage.map(([id]) => [id, slugOf(archive.authors.get(id) ?? '')] as const)
  const slugCount = countBy(([, slug]: readonly [number, string]) => slug, bare)
  const slugs = new Map(bare.map(([id, slug]) => [id, (slugCount[slug] ?? 0) > 1 ? `${slug}-${id}` : slug]))

  const period = String(year)
  const describe = describePoster(archive, talk, bg)
  const measure = styleOf(wordAuthors)
  const entries = withPage.map(([id, mine], i): Entry => {
    const drop = withoutName(archive.authors.get(id) ?? '')
    const described = describe(id, mine)
    const measured = measure(mine)
    const poster: Poster = {
      ...described,
      subjects: {
        words: drop((t: Term) => t.term, described.subjects.words),
        phrases: drop((t: Term) => t.term, described.subjects.phrases),
      },
    }
    const style: Style = {
      ...measured,
      topWords: drop(([word]: Counted) => word, measured.topWords),
      phrases: drop(([phrase]: Counted) => phrase, measured.phrases),
    }
    const slug = slugs.get(id) as string
    const context = { ...lookups, slug, period, poster, style }
    return {
      slug,
      place: i + 1,
      poster,
      style,
      skill: skillOf(context),
      sharedSkill: skillOf({ ...context, shared: true }),
    }
  })

  return {
    posters: entries.map((e) => posterFile(year, lookups, e)),
    index: {
      year,
      doc: indexDoc(
        lookups,
        {
          period,
          posters: byAuthor.size,
          minPosts,
          matched: `${((100 * talk.quoteBlocksMatched) / Math.max(1, talk.quoteBlocks)).toFixed(1)}%`,
          builtAt: `${builtAt.toISOString().slice(0, 16).replace('T', ' ')} UTC`,
        },
        entries,
        countBoardEmoji(posts)
      ),
    },
    stats: {
      posts: posts.length,
      posters: byAuthor.size,
      quoteBlocks: talk.quoteBlocks,
      quoteBlocksMatched: talk.quoteBlocksMatched,
    },
  }
}
