import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { slugOf, type WrappedIndexFile, type WrappedPosterFile } from '../src/wrapped/doc.ts'
import {
  identityEvidence,
  identityRefusal,
  parseIndexFile,
  parsePosterFile,
  setProblems,
} from '../src/wrapped/exportFile.ts'
import { measureYear } from '../src/wrapped/measure.ts'
import { splitQuotes, countWords } from '../src/wrapped/text.ts'
import type { Archive, Post } from '../src/wrapped/types.ts'

// A made-up archive: two members in one thread of one section, all in 2026,
// plus a guest (member number 0) and a post from 2025. No real forum content.
const at = (month: number, day: number, year = 2026): number => Date.UTC(year, month - 1, day, 19) / 1000
const post = (id: number, authorId: number, when: number, body: string, topicId = 10): Post => {
  const { own, quotes } = splitQuotes(body)
  return { id, topicId, authorId, at: when, own, quotes, words: countWords(own) }
}
const line = (i: number) => `rorqual number ${i} needs fuel blocks in the keepstar tonight o7`

const archive: Archive = {
  meta: new Map(),
  forums: new Map([
    [1, { id: 1, parentId: null, name: 'Logistics', url: 'https://forum.example/forum/1' }],
    [2, { id: 2, parentId: 1, name: 'Fuel', url: 'https://forum.example/forum/2' }],
  ]),
  topics: new Map([[10, { id: 10, forumId: 2, title: 'Fuel run', url: 'https://forum.example/topic/10' }]]),
  authors: new Map([
    [0, 'Guest'],
    [7, 'Test Pilot'],
    [8, "Other O'Pilot"],
  ]),
  posts: [
    post(1, 7, at(1, 1, 2025), 'an old post from the year before'),
    ...Array.from({ length: 12 }, (_, i) => post(100 + i * 2, 7, at(1 + (i % 6), 2 + i), line(i))),
    ...Array.from({ length: 3 }, (_, i) =>
      post(101 + i * 2, 8, at(1 + i, 3 + i), `[quote]\n${line(i)}\n[/quote]\nthanks for hauling it`)
    ),
    post(900, 0, at(3, 3), 'a guest says hello'),
  ].sort((a, b) => a.topicId - b.topicId || a.id - b.id),
}

const measured = measureYear(archive, 2026, 10, new Date(Date.UTC(2027, 0, 1)))
const pilot = measured.posters[0] as WrappedPosterFile

describe('measureYear', () => {
  it('gives a page to members with enough posts, and never to guests', () => {
    assert.deepEqual(
      measured.posters.map((p) => [p.slug, p.memberId, p.posts, p.place]),
      [['test-pilot', 7, 12, 1]]
    )
    // Everyone who posted in the year, the guest row left out.
    assert.equal(measured.index.doc.posters, 2)
    assert.equal(measured.stats.posts, 16)
  })

  it('counts only the year asked for', () => {
    assert.equal(pilot.doc.posts, 12)
    assert.deepEqual(pilot.doc.perMonth, [2, 2, 2, 2, 2, 2, 0, 0, 0, 0, 0, 0])
    assert.equal(pilot.doc.hours[19], 12)
  })

  it('resolves sections, threads and post links to text', () => {
    assert.deepEqual(pilot.doc.boards, [{ name: 'Logistics › Fuel', url: 'https://forum.example/forum/2', posts: 12 }])
    assert.equal(pilot.doc.threads[0]?.title, 'Fuel run')
    const first = pilot.doc.awards.find((a) => a.key === 'first')
    assert.equal(first?.postUrl, 'https://forum.example/topic/10?p=100#entry100')
    assert.equal(first?.date, '2026-01-02')
  })

  it('keeps other members’ names in the owner-only document', () => {
    assert.deepEqual(pilot.ownerDoc.quotedBy, [{ name: "Other O'Pilot", times: 3 }])
    assert.equal(JSON.stringify(pilot.doc).includes("Other O'Pilot"), false)
  })

  it('keeps verbatim example posts and "Talks with" out of the shared SKILL.md', () => {
    assert.match(pilot.ownerDoc.skill, /^> rorqual number/m)
    assert.match(pilot.ownerDoc.skill, /Talks with: Other O'Pilot/)
    assert.doesNotMatch(pilot.doc.skill, /^> /m)
    assert.doesNotMatch(pilot.doc.skill, /Talks with/)
  })

  it('tells the reader of both SKILL.md copies to label the result an imitation', () => {
    for (const skill of [pilot.doc.skill, pilot.ownerDoc.skill]) {
      assert.match(skill, /say it is an imitation, never post it as Test Pilot/)
      assert.match(skill, /^name: voice-of-test-pilot$/m)
    }
  })

  it('writes an index that names only posters with a page', () => {
    const { doc } = measured.index
    assert.deepEqual(
      doc.all.map((r) => r.slug),
      ['test-pilot']
    )
    assert.equal(doc.topOfEach.length, 12)
    assert.deepEqual(doc.topOfEach[0], [{ slug: 'test-pilot', name: 'Test Pilot', posts: 2 }])
    assert.deepEqual(doc.topOfEach[11], [])
    assert.equal(doc.records[0]?.value, '12 posts')
    assert.equal(doc.builtAt, '2027-01-01 00:00 UTC')
  })

  it('adds the member number to both of two colliding slugs', () => {
    const twins: Archive = {
      ...archive,
      authors: new Map([
        [7, 'Test Pilot'],
        [8, 'test-pilot'],
      ]),
      posts: archive.posts.flatMap((p) => (p.authorId === 7 ? [p, { ...p, id: p.id + 5000, authorId: 8 }] : [])),
    }
    assert.deepEqual(
      measureYear(twins, 2026, 10, new Date(0)).posters.map((p) => p.slug),
      ['test-pilot-7', 'test-pilot-8']
    )
  })
})

describe('slugOf', () => {
  it('makes the addresses the static pages had', () => {
    assert.equal(slugOf('Sir Cuddles'), 'sir-cuddles')
    assert.equal(slugOf("Kun'mi"), 'kun-mi')
    // An accent decomposes to a letter and a mark, and the mark is not a letter:
    // the rule the static pages' addresses were made with, kept as it was.
    assert.equal(slugOf('  --Ünïcode!!  '), 'u-ni-code')
    assert.equal(slugOf('???'), 'pilot')
  })
})

describe('parsePosterFile', () => {
  const json = () => JSON.parse(JSON.stringify(pilot)) as Record<string, unknown>

  it('reads back what the export wrote', () => {
    assert.deepEqual(parsePosterFile('test-pilot.json', json()), pilot)
  })

  it('refuses a file that is not a page', () => {
    assert.match(parsePosterFile('test-pilot.json', []) as string, /not an object/)
    assert.match(parsePosterFile('other.json', json()) as string, /not named for its slug/)
    assert.match(parsePosterFile('test-pilot.json', { ...json(), slug: 'Test Pilot' }) as string, /slug/)
    assert.match(parsePosterFile('test-pilot.json', { ...json(), ownerDoc: undefined }) as string, /ownerDoc/)
  })

  it('refuses member number 0, which nobody owns', () => {
    assert.match(parsePosterFile('test-pilot.json', { ...json(), memberId: 0 }) as string, /member number/)
  })
})

describe('setProblems', () => {
  const index = parseIndexFile(JSON.parse(JSON.stringify(measured.index))) as WrappedIndexFile

  it('finds nothing wrong with a fresh export', () => {
    assert.deepEqual(setProblems(index, measured.posters), [])
  })

  it('finds a member with two pages, a wrong year and a page the index names but the folder lacks', () => {
    assert.deepEqual(setProblems(index, [pilot, { ...pilot, slug: 'again' }]), ['member 7 has two pages'])
    assert.match(setProblems(index, [{ ...pilot, year: 2025 }])[0] ?? '', /year 2025/)
    assert.deepEqual(setProblems(index, []), ['index names test-pilot, which has no file'])
  })
})

describe('identity check', () => {
  const pages = [
    { ...pilot, memberId: 7, name: 'Test Pilot' },
    { ...pilot, memberId: 8, name: "Other O'Pilot", slug: 'other-o-pilot' },
    { ...pilot, memberId: 9, name: 'Third', slug: 'third' },
  ]

  it('passes when the linked accounts carry their pages’ names', () => {
    const evidence = identityEvidence(
      [
        { gice_id: 7, name: 'test pilot' },
        { gice_id: '8', name: "Other O'Pilot" },
        { gice_id: 5555, name: 'No Page' },
      ],
      pages
    )
    assert.deepEqual([evidence.overlap, evidence.agree, evidence.disagree.length], [2, 2, 0])
    assert.equal(identityRefusal(evidence), null)
  })

  it('refuses when the numbers name different people', () => {
    const evidence = identityEvidence(
      [
        { gice_id: 7, name: 'Somebody Else' },
        { gice_id: 8, name: 'Another One' },
        { gice_id: 9, name: 'Third' },
      ],
      pages
    )
    assert.equal(evidence.agree, 1)
    assert.deepEqual(evidence.disagree[0], { memberId: 7, giceName: 'Somebody Else', forumName: 'Test Pilot' })
    assert.match(identityRefusal(evidence) ?? '', /only 1 of 3/)
  })

  it('refuses when there is nothing to check against', () => {
    assert.match(identityRefusal(identityEvidence([], pages)) ?? '', /nothing to check/)
    assert.match(
      identityRefusal(identityEvidence([{ gice_id: 5555, name: 'No Page' }], pages)) ?? '',
      /nothing to check/
    )
  })

  it('allows the odd renamed member', () => {
    const many = Array.from({ length: 10 }, (_, i) => ({
      ...pilot,
      memberId: 100 + i,
      name: `Pilot ${i}`,
      slug: `p${i}`,
    }))
    const gice = many.map((p, i) => ({ gice_id: p.memberId, name: i < 2 ? 'Renamed' : p.name }))
    assert.equal(identityRefusal(identityEvidence(gice, many)), null)
    const worse = many.map((p, i) => ({ gice_id: p.memberId, name: i < 3 ? 'Renamed' : p.name }))
    assert.match(identityRefusal(identityEvidence(worse, many)) ?? '', /only 7 of 10/)
  })
})
