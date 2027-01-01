import type { Metadata, Viewport } from 'next'
import Link from 'next/link'
import { notFound } from 'next/navigation'

import type { WrappedAward, WrappedHabits, WrappedPerson } from '@/wrapped/doc'

import { ShareDialog } from '../../asset/shareDialog'
import { shareCardMetadata, shareQuery } from '../../shareCardMetadata'
import { ShareUrlCleanup } from '../../shareUrlCleanup'
import { CARD_HEIGHT, CARD_WIDTH } from '../../ship/[itemId]/card/cardModel'
import { pageShareAccess, resolvePage, resolveViewer, WRAPPED_PATH } from '../access'
import { loadPage } from '../data'
import { isOwner, posterGate, seesOwnerParts } from '../gate'
import {
  Bars,
  CountedTable,
  EmojiTable,
  Forum,
  left,
  num,
  pct,
  right,
  Section,
  SideBySide,
  Table,
  TermTable,
} from '../parts'
import { revokeWrappedShare, saveWrappedShare } from '../shareActions'
import { fetchWrappedShareDialogData } from '../shareData'
import { GiceGate } from '../signIn'
import styles from '../wrapped.module.css'
import { loadWrappedCard } from './card/loadCard'

// One poster's Posting Wrapped 2026 (docs/posting-wrapped.md). PRIVATE BY
// DEFAULT: a member sees their own page and nobody else's. The owner can open
// it with the site's usual share dialog — fully public, a signed link, a
// corporation or an alliance. A visitor who is not signed in gets a link to
// sign in with GICE instead, for a page that exists and for one that does not
// alike; a signed-in member who was not shared with gets a 404.
//
// Two parts of the page are the owner's alone whatever they share: the names
// of the members they talk with, and the SKILL.md that carries their verbatim
// example posts. The shared view does not read them (../data.ts).
export const dynamic = 'force-dynamic'

type PageProps = {
  params: Promise<{ slug: string }>
  searchParams: Promise<{ share?: string }>
}

const PRIVATE_METADATA: Metadata = {
  title: 'Posting Wrapped 2026',
  robots: { index: false, follow: false },
  referrer: 'no-referrer',
}

// The title says nothing the URL didn't unless a signed-out visitor could open
// the page anyway — fully public, or this signed ?share= link — which is also
// the only case that gets the link preview a chat client unfurls.
export const generateMetadata = async ({ params, searchParams }: PageProps): Promise<Metadata> => {
  const { slug } = await params
  const { share } = await searchParams
  const card = await loadWrappedCard(slug, share)
  if (!card) return PRIVATE_METADATA
  return {
    ...(await shareCardMetadata({
      title: card.title,
      typeName: card.title,
      description: card.description,
      imagePath: `${WRAPPED_PATH}/${slug}/card${share ? `?${shareQuery({ share })}` : ''}`,
      width: CARD_WIDTH,
      height: CARD_HEIGHT,
    })),
    robots: { index: false, follow: false },
    referrer: 'no-referrer',
  }
}

export const generateViewport = async ({ params, searchParams }: PageProps): Promise<Viewport> => {
  const { slug } = await params
  const { share } = await searchParams
  const card = await loadWrappedCard(slug, share)
  return card ? { themeColor: card.color } : {}
}

const HOURS = Array.from({ length: 24 }, (_, h) => String(h).padStart(2, '0'))
const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

const HABITS: readonly (readonly [string, keyof WrappedHabits])[] = [
  ['Starts in lower case', 'lowerStart'],
  ['Ends with no full stop', 'bareEnding'],
  ['Has an exclamation mark', 'exclaim'],
  ['Asks a question', 'question'],
  ['Trails off with ...', 'ellipsis'],
  ['Has a link', 'link'],
  ['Quotes someone', 'quoting'],
  ['Swears', 'swearing'],
  ['Has an emoji or emoticon', 'emojiPosts'],
  ['Is 8 words or fewer', 'oneLiners'],
]

const People = ({ xs }: { xs: readonly WrappedPerson[] }) => (
  <Table head={['Poster', 'Times']} rows={xs.map((p) => [left(p.name), right(num(p.times))])} />
)

const AwardBlock = ({ award: a }: { award: WrappedAward }) => (
  <>
    <h3>
      {a.emoji} {a.name}
    </h3>
    <p>
      {a.citation}
      <br />
      <span className={styles.note}>
        {a.date}, in <Forum href={a.topicUrl}>{a.topicTitle}</Forum>: {a.excerpt || '(a quote only)'}{' '}
        <Forum href={a.postUrl}>open post</Forum>
      </span>
    </p>
  </>
)

const WrappedPosterPage = async ({ params, searchParams }: PageProps) => {
  const { slug: rawSlug } = await params
  const { share: shareParam } = await searchParams
  const slug = decodeURIComponent(rawSlug).toLowerCase()

  const { viewer, supabase } = await resolveViewer()
  const page = await resolvePage(slug)
  // The ladder is asked only for someone else's page: the owner needs no share.
  const share = page && !isOwner(viewer, page) ? await pageShareAccess(page, viewer, supabase, shareParam) : null
  const gate = posterGate(viewer, page, share)

  if (gate.kind === 'not-found') notFound()
  if (gate.kind !== 'show') return <GiceGate gate={gate} next={`${WRAPPED_PATH}/${slug}`} />

  const owner = seesOwnerParts(gate)
  const loaded = await loadPage(slug, owner)
  if (!loaded) notFound()
  const { doc: d, ownerDoc } = loaded

  // The share dialog is the owner's own control.
  const shareData = owner && viewer ? await fetchWrappedShareDialogData(supabase, viewer.userId) : null
  const topFace = d.emoji[0]

  return (
    <>
      {shareParam && <ShareUrlCleanup />}

      {viewer?.memberId != null && (
        <p>
          <Link href={WRAPPED_PATH}>Posters 2026</Link>
        </p>
      )}
      <h1>{d.name}</h1>
      <p>
        <b>{num(d.posts)}</b> posts in 2026.{page && ` Place ${num(page.place)} by posts.`}
      </p>
      {shareData && (
        <p>
          <ShareDialog
            subjectLabel="Posting Wrapped page"
            urlPath={`${WRAPPED_PATH}/${slug}`}
            data={shareData}
            save={saveWrappedShare.bind(null, slug)}
            revoke={revokeWrappedShare.bind(null, slug)}
            hint={
              'Only you can see this page until you share it. Whoever you share with sees your 2026 numbers, your words and ' +
              'phrases, your favorite sections and threads by name, and a short excerpt of each award-winning post. ' +
              '“Chatty with” and the example posts in your SKILL.md stay yours alone whatever you choose. ' +
              'This is members-only forum content: “public” shows it to anyone with the address.'
            }
          />
        </p>
      )}
      <hr />

      <Section title="Posts by month">
        <Bars label="Posts by month" labels={MONTHS} values={d.perMonth} barWidth={34} gap={12} />
      </Section>
      <Section title="Written">
        <Table
          head={[
            'Posts',
            'Words',
            'Different words used',
            'Words per post (median)',
            'Longest post',
            'Threads started',
            'Times quoted',
          ]}
          rows={[
            [
              d.posts,
              d.written.words,
              d.written.vocabulary,
              d.written.median,
              d.written.longest,
              d.written.started,
              d.written.quoted,
            ].map((n) => right(num(n))),
          ]}
        />
      </Section>
      <hr />

      <Section title="Time of day (EVE time)">
        <Bars label="Posts by hour of the day" labels={HOURS} values={d.hours} barWidth={18} gap={5} />
      </Section>
      <Section title="Day of the week">
        <Bars label="Posts by day of the week" labels={WEEKDAYS} values={d.weekdays} barWidth={34} gap={12} />
      </Section>
      <hr />

      {d.boards.length > 0 && (
        <Section title="Favorite sections of the forum">
          <Table
            head={['Section', 'Posts', 'Share']}
            rows={d.boards.map((b) => [
              left(<Forum href={b.url}>{b.name}</Forum>),
              right(num(b.posts)),
              right(pct(b.posts / Math.max(1, d.posts))),
            ])}
          />
        </Section>
      )}
      {d.threads.length > 0 && (
        <Section title="Favorite threads">
          <Table
            head={['Thread', 'Section', 'Posts']}
            rows={d.threads.map((t) => [
              left(<Forum href={t.url}>{t.title}</Forum>),
              left(t.board),
              right(num(t.posts)),
            ])}
          />
        </Section>
      )}
      <hr />

      <Section
        title="Words"
        note={`${num(d.written.vocabulary)} different words in ${num(d.written.words)} written. Most used leaves out common words. Signature words are the ones they use far more than the rest of the forum.`}
      >
        <SideBySide
          blocks={[
            {
              title: 'Most used',
              show: d.topWords.length > 0,
              body: <CountedTable head={['Word', 'Posts']} xs={d.topWords} />,
            },
            {
              title: 'Signature words',
              show: d.signatureWords.length > 0,
              body: <TermTable terms={d.signatureWords} />,
            },
            {
              title: `Nobody else said (${num(d.onlyTheirsCount)})`,
              show: d.onlyTheirs.length > 0,
              body: <CountedTable head={['Word', 'Posts']} xs={d.onlyTheirs} />,
            },
          ]}
        />
      </Section>
      {d.phrases.length + d.signaturePhrases.length + d.openers.length + d.closers.length > 0 && (
        <Section title="Common phrases">
          <SideBySide
            blocks={[
              {
                title: 'Said again and again',
                show: d.phrases.length > 0,
                body: <CountedTable head={['Phrase', 'Posts']} xs={d.phrases} />,
              },
              {
                title: 'Signature phrases',
                show: d.signaturePhrases.length > 0,
                body: <TermTable terms={d.signaturePhrases} />,
              },
              {
                title: 'How they open',
                show: d.openers.length > 0,
                body: <CountedTable head={['First words', 'Posts']} xs={d.openers} />,
              },
              {
                title: 'How they sign off',
                show: d.closers.length > 0,
                body: <CountedTable head={['Last line', 'Posts']} xs={d.closers} />,
              },
            ]}
          />
        </Section>
      )}

      <Section title="Emoji and emoticons">
        {topFace ? (
          <>
            <p>
              Most popular: <span className={styles.face}>{topFace.symbol}</span> ({num(topFace.times)} times)
            </p>
            <EmojiTable xs={d.emoji} />
          </>
        ) : (
          <p>None in {num(d.posts)} posts.</p>
        )}
        <p className={styles.note}>
          Emoji and text faces typed into the post. The forum’s own smilies are pictures, and the archive keeps no
          pictures.
        </p>
      </Section>
      <Section title="Habits">
        <Table
          head={['Habit', 'Share of posts']}
          rows={HABITS.map(([label, key]) => [left(label), right(pct(d.habits[key]))])}
        />
      </Section>
      <hr />

      {ownerDoc && ownerDoc.quotes.length + ownerDoc.quotedBy.length + ownerDoc.neighbours.length > 0 && (
        <Section
          title="Chatty with"
          note="Only you see this part, whatever you share: it names other members. A quote is matched to the nearest earlier post in the thread that contains its text."
        >
          <SideBySide
            blocks={[
              { title: 'Quotes most', show: ownerDoc.quotes.length > 0, body: <People xs={ownerDoc.quotes} /> },
              { title: 'Quoted most by', show: ownerDoc.quotedBy.length > 0, body: <People xs={ownerDoc.quotedBy} /> },
              {
                title: 'Posts next to',
                show: ownerDoc.neighbours.length > 0,
                body: <People xs={ownerDoc.neighbours} />,
              },
            ]}
          />
        </Section>
      )}
      {d.awards.length > 0 && (
        <Section title="Awards">
          {d.awards.map((a) => (
            <AwardBlock key={a.key} award={a} />
          ))}
        </Section>
      )}
      <hr />

      <Section
        title="Voice"
        note={
          ownerDoc
            ? 'Only you see the example posts and the “Talks with” line in this SKILL.md. People you share the page with get it without them.'
            : undefined
        }
      >
        <details>
          <summary>
            <b>SKILL.md</b>: write posts in the voice of {d.name}
          </summary>
          <pre className={styles.skill}>{ownerDoc?.skill ?? d.skill}</pre>
        </details>
      </Section>
      <p className={styles.note}>
        Made from a partial archive of the members’ forum. Counts are lower bounds. Times are EVE time (UTC). Members
        only.
      </p>
    </>
  )
}
export default WrappedPosterPage
