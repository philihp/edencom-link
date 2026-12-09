// The owner's markdown description of a project, under the title. Everyone
// who can open the project reads it, so it is untrusted text: raw HTML is
// dropped, images are not drawn, and links open in a new tab with
// rel="nofollow noopener" (the rules of the ship's Memory panel).
import type { ComponentProps } from 'react'
import Markdown from 'react-markdown'

import styles from '../project.module.css'

const Link = ({ href, children }: ComponentProps<'a'>) => (
  <a href={href} rel="nofollow noopener noreferrer" target="_blank">
    {children}
  </a>
)

export const ProjectDescription = ({ text }: { text: string | null | undefined }) =>
  text == null || text === '' ? null : (
    <div className={styles.description}>
      <Markdown skipHtml disallowedElements={['img']} unwrapDisallowed components={{ a: Link }}>
        {text}
      </Markdown>
    </div>
  )
