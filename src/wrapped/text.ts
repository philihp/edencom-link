import * as R from 'ramda'

const QUOTE_OPEN = '[quote]'
const QUOTE_CLOSE = '[/quote]'
const QUOTE_HEADER = /, said:\s*$/

/**
 * Split a stored post body into the author's own text and the top-level quote blocks.
 * gsf-index.sh puts `[quote]` and `[/quote]` on lines of their own; quotes can nest.
 * A rare "Name, on DATE, said:" line right above a quote belongs to the quote, not the author.
 */
export const splitQuotes = (body: string): { own: string; quotes: string[] } => {
  if (!body.includes(QUOTE_OPEN)) return { own: body.trim(), quotes: [] }
  const own: string[] = []
  const quotes: string[] = []
  let current: string[] = []
  let depth = 0
  for (const line of body.split('\n')) {
    const t = line.trim()
    if (t === QUOTE_OPEN) {
      if (depth === 0) {
        current = []
        while (own.length > 0 && own[own.length - 1]?.trim() === '') own.pop()
        if (QUOTE_HEADER.test(own[own.length - 1] ?? '')) own.pop()
      }
      depth += 1
    } else if (t === QUOTE_CLOSE) {
      if (depth === 1) quotes.push(current.join('\n').trim())
      depth = Math.max(0, depth - 1)
    } else if (depth === 0) own.push(line)
    else if (depth === 1) current.push(line)
  }
  if (depth > 0) quotes.push(current.join('\n').trim())
  return { own: own.join('\n').trim(), quotes: quotes.filter((q) => q !== '') }
}

/** Letters and digits only, lower case: what two copies of the same text have in common. */
export const normalize = (s: string): string => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '')

export const countWords = (s: string): number => s.match(/\S+/g)?.length ?? 0

export const excerpt = R.curry((max: number, s: string): string => {
  // Rules drawn with ----- or ===== say nothing in an excerpt.
  const flat = s
    .replace(/([^\p{L}\p{N}\s])\1{3,}/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  return flat.length <= max ? flat : `${flat.slice(0, max).replace(/\s+\S*$/, '')}…`
})

export const SAYS_THANKS = /\b(thanks|thank\s+you|thankyou|thx|ty|cheers|appreciated?|legend)\b/i

// prettier-ignore
export const STOP_WORDS = new Set(`a about above after again against all also am an and any are aren't as at be because been
before being below between both but by can can't cannot could couldn't did didn't do does doesn't doing don't down
during each either else even ever every few for from further get gets getting go goes going gone got had hadn't has
hasn't have haven't having he he'd he'll he's her here here's hers herself him himself his how how's however i i'd
i'll i'm i've if in into is isn't it it's its itself just let's like made make makes many may me might more most much
must mustn't my myself no nor not now of off on once one only onto or other ought our ours ourselves out over own
really same say says said shall shan't she she'd she'll she's should shouldn't since so some still such than that
that's the their theirs them themselves then there there's these they they'd they'll they're they've thing things
this those though through to too two under until up upon us use used using very was wasn't way we we'd we'll we're
we've well were weren't what what's when when's where where's whether which while who who's whom why why's will with
within without won't would wouldn't yes yet you you'd you'll you're you've your yours yourself yourselves
dont doesnt didnt cant wont isnt arent wasnt werent im ive id ill youre youve thats theres theyre whats hes shes lets
couldnt wouldnt shouldnt havent hasnt aint gonna wanna gotta ok okay yeah yep nope lol etc via per vs
quote spoiler http https www com net org html php jpg png gif attached thumbnails edited
know think see want need take look come back got one two three first new good right sure actually
something anything nothing everything someone anyone everyone people lot bit kind sort will can
day days time times year years today yesterday week weeks month months ago last next`.split(/\s+/))

const URL = /https?:\/\/\S+|www\.\S+/g
// Numbers are matched too, so that they break a phrase: "donation 5,000 isk" is not "donation isk".
const WORD = /[\p{L}\p{N}][\p{L}\p{N}'-]*/gu

const cleanWord = (w: string): string => w.replace(/^['-]+|['-]+$/g, '').replace(/'s$/, '')
const isSubject = (w: string): boolean => w.length >= 2 && w.length <= 24 && /^\p{L}/u.test(w) && !STOP_WORDS.has(w)

/**
 * The distinct words and two-word phrases of one post, stop words removed.
 * Sets, not counts: a term scores once per post, so one long or copy-pasted post cannot dominate.
 */
export const termsOf = (own: string): { words: Set<string>; phrases: Set<string> } => {
  const words = new Set<string>()
  const phrases = new Set<string>()
  const lines = own
    .toLowerCase()
    .replace(URL, ' ')
    .replaceAll('’', "'")
    .split(/[\n.!?;:()]+/)
  for (const line of lines) {
    let prev = ''
    for (const raw of line.match(WORD) ?? []) {
      const w = cleanWord(raw)
      const ok = isSubject(w)
      if (ok) {
        words.add(w)
        if (prev !== '' && prev !== w) phrases.add(`${prev} ${w}`)
      }
      prev = ok ? w : ''
    }
  }
  return { words, phrases }
}

/**
 * A post as runs of consecutive words, lower case, stop words kept: the raw material for
 * vocabulary counts and for phrases such as "contract is up". A run ends at a line break,
 * at sentence punctuation and at a number.
 */
export const clausesOf = (own: string): string[][] =>
  own
    .toLowerCase()
    .replace(URL, ' ')
    .replaceAll('’', "'")
    .split(/[\n.!?;:()]+/)
    .flatMap((line) =>
      (line.match(WORD) ?? []).reduce<string[][]>(
        (runs, raw) => {
          const w = cleanWord(raw)
          if (w !== '' && /^\p{L}/u.test(w)) runs[runs.length - 1]?.push(w)
          else runs.push([])
          return runs
        },
        [[]]
      )
    )
    .filter((run) => run.length > 0)
