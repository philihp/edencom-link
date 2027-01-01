import * as R from 'ramda'
import type { Poster } from './poster.ts'
import type { Counted, Style } from './voice.ts'

export type SkillContext = {
  readonly slug: string
  /** "2026", or "2006 to 2026" for the whole archive. */
  readonly period: string
  readonly poster: Poster
  readonly style: Style
  readonly boardName: (forumId: number) => string
  readonly topicTitle: (topicId: number) => string
  readonly authorName: (authorId: number) => string
  /**
   * The copy shown to people the owner shared the page with: the names of the members they talk
   * with and their verbatim example posts are left out. The owner's own copy has both.
   */
  readonly shared?: boolean
}

const pct = (x: number): string => `${Math.round(100 * x)}%`
const list = (xs: readonly string[]): string => xs.join(', ')
const quoted = (xs: readonly Counted[], n: number): string => list(R.take(n, xs).map(([w]) => `"${w}"`))
const bullets = (xs: readonly (string | false)[]): string =>
  xs
    .filter((x): x is string => x !== false && x !== '')
    .map((x) => `- ${x}`)
    .join('\n')
const section = (title: string, body: string): string => (body.trim() === '' ? '' : `## ${title}\n\n${body}\n`)

/** Pick the sentence that fits the measured share: a habit, its absence, or something in between. */
const habit = (x: number, high: number, low: number, often: string, rarely: string, mixed = ''): string =>
  x >= high ? often : x <= low ? rarely : mixed

const peakHours = (hours: readonly number[]): string => {
  const ranked = R.sortBy(
    ([, n]) => -n,
    hours.map((n, h) => [h, n] as const)
  )
  return list(R.take(3, ranked).map(([h]) => `${String(h).padStart(2, '0')}:00`))
}

/** Their own post, cut to a readable length and fenced so it cannot be mistaken for instructions. */
const sample = (own: string): string => {
  const text = own.replace(/\n{3,}/g, '\n\n').trim()
  const cut = text.length > 500 ? `${text.slice(0, 500).replace(/\s+\S*$/, '')} …` : text
  return cut
    .split('\n')
    .map((l) => `> ${l}`.trimEnd())
    .join('\n')
}

/**
 * The SKILL.md for one pilot: every line is a measurement turned into an instruction.
 * Nothing is invented; a habit with too little evidence is left out.
 */
export const skillOf = (c: SkillContext): string => {
  const { poster: p, style: s } = c
  const posts = p.posts.length
  const total = Math.max(1, posts)
  const boards = R.take(4, p.boards).map(([id, n]) => `${c.boardName(id)} (${pct(n / total)})`)
  const threads = R.take(3, p.threads).map((t) => `"${c.topicTitle(t.topicId)}"`)
  const friends = R.uniq([...p.quotes, ...p.neighbours].map(([id]) => c.authorName(id)))
  const faces = R.take(5, s.emoji).map((e) => e.symbol)
  const every = s.emojiPosts > 0 ? Math.max(1, Math.round(1 / s.emojiPosts)) : 0

  const shape = bullets([
    `Length: about ${s.median} ${s.median === 1 ? 'word' : 'words'}. Most posts run ${s.p10} to ${s.p90} words; the longest was ${s.longest.toLocaleString('en-US')}.`,
    habit(
      s.oneLiners,
      0.5,
      0.15,
      `A one-line reply is the normal case: ${pct(s.oneLiners)} of posts are 8 words or fewer.`,
      `Rarely a one-liner (${pct(s.oneLiners)} of posts are 8 words or fewer). Give the thought room.`,
      `${pct(s.oneLiners)} of posts are one-liners of 8 words or fewer; the rest are longer.`
    ),
    `Sentences: about ${Math.max(1, Math.round(s.sentenceWords))} words each.`,
    habit(
      s.lowerStart,
      0.5,
      0.15,
      `Start in lower case. They skip the opening capital in ${pct(s.lowerStart)} of posts.`,
      `Use a normal capital at the start (only ${pct(s.lowerStart)} of posts start in lower case).`,
      `Mix it: ${pct(s.lowerStart)} of posts start in lower case.`
    ),
    habit(
      s.bareEnding,
      0.6,
      0.3,
      `Leave the last sentence bare, with no full stop (${pct(s.bareEnding)} of posts end that way).`,
      `Finish with proper punctuation (only ${pct(s.bareEnding)} of posts end without any).`,
      `About half the time the post ends without a full stop (${pct(s.bareEnding)}).`
    ),
    habit(
      s.exclaim,
      0.25,
      0.05,
      `Exclamation marks are welcome: ${pct(s.exclaim)} of posts have one.`,
      `Almost never an exclamation mark (${pct(s.exclaim)} of posts).`
    ),
    s.question >= 0.25 && `Asks questions often: ${pct(s.question)} of posts have one.`,
    s.ellipsis >= 0.15 && `Trails off with "..." in ${pct(s.ellipsis)} of posts.`,
    s.capsPerThousand >= 15 &&
      `SHOUTS a word now and then: about ${Math.round(s.capsPerThousand)} all-capitals words per 1,000.`,
    habit(s.swearing, 0.1, 0.01, `Swears freely (${pct(s.swearing)} of posts).`, `Keeps it clean: almost no swearing.`),
    s.link >= 0.2 && `Brings links: ${pct(s.link)} of posts have one.`,
    habit(
      s.quoting,
      0.4,
      0.05,
      `Usually answers a quote (${pct(s.quoting)} of posts): quote the post being answered, then reply under it.`,
      `Rarely quotes anyone; just says it.`
    ),
    faces.length === 0 || s.emojiPosts < 0.02
      ? 'No emoji or emoticons; they use one in fewer than 1 post in 50.'
      : `Emoji and emoticons: ${list(faces)}, in about 1 post in ${every}. Use no others.`,
  ])

  const words = bullets([
    p.subjects.words.length > 0 && `Signature words: ${list(R.take(12, p.subjects.words).map((t) => t.term))}.`,
    p.subjects.phrases.length > 0 &&
      `Signature phrases: ${list(R.take(8, p.subjects.phrases).map((t) => `"${t.term}"`))}.`,
    s.phrases.length > 0 && `Phrases they repeat: ${quoted(s.phrases, 8)}.`,
    s.openers.length > 0 && `Ways they open a post: ${quoted(s.openers, 5)}.`,
    s.closers.length > 0 && `Ways they sign off: ${quoted(s.closers, 4)}.`,
    s.onlyTheirs.length > 0 && `Words nobody else on the forum used: ${list(R.take(8, s.onlyTheirs).map(([w]) => w))}.`,
    `Vocabulary: ${s.vocabulary.toLocaleString('en-US')} different words over ${s.words.toLocaleString('en-US')} written.`,
  ])

  const where = bullets([
    boards.length > 0 && `Sections: ${list(boards)}.`,
    threads.length > 0 && `Home threads: ${list(threads)}.`,
    !c.shared && friends.length > 0 && `Talks with: ${list(R.take(6, friends))}.`,
    `Most active around ${peakHours(p.hours)} EVE time.`,
    ...R.take(4, p.subjects.words)
      .filter((t) => t.boards[0] !== undefined)
      .map((t) => `Says "${t.term}" mostly in ${c.boardName(t.boards[0]?.[0] ?? 0)}.`),
  ])

  const examples = c.shared ? '' : s.samples.map((x) => sample(x.own)).join('\n\n')

  return `---
name: voice-of-${c.slug}
description: Write a forum post in the voice of ${p.name}, a Goonswarm pilot, as measured from ${posts.toLocaleString('en-US')} of their posts (${c.period}). Use when asked to post, reply or joke "like ${p.name}".
---

# Posting like ${p.name}

This is a style sheet measured from ${posts.toLocaleString('en-US')} posts ${p.name} made on the members' forum (${c.period}). Every line below is a count, not an opinion. It is an impression for fun among goons who know them: say it is an imitation, never post it as ${p.name}, and never use it to put words in their mouth about real people or events. For goon culture, slang and the hard rules, use the goon-voice skill with this one.

${section('Shape of a post', shape)}
${section('Words', words)}
${section('Where and when they post', where)}
${section('Their own posts, for the rhythm', examples === '' ? '' : `Do not reuse these; match their length, punctuation and tone.\n\n${examples}`)}
## How to write one

1. Pick a subject they would post about, in a section they post in (see above).
2. Write it at their length, with their capitals and punctuation.
3. Use one or two signature words or phrases where they fit. Do not stack them.
4. Add an emoji or emoticon only at the rate given above.
5. ${c.shared ? 'Read it back against the numbers above.' : 'Read it against the examples.'} If it is longer, tidier or politer than they are, cut it back.
`.replace(/\n{3,}/g, '\n\n')
}
