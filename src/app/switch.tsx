'use client'
// A slider switch, as on a phone: the track is green when on and a solid
// grey when off, and the knob slides. A button with role "switch", so a
// keyboard and a screen reader use it as one. The caller owns the state.
import styles from './switch.module.css'

type SwitchProps = {
  on: boolean
  // What the switch turns on, for a screen reader: the visible label is the
  // caller's.
  label: string
  // The change is on its way: the switch does not take a second press.
  pending?: boolean
  onToggle: () => void
}

export const Switch = ({ on, label, pending = false, onToggle }: SwitchProps) => (
  <button
    type="button"
    role="switch"
    aria-checked={on}
    aria-label={label}
    aria-busy={pending || undefined}
    disabled={pending}
    className={styles.switch}
    onClick={onToggle}
  >
    <span className={styles.knob} />
  </button>
)
