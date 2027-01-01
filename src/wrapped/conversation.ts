import { normalize, SAYS_THANKS } from './text.ts'
import type { Conversation, Counter, PairCounter, Post, TopicInfo } from './types.ts'

/** Author id 0 is "no profile link": guests and deleted members, all under one row. */
export const GUEST = 0

const NEEDLE = 60
const MIN_NEEDLE = 12

const bump = (m: Counter, k: number): void => void m.set(k, (m.get(k) ?? 0) + 1)

const bumpPair = (m: PairCounter, a: number, b: number): void => {
  const inner = m.get(a) ?? new Map<number, number>()
  if (inner.size === 0) m.set(a, inner)
  bump(inner, b)
}

/**
 * Which earlier post of the thread does this quote come from?
 * The archive does not keep the quoted member's name, so we look for the nearest earlier post
 * whose own text contains the start of the quote (compared on letters and digits only).
 */
const findSource = (quote: string, norms: readonly string[], before: number): number => {
  const needle = normalize(quote).slice(0, NEEDLE)
  if (needle.length < MIN_NEEDLE) return -1
  for (let j = before - 1; j >= 0; j -= 1) if (norms[j]?.includes(needle)) return j
  return -1
}

/**
 * One pass over every thread. Posts arrive ordered by topic, then by id, so a thread is a run.
 * Written as a loop on purpose: it visits a few hundred thousand posts and fills six counters.
 * Every post can be the source of a quote, but only posts that `counts` accepts are counted:
 * that is how one year is measured without losing the older posts its replies quote.
 */
export const readConversations = (posts: readonly Post[], counts: (p: Post) => boolean = () => true): Conversation => {
  const topicInfo = new Map<number, TopicInfo>()
  const quotesGiven: PairCounter = new Map()
  const quotesReceived: PairCounter = new Map()
  const neighbours: PairCounter = new Map()
  const quotedBy: Counter = new Map()
  const thankedBy: Counter = new Map()
  const firstReplies = new Map<number, number[]>()
  let quoteBlocks = 0
  let quoteBlocksMatched = 0

  for (let start = 0; start < posts.length;) {
    const first = posts[start] as Post
    let end = start
    while (end < posts.length && posts[end]?.topicId === first.topicId) end += 1
    const thread = posts.slice(start, end)
    const norms = thread.map((p) => normalize(p.own))
    topicInfo.set(first.topicId, {
      starterId: first.authorId,
      firstPostId: first.id,
      posts: thread.length,
    })

    const reply = thread[1]
    if (reply && reply.authorId !== first.authorId && reply.authorId !== GUEST && counts(reply)) {
      firstReplies.set(reply.authorId, [...(firstReplies.get(reply.authorId) ?? []), start + 1])
    }

    thread.forEach((p, i) => {
      if (!counts(p)) return
      const prev = thread[i - 1]
      if (prev && prev.authorId !== p.authorId && prev.authorId !== GUEST && p.authorId !== GUEST) {
        bumpPair(neighbours, p.authorId, prev.authorId)
        bumpPair(neighbours, prev.authorId, p.authorId)
      }
      const sources = new Set<number>()
      for (const quote of p.quotes) {
        quoteBlocks += 1
        const j = findSource(quote, norms, i)
        if (j >= 0) {
          quoteBlocksMatched += 1
          sources.add(j)
        }
      }
      for (const j of sources) {
        const source = thread[j] as Post
        if (source.authorId === p.authorId) continue
        bump(quotedBy, source.id)
        if (SAYS_THANKS.test(p.own)) bump(thankedBy, source.id)
        if (source.authorId === GUEST || p.authorId === GUEST) continue
        bumpPair(quotesGiven, p.authorId, source.authorId)
        bumpPair(quotesReceived, source.authorId, p.authorId)
      }
    })
    start = end
  }

  return {
    topicInfo,
    quotesGiven,
    quotesReceived,
    neighbours,
    quotedBy,
    thankedBy,
    firstReplies,
    quoteBlocks,
    quoteBlocksMatched,
  }
}
