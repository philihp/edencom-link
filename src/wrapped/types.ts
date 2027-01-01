export type Forum = {
  readonly id: number
  readonly parentId: number | null
  readonly name: string
  readonly url: string
}

export type Topic = {
  readonly id: number
  readonly forumId: number
  readonly title: string
  readonly url: string
}

/** A post with its text already split into the author's own words and the text they quoted. */
export type Post = {
  readonly id: number
  readonly topicId: number
  readonly authorId: number
  /** Unix seconds, UTC. */
  readonly at: number
  /** The post without quote blocks. */
  readonly own: string
  /** The text of each top-level quote block. */
  readonly quotes: readonly string[]
  /** Word count of `own`. */
  readonly words: number
}

export type Archive = {
  readonly meta: ReadonlyMap<string, string>
  readonly forums: ReadonlyMap<number, Forum>
  readonly topics: ReadonlyMap<number, Topic>
  readonly authors: ReadonlyMap<number, string>
  /** Ordered by topic, then by post id (the order they appear on the forum). */
  readonly posts: readonly Post[]
}

export type Counter = Map<number, number>
export type PairCounter = Map<number, Counter>

export type TopicInfo = {
  readonly starterId: number
  readonly firstPostId: number
  readonly posts: number
}

/** What one pass over all threads finds out about who talks to whom. */
export type Conversation = {
  readonly topicInfo: ReadonlyMap<number, TopicInfo>
  /** quotesGiven.get(a).get(b): posts by a that quote a post by b. */
  readonly quotesGiven: PairCounter
  readonly quotesReceived: PairCounter
  /** neighbours.get(a).get(b): times a post by a sits directly before or after one by b. */
  readonly neighbours: PairCounter
  /** Post id -> posts by other people that quote it. */
  readonly quotedBy: Counter
  /** Post id -> quoting replies by other people that say thanks. */
  readonly thankedBy: Counter
  /** Author id -> their first replies in threads someone else started (post indexes). */
  readonly firstReplies: ReadonlyMap<number, readonly number[]>
  readonly quoteBlocks: number
  readonly quoteBlocksMatched: number
}

export type Term = {
  readonly term: string
  /** Posts by this author that contain the term. */
  readonly posts: number
  readonly z: number
  /** [forum id, posts] for the boards where they use it most. */
  readonly boards: readonly (readonly [number, number])[]
}

export type Award = {
  readonly key: string
  readonly name: string
  readonly emoji: string
  /** Why this post won, as a sentence. */
  readonly citation: string
  readonly post: Post
}

export type PosterSummary = {
  readonly id: number
  readonly name: string
  readonly posts: number
  readonly started: number
  readonly quoted: number
  readonly thanked: number
  readonly boards: number
  readonly first: number
  readonly last: number
  readonly awards: number
}
