// The pure half of the MCP remember_language tool (languageTools.ts): which
// locale a caller's tag means, and how a recorded observation is answered.
// No I/O, so it is tested on its own (test/languageQuery.test.ts).
//
// A locale is a BCP 47 tag ("en", "pt-BR", "zh-Hant"), stored as
// Intl.getCanonicalLocales writes it, less any Unicode extension. The
// language subtag must be one the runtime can name in English, so a typo such
// as "xx" is refused rather than stored as a vote no one can read.
import { isEmpty, isNil, trim } from 'ramda'

export type ParsedLocale = { ok: true; locale: string; name: string } | { ok: false; message: string }

const NAMES = new Intl.DisplayNames(['en'], { type: 'language', fallback: 'none' })

// The shape character_language_observation's check constraint allows. A
// canonical tag past the language subtag can still fail it (a private-use
// "x-…" run, say), and the database would refuse it less clearly.
const STORED_SHAPE = /^[a-z]{2,3}(-[A-Za-z0-9]{1,8})*$/

const canonical = (tag: string): string | undefined => {
  try {
    return new Intl.Locale(Intl.getCanonicalLocales(tag)[0]).baseName
  } catch {
    return undefined
  }
}

// DisplayNames throws on some tags it cannot parse as a language code (a
// five-to-eight letter subtag such as "french"), where it answers undefined
// for others; both mean the same here.
const nameOf = (code: string): string | undefined => {
  try {
    return NAMES.of(code)
  } catch {
    return undefined
  }
}

const refuse = (message: string): ParsedLocale => ({ ok: false, message })

export const parseLocale = (input: string): ParsedLocale => {
  const tag = trim(input)
  if (isEmpty(tag)) return refuse('Name a locale as an ISO tag, e.g. "en", "de" or "pt-BR".')
  const locale = canonical(tag)
  if (isNil(locale)) return refuse(`"${tag}" is not a locale tag. Use an ISO tag, e.g. "en", "de" or "pt-BR".`)
  const language = new Intl.Locale(locale).language
  const name = language === 'und' ? undefined : (nameOf(locale) ?? nameOf(language))
  if (isNil(name)) return refuse(`"${tag}" names no known language. Use an ISO tag, e.g. "en", "de" or "pt-BR".`)
  if (!STORED_SHAPE.test(locale))
    return refuse(`"${tag}" has parts the ledger does not keep. Use a plain tag, e.g. "pt-BR".`)
  return { ok: true, locale, name }
}

// What character_language_observe() answers.
export type Observation = { character_id: number | string; locale: string; observed_on: string; recorded: boolean }

export const shapeObservation = (observation: Observation, name: string, characterName: string | null) => ({
  character_id: Number(observation.character_id),
  character: characterName,
  locale: observation.locale,
  language: name,
  observed_on: observation.observed_on,
  recorded: observation.recorded,
  note: observation.recorded
    ? 'Recorded. The ledger is public to members, and it names you as the observer. It is a vote, not a fact: the locale the most observers saw is the best guess.'
    : 'Already recorded: you noted this locale for this character on this day before. One observer counts once a day.',
})
