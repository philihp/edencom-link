import styles from './shareDialog.module.css'

type ShareButtonProps = {
  // The subject has a share row now.
  shared: boolean
  onClick: () => void
}

// The button that opens a share dialog: the share icon (three nodes, two
// links), with no text. The name is in the label and the hint, so a screen
// reader and a pointer at rest both get the words. While the subject is
// shared the nodes are solid; the label says so too.
export const ShareButton = ({ shared, onClick }: ShareButtonProps) => {
  const label = shared ? 'Shared: change who can open this' : 'Share'
  return (
    <button
      type="button"
      className={`quiet ${styles.shareButton}`}
      data-shared={shared || undefined}
      aria-label={label}
      title={label}
      onClick={onClick}
    >
      <svg className={styles.shareIcon} viewBox="0 0 24 24" aria-hidden="true">
        <path d="M8.42 10.69 L15.58 6.81 M8.42 13.31 L15.58 17.19" />
        <circle cx="6" cy="12" r="2.75" />
        <circle cx="18" cy="5.5" r="2.75" />
        <circle cx="18" cy="18.5" r="2.75" />
      </svg>
    </button>
  )
}
