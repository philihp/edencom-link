// The slug of an industry project: the readable part of its address,
// /industry/project/<slug>, made from the project's name and set by the
// owner. The rules are the check on industry_project.slug: lower case letters,
// digits and single dashes, 1 to SLUG_MAX characters, never the shape of a
// uuid (an address is an id or a slug, never both).
export const SLUG_MAX = 64

const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export const isSlug = (raw: string): boolean => raw.length <= SLUG_MAX && SLUG.test(raw) && !UUID.test(raw)

// A slug made from a name: accents taken off, lower case, every run of other
// characters one dash, at most SLUG_MAX characters. Empty when nothing is
// left; a uuid-shaped result gets a dash and the letter p, so it is a slug.
export const slugOf = (name: string): string => {
  const made = name
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .slice(0, SLUG_MAX)
    .replace(/^-+|-+$/g, '')
  return UUID.test(made) ? `${made.slice(0, SLUG_MAX - 2)}-p` : made
}

// What the owner typed: empty is "no slug" (null); text is made a slug as
// slugOf does, so "My Keepstar" is my-keepstar; undefined when nothing of it
// can be a slug.
export const parseSlug = (raw: unknown): string | null | undefined => {
  const text = String(raw ?? '').trim()
  if (text === '') return null
  const slug = slugOf(text)
  return isSlug(slug) ? slug : undefined
}

// The path of a project page: the slug when there is one, else the id.
export const projectPath = (project: { id: string; slug: string | null }): string =>
  `/industry/project/${project.slug ?? project.id}`
