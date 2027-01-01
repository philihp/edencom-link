import { DatabaseSync } from 'node:sqlite'

import { countWords, splitQuotes } from './text.ts'
import type { Archive, Forum, Post, Topic } from './types.ts'

type Row = Record<string, string | number | null>

const toForum = (r: Row): Forum => ({
  id: Number(r.id),
  parentId: r.parent_id === null ? null : Number(r.parent_id),
  name: String(r.name),
  url: String(r.url),
})

const toTopic = (r: Row): Topic => ({
  id: Number(r.id),
  forumId: Number(r.forum_id),
  title: String(r.title),
  url: String(r.url),
})

const toPost = (r: Row): Post => {
  const { own, quotes } = splitQuotes(String(r.body))
  return {
    id: Number(r.id),
    topicId: Number(r.topic_id),
    authorId: Number(r.author_id),
    at: Number(r.posted_at ?? 0),
    own,
    quotes,
    words: countWords(own),
  }
}

const byId = <T extends { id: number }>(xs: readonly T[]): Map<number, T> => new Map(xs.map((x) => [x.id, x]))

/**
 * Read the whole forum archive (the SQLite file gsf-index keeps). The connection is READ-ONLY
 * and `query_only` is set on top of it, so nothing here can write to the archive; everything is
 * read inside one transaction, so a sync that is writing at the same time cannot give us half a
 * page (WAL mode lets the reader and the writer work side by side).
 */
export const loadArchive = (path: string): Archive => {
  const db = new DatabaseSync(path, { readOnly: true })
  db.exec('PRAGMA query_only = ON; BEGIN')
  try {
    const all = (sql: string): Row[] => db.prepare(sql).all() as Row[]
    const posts: Post[] = []
    const rows = db
      .prepare('SELECT id, topic_id, author_id, posted_at, body FROM post ORDER BY topic_id, id')
      .iterate() as Iterable<Row>
    for (const r of rows) posts.push(toPost(r))
    return {
      meta: new Map(all('SELECT key, value FROM meta').map((r) => [String(r.key), String(r.value)])),
      forums: byId(all('SELECT id, parent_id, name, url FROM forum').map(toForum)),
      topics: byId(all('SELECT id, forum_id, title, url FROM topic').map(toTopic)),
      authors: new Map(all('SELECT id, name FROM author').map((r) => [Number(r.id), String(r.name)])),
      posts,
    }
  } finally {
    db.exec('COMMIT')
    db.close()
  }
}
