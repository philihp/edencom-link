'use client'

import { useRouter } from 'next/navigation'
import { useEffect, useState } from 'react'

import { seekPage } from './actions'
import styles from '../sde.module.css'

// Goes to the row the URL hash names (/sde/types#587): marks and scrolls to
// it when this page holds it, else asks the server which page does and opens
// that page with the same hash.
export const Seek = ({ slug, page }: { slug: string; page: number }) => {
  const router = useRouter()
  const [missing, setMissing] = useState<string | null>(null)

  useEffect(() => {
    const go = async () => {
      const id = decodeURIComponent(window.location.hash.slice(1))
      document.querySelectorAll('[data-seek]').forEach((el) => el.removeAttribute('data-seek'))
      setMissing(null)
      if (id === '') return
      const row = document.getElementById(id)
      if (row) {
        row.setAttribute('data-seek', '')
        row.scrollIntoView({ block: 'center' })
        return
      }
      const target = await seekPage(slug, id)
      if (target == null || target === page) setMissing(id)
      else router.replace(`/sde/${slug}?page=${target}#${encodeURIComponent(id)}`)
    }
    go()
    window.addEventListener('hashchange', go)
    return () => window.removeEventListener('hashchange', go)
  }, [slug, page, router])

  return missing == null ? null : <p className={styles.missing}>No row {missing}.</p>
}
