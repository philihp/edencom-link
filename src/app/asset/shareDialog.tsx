'use client'

import { useRef, useState, useSyncExternalStore, useTransition } from 'react'

import type { SaveShareInput, SaveShareResult } from './shareActions'
import { ShareButton } from './shareButton'
import type { ShareDialogData, ShareState } from './shareData'
import styles from './shareDialog.module.css'

type ShareFormProps = {
  // The path a share link opens (e.g. `/ship/123`); the client appends
  // ?share=<param> to the current origin.
  urlPath: string
  data: ShareDialogData
  // Server-action references, bound to the subject by the server component
  // (e.g. saveAssetShare.bind(null, itemId)) — this is what lets the one
  // dialog drive asset AND fitting shares.
  save: (input: SaveShareInput) => Promise<SaveShareResult>
  revoke: () => Promise<{ error?: string }>
  // Overrides the what-sharing-means line for subjects that aren't a
  // container of items (a link shares query results, not an item tree).
  hint?: string
  // A subject-specific audience beside the standard three — today only the
  // structure share's "people with jobs here" (ShareState.tenants). Rendered
  // as one more checkbox, disabled like the rest when the share is public.
  extraAudience?: { label: string; description?: string }
  // Called with the share's new state after a save (or null after "stop
  // sharing"), for a parent that shows whether anything is shared.
  onShareChange?: (share: ShareState | null) => void
  onClose: () => void
}

// The origin never changes while the page is open.
const subscribeToNothing = () => () => {}

// The Share button + native <dialog> editor over a subject's single share row
// (docs/sharing-layer/03-share-dialog.md): corporation/alliance checkboxes,
// a signed share link, or fully public — saved via cookie-session server
// actions. Rendered only when the viewer owns the subject.
export const ShareForm = ({
  urlPath,
  data,
  save: saveAction,
  revoke: revokeAction,
  hint,
  extraAudience,
  onShareChange,
  onClose,
}: ShareFormProps) => {
  const [share, setShare] = useState<ShareState | null>(data.share)
  const [corporationIds, setCorporationIds] = useState<Set<number>>(new Set(data.share?.corporationIds ?? []))
  const [allianceIds, setAllianceIds] = useState<Set<number>>(new Set(data.share?.allianceIds ?? []))
  const [link, setLink] = useState(data.share?.hasLink ?? false)
  const [isPublic, setIsPublic] = useState(data.share?.isPublic ?? false)
  const [showAsMain, setShowAsMain] = useState(data.share?.showAsMain ?? false)
  const [cloakLocation, setCloakLocation] = useState(data.share?.cloakLocation ?? false)
  const [tenants, setTenants] = useState(data.share?.tenants ?? false)
  const [copied, setCopied] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [pending, startTransition] = useTransition()

  // The origin of the page, known in the browser only. The server render and
  // the first client render both see null, so they agree; a share that is
  // there from the start (a link, or public) then shows its URL.
  const origin = useSyncExternalStore(
    subscribeToNothing,
    () => window.location.origin,
    () => null
  )
  const shareUrl = share?.shareParam && origin != null ? `${origin}${urlPath}?share=${share.shareParam}` : null
  // A public share has no token to carry: the page's own URL is the link.
  const publicUrl = share?.isPublic && origin != null ? `${origin}${urlPath}` : null

  const toggle = (set: Set<number>, id: number): Set<number> => {
    const next = new Set(set)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    return next
  }

  const save = (rotateLink = false) =>
    startTransition(async () => {
      setError(null)
      const result = await saveAction({
        corporationIds: [...corporationIds],
        allianceIds: [...allianceIds],
        link,
        rotateLink,
        isPublic,
        ...(data.mainName ? { showAsMain } : {}),
        ...(data.canCloak ? { cloakLocation } : {}),
        ...(extraAudience ? { tenants } : {}),
      })
      if (result.error) setError(result.error)
      else if (result.share) {
        setShare(result.share)
        onShareChange?.(result.share)
        setCopied(false)
      }
    })

  const stopSharing = () =>
    startTransition(async () => {
      setError(null)
      const result = await revokeAction()
      if (result.error) setError(result.error)
      else {
        setShare(null)
        onShareChange?.(null)
        setCorporationIds(new Set())
        setAllianceIds(new Set())
        setLink(false)
        setIsPublic(false)
        setShowAsMain(false)
        setCloakLocation(false)
        setTenants(false)
        setCopied(false)
      }
    })

  const copy = async (url: string | null) => {
    if (!url) return
    await navigator.clipboard.writeText(url)
    setCopied(true)
  }

  return (
    <>
      <p className={styles.hint}>
        {hint ?? 'Whoever you share with can see this item and everything inside it, live, until you stop sharing.'}
      </p>

      <hr className={styles.divider} />
      <p className={styles.subhead}>Who can access this?</p>

      <label className={styles.publicRow}>
        <input type="checkbox" checked={isPublic} onChange={(e) => setIsPublic(e.target.checked)} />
        Public
      </label>
      {publicUrl && isPublic ? (
        <p className={styles.linkRow}>
          <code>{publicUrl}</code>{' '}
          <button type="button" onClick={() => copy(publicUrl)} disabled={pending}>
            {copied ? 'copied' : 'copy'}
          </button>
        </p>
      ) : null}

      <fieldset className={styles.audience} disabled={isPublic}>
        <legend>People with characters in Corporations</legend>
        {data.corporations.length === 0 ? (
          <p className={styles.hint}>None of your characters are in a corporation.</p>
        ) : (
          data.corporations.map((c) => (
            <label key={c.id}>
              <input
                type="checkbox"
                checked={corporationIds.has(c.id)}
                onChange={() => setCorporationIds((s) => toggle(s, c.id))}
              />
              {c.name}
            </label>
          ))
        )}
      </fieldset>

      <fieldset className={styles.audience} disabled={isPublic}>
        <legend>Alliances</legend>
        {data.alliances.length === 0 ? (
          <p className={styles.hint}>None of your corporations are in an alliance.</p>
        ) : (
          data.alliances.map((a) => (
            <label key={a.id}>
              <input
                type="checkbox"
                checked={allianceIds.has(a.id)}
                onChange={() => setAllianceIds((s) => toggle(s, a.id))}
              />
              {a.name}
            </label>
          ))
        )}
      </fieldset>

      {extraAudience ? (
        <fieldset className={styles.audience} disabled={isPublic}>
          <legend>{extraAudience.label}</legend>
          <label>
            <input type="checkbox" checked={tenants} onChange={(e) => setTenants(e.target.checked)} />
            {extraAudience.description ?? extraAudience.label}
          </label>
        </fieldset>
      ) : null}

      <fieldset className={styles.audience} disabled={isPublic}>
        <legend>Share link</legend>
        <label>
          <input type="checkbox" checked={link} onChange={(e) => setLink(e.target.checked)} />
          Anyone with this private token
        </label>
        {shareUrl && link ? (
          <p className={styles.linkRow}>
            <code>{shareUrl}</code>{' '}
            <button type="button" onClick={() => copy(shareUrl)} disabled={pending}>
              {copied ? 'copied' : 'copy'}
            </button>{' '}
            <button type="button" onClick={() => save(true)} disabled={pending} title="Old links stop working">
              reset link
            </button>
          </p>
        ) : null}
      </fieldset>

      {data.mainName ? (
        <label className={styles.publicRow}>
          <input type="checkbox" checked={showAsMain} onChange={(e) => setShowAsMain(e.target.checked)} />
          Show the owner as {data.mainName}
        </label>
      ) : null}

      {data.canCloak ? (
        <label className={styles.publicRow}>
          <input type="checkbox" checked={cloakLocation} onChange={(e) => setCloakLocation(e.target.checked)} />
          Cloak the location (show &ldquo;Location cloaked&rdquo;)
        </label>
      ) : null}

      {data.hasLegacyToken ? (
        <p className={styles.hint}>An old-style ?token= link exists for this item; saving replaces it.</p>
      ) : null}
      {error ? <p className={styles.error}>{error}</p> : null}

      <div className={styles.footer}>
        <button type="button" onClick={() => save()} disabled={pending}>
          {pending ? 'Saving…' : 'Save'}
        </button>
        {share ? (
          <button type="button" onClick={stopSharing} disabled={pending}>
            Stop sharing
          </button>
        ) : null}
        <button type="button" onClick={() => onClose()} disabled={pending}>
          Close
        </button>
      </div>
    </>
  )
}

type ShareDialogProps = Omit<ShareFormProps, 'onClose' | 'onShareChange'> & {
  // What the dialog says it's sharing ("ship", "item", "fitting").
  subjectLabel: string
}

// The Share button + native <dialog> around one ShareForm.
export const ShareDialog = ({ subjectLabel, ...form }: ShareDialogProps) => {
  const ref = useRef<HTMLDialogElement>(null)
  const [shared, setShared] = useState(form.data.share != null)
  return (
    <>
      <ShareButton shared={shared} onClick={() => ref.current?.showModal()} />
      <dialog ref={ref} className={styles.dialog}>
        <h2>Share this {subjectLabel}</h2>
        <ShareForm {...form} onShareChange={(s) => setShared(s != null)} onClose={() => ref.current?.close()} />
      </dialog>
    </>
  )
}
