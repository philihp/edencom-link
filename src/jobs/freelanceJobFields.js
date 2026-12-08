// Pure rules of the corp-freelance-jobs extract (docs/industry-project/design.md
// section 4): how a cursor listing ends, the mapping from ESI's freelance job
// payloads to the corp_freelance_job and corp_freelance_job_participant
// columns, and which jobs a run must ask ESI about again. No I/O; tested in
// test/freelanceJobFields.test.ts.

import {
  chain,
  descend,
  filter,
  groupBy,
  indexBy,
  map,
  pipe,
  prop,
  propOr,
  reject,
  sortWith,
  take,
  uniq,
  values,
} from 'ramda'

// The cursor of the next page, or null at the end of a listing. A listing
// ends at a page shorter than the limit (ESI then has no more; the page after
// is empty and carries no cursor), and at a cursor that is absent or did not
// move. The caller's page cap is not an end: a listing cut there is not whole.
export const nextCursor = ({ count, limit, cursor, after }) => {
  const next = cursor?.after
  if (count < limit) return null
  return next == null || next === '' || next === after ? null : next
}

// One row per id, the last one seen: a job that changes while its listing is
// read moves to the end, so it can come on two pages. An upsert batch that
// names one key twice is refused by Postgres.
export const lastById = pipe(indexBy(prop('id')), values)

const numberOrNull = (value) => (value == null || !Number.isFinite(Number(value)) ? null : Number(value))

// A count as an exact integer. A job with no real target carries a desired
// progress of 999,999,999,999,999,999, which JSON cannot hold exactly; such a
// number is cut to the largest exact integer, which reads the same on a page.
export const countOf = (value) => {
  const n = Math.trunc(Number(value))
  return Number.isFinite(n) ? Math.min(Math.max(n, 0), Number.MAX_SAFE_INTEGER) : 0
}

// Two timestamps name the same moment. ESI writes "…50.97Z" and Postgres
// answers "…50.97+00:00", so the text cannot be compared.
export const sameMoment = (a, b) => a != null && b != null && Date.parse(a) === Date.parse(b)

// The listing columns of one job: what the corporation listing and the public
// listing both give. `observedAt` is stamped by the caller.
export const listingFields = (corporation_id, observedAt) => (j) => ({
  job_id: j.id,
  corporation_id,
  name: j.name ?? '',
  state: j.state ?? 'Unspecified',
  progress_current: countOf(j.progress?.current),
  progress_desired: countOf(j.progress?.desired),
  reward_initial: numberOrNull(j.reward?.initial),
  reward_remaining: numberOrNull(j.reward?.remaining),
  last_modified: j.last_modified,
  observed_at: observedAt,
})

const idsOf = pipe(map(Number), filter(Number.isSafeInteger), uniq)

// The ids a matcher names, of one value type or (with none given) of all.
const matcherIds = (matcher, valueType) =>
  idsOf(
    chain(
      propOr([], 'values'),
      filter((v) => valueType == null || v?.value_type === valueType, matcher?.values ?? [])
    )
  )

// The item delivery parameters of a configuration. The key that holds one is
// named by the SDE's parameter definition (today "corporation_item_delivery"),
// so every parameter is looked at.
const deliveriesOf = (configuration) =>
  chain(
    (parameter) => (parameter?.corporation_item_delivery ? [parameter.corporation_item_delivery] : []),
    values(configuration?.parameters ?? {})
  )

// What a job takes and where: the item types, the item groups, and the
// stations and structures with a corporation office that takes them. All
// three are empty for a job that is not an item delivery.
export const deliveryOf = (configuration) => {
  const deliveries = deliveriesOf(configuration)
  return {
    method: configuration?.method ?? null,
    itemTypeIds: uniq(chain((d) => matcherIds(d.item_type, 'item_type'), deliveries)),
    itemGroupIds: uniq(chain((d) => matcherIds(d.item_type, 'item_group'), deliveries)),
    officeLocationIds: uniq(chain((d) => matcherIds(d.corporation_office_location), deliveries)),
  }
}

// The detail columns of one job. `listedModified` is the last_modified of the
// LISTING row that asked for this detail, not the detail's own: the next run
// compares the stored value with the listing again, and a detail that is
// newer than its listing must be read once more, not skipped.
export const detailFields = (detail, listedModified) => {
  const delivery = deliveryOf(detail?.configuration)
  return {
    method: delivery.method,
    item_type_ids: delivery.itemTypeIds,
    item_group_ids: delivery.itemGroupIds,
    office_location_ids: delivery.officeLocationIds,
    submission_multiplier: numberOrNull(detail?.contribution?.submission_multiplier),
    reward_per_contribution: numberOrNull(detail?.contribution?.reward_per_contribution),
    participant_limit:
      detail?.contribution?.max_committed_participants == null
        ? null
        : countOf(detail.contribution.max_committed_participants),
    acl_protected: detail?.access_and_visibility?.acl_protected ?? null,
    creator_character_id: detail?.details?.creator?.character?.id ?? null,
    creator_name: detail?.details?.creator?.character?.name ?? null,
    created_at: detail?.details?.created ?? null,
    expires_at: detail?.details?.expires ?? null,
    finished_at: detail?.details?.finished ?? null,
    detail_modified: listedModified,
  }
}

// ── What a run asks ESI about again ─────────────────────────────────────────
// `stored` is the row we hold for the job (or undefined), `listed` the job as
// the listing just gave it.

const DELETED = 'Deleted'
const ACTIVE = 'Active'

// The listing row changed, so it is written. A job with no change costs no
// write.
export const listingChanged = (stored, listed) =>
  stored == null ||
  !sameMoment(stored.last_modified, listed.last_modified) ||
  stored.state !== listed.state ||
  Number(stored.progress_current) !== countOf(listed.progress?.current)

// The detail is read when the job changed since the detail we hold. ESI has
// no detail of a deleted job.
export const needsDetail = (stored, listed) =>
  listed.state !== DELETED && !sameMoment(stored?.detail_modified, listed.last_modified)

// The participants are read for every active job, on every run: a pilot who
// signs up and delivers nothing may not move the job's last_modified, and the
// sign-up is what a call needs. A job that is not active is read once more
// after its last change, then left.
export const needsParticipants = (stored, listed) =>
  listed.state !== DELETED &&
  (listed.state === ACTIVE || !sameMoment(stored?.participants_modified, listed.last_modified))

const byUrgency = sortWith([
  descend((j) => Number(j.state === ACTIVE)),
  descend((j) => Date.parse(j.last_modified) || 0),
])

// The jobs of a listing that pass `needs`, most urgent first (active, then
// changed last), cut to the run's budget. What is cut waits for the next run.
export const planFetches = (needs, storedById, listed, budget) =>
  take(budget, byUrgency(filter((j) => needs(storedById[j.id], j), listed)))

// ── Participants ────────────────────────────────────────────────────────────

const participantFields = (job_id, corporation_id, observedAt) => (p) => ({
  job_id,
  character_id: p.id,
  corporation_id,
  name: p.name ?? '',
  state: p.state ?? 'Unspecified',
  contributed: countOf(p.contributed),
  observed_at: observedAt,
})

const participantSame = (storedByCharacter) => (row) => {
  const stored = storedByCharacter[row.character_id]
  return (
    stored != null &&
    Number(stored.contributed) === row.contributed &&
    stored.state === row.state &&
    stored.name === row.name
  )
}

// The participant rows to write: the pilots that are new, and the ones whose
// delivered count, state or name changed. A pilot with no change is not
// written, so observed_at stays the pull that saw the last change.
// `storedByCharacter` is the stored rows of the job, keyed by character id.
export const changedParticipants = ({ job_id, corporation_id, observedAt }, storedByCharacter, fetched) =>
  reject(
    participantSame(storedByCharacter),
    map(participantFields(job_id, corporation_id, observedAt), lastById(fetched))
  )

// ── Whose corporation a run asks ESI about ──────────────────────────────────

// A pilot can change corporation, so an affiliation is read again after a day.
export const AFFILIATION_MAX_AGE_MS = 24 * 60 * 60 * 1000

// The pilots whose corporation is not known or was read more than a day ago.
// `characterIds` are the participants of a corporation's jobs; `stored` the
// character_affiliation rows we hold for them; `now` in ms. Each id once.
export const staleAffiliations = (characterIds, stored, now, maxAgeMs = AFFILIATION_MAX_AGE_MS) => {
  const readAt = new Map(map((r) => [Number(r.character_id), Date.parse(r.resolved_at)], stored))
  const fresh = (id) => now - (readAt.get(id) ?? Number.NaN) < maxAgeMs
  return reject(fresh, uniq(map(Number, characterIds)))
}

// The character_affiliation rows of one ESI answer. A row with no character
// or no corporation is dropped.
export const affiliationRows = (answer, resolvedAt) =>
  map(
    (a) => ({ character_id: a.character_id, corporation_id: a.corporation_id, resolved_at: resolvedAt }),
    filter((a) => a?.character_id != null && a?.corporation_id != null, answer ?? [])
  )

// ── Which corporations a scheduled run pulls ────────────────────────────────

// One unit of work per corporation that has an open project. `openProjects`
// are the open projects that name a corporation, oldest first; `scopedByCorp`
// maps a corporation id to the registrations there whose token carries the
// freelance scope. A unit names the corporation, those registrations (none:
// the public listing is all there is), and the owner of the corporation's
// oldest open project. A corporation with no open project is in no unit, so
// it is never pulled.
export const pullUnits = (openProjects, scopedByCorp) =>
  map(
    (projects) => ({
      corporationId: Number(projects[0].corporation_id),
      userId: projects[0].user_id ?? null,
      registrationIds: scopedByCorp.get(Number(projects[0].corporation_id)) ?? [],
    }),
    values(
      groupBy(
        (p) => String(p.corporation_id),
        reject((p) => p.corporation_id == null, openProjects)
      )
    )
  )
