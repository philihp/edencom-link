import { filter, map } from 'ramda'
import { match } from 'ts-pattern'

import { Freshness } from '../../../Freshness'
import { TypeIcon } from '../../../typeIcon'
import industryStyles from '../../industry.module.css'
import { formatUnits } from '../format'
import type { StockView } from '../loadStock'
import styles from '../project.module.css'
import { jumpsText, placeText, type Holder, type Mark, type NeedStock, type Place } from '../stock'
import { AllocateButton, HeldStockActions, RefreshStock } from './stockButtons'

// The owner's stock panel (design section 10, "Stock"): for each component,
// the stacks that this project holds and where each one is, the free stock
// that can be allocated, and the stock that another project of the owner
// holds. Only the owner's page draws it: where the parts are kept is not for
// a share's audience.

type StockPanelProps = {
  projectId: string
  open: boolean
  hasCorporation: boolean
  stock: StockView
  // Type names of the needs.
  names: Record<number, string>
}

type Target = StockView['targets'][number]

const placeOf = (place: Place, placeNames: Record<number, string>): string =>
  placeText(place.rootLocationId == null ? null : (placeNames[place.rootLocationId] ?? null), place)

const MarkTag = ({ mark }: { mark: Mark }) =>
  match(mark)
    .with({ kind: 'here' }, () => null)
    .with({ kind: 'elsewhere' }, ({ jumps }) => (
      <span className={`${styles.tag} ${styles.tagWarn}`}>other system · {jumpsText(jumps)}</span>
    ))
    .with({ kind: 'unknown' }, () => <span className={styles.tag}>system not known</span>)
    .exhaustive()

type HolderProps = { holder: Holder; characters: StockView['characters'] }

// A stack in a character's hangar shows whose it is; a corporation stack
// needs no name, and keeps its cell of the row.
const HolderName = ({ holder, characters }: HolderProps) => {
  if (holder.kind === 'corporation') return <span />
  const character = characters[holder.registrationId]
  return character ? (
    <span className={styles.component}>
      <img
        className={styles.portraitSmall}
        src={`https://images.evetech.net/characters/${character.characterId}/portrait?size=64`}
        alt=""
        width={20}
        height={20}
        loading="lazy"
      />
      <span className={styles.componentName}>{character.name}</span>
    </span>
  ) : (
    <span className={industryStyles.faint}>a character</span>
  )
}

const unitsText = (units: number): string => `${formatUnits(units)} ${units === 1 ? 'unit' : 'units'}`

const summaryParts = (stock: StockView): string[] => {
  const s = stock.summary
  return [
    s.allocated === 0
      ? 'no stock is allocated yet'
      : `${unitsText(s.allocated)} in ${formatUnits(s.stacks)} ${s.stacks === 1 ? 'stack' : 'stacks'}`,
    ...map((p) => `${formatUnits(p.units)} in ${stock.placeNames[p.rootLocationId] ?? 'a place not known'}`, s.places),
    ...(s.elsewhere > 0 ? [`${formatUnits(s.elsewhere)} in another system`] : []),
    ...(s.lost > 0 ? [`${formatUnits(s.lost)} lost`] : []),
    ...(s.notFound > 0 ? [`${formatUnits(s.notFound)} delivered and not found yet`] : []),
    `${unitsText(s.free)} free to allocate`,
  ]
}

const hasAnything = (n: NeedStock): boolean => n.lines.length > 0 || n.free.length > 0 || n.others.length > 0

export const StockPanel = ({ projectId, open, hasCorporation, stock, names }: StockPanelProps) => {
  const shown = filter(hasAnything, stock.needs)
  const hidden = stock.needs.length - shown.length
  return (
    <section className={`${industryStyles.panel} ${industryStyles.listPanel}`}>
      <div className={industryStyles.panelHead}>
        <span className={industryStyles.panelTitle}>stock</span>
        <span>
          the stacks that this project holds, and where each one is · only you see this
          {hasCorporation ? (
            <>
              {' '}
              · <Freshness at={stock.pulledAt} prefix="assets read" never="assets not read yet" />
            </>
          ) : null}
        </span>
        <span className={industryStyles.spacer} />
        <RefreshStock projectId={projectId} hasCorporation={hasCorporation} />
      </div>
      <div className={styles.stockSummary}>{summaryParts(stock).join(' · ')}</div>
      {shown.length === 0 ? (
        <div className={styles.empty}>
          No stock of the components is in the hangars that we read. Delivered units get a stack by themselves after the
          next pull of the corporation&apos;s assets. Stock that you bought or built shows here as free stock, with an
          allocate button.
        </div>
      ) : (
        <div className={styles.scroll}>
          <div className={`${styles.row} ${styles.rowHead} ${styles.stockNeedRow}`}>
            <span>component</span>
            <span className={styles.num}>need</span>
            <span className={styles.num}>delivered</span>
            <span className={styles.num}>allocated</span>
            <span className={styles.num}>in hand</span>
            <span />
          </div>
          {shown.map((n) => (
            <div key={n.typeId} className={styles.needGroup}>
              <div className={`${styles.row} ${styles.stockNeedRow}`}>
                <span className={styles.component}>
                  <TypeIcon id={n.typeId} size={24} />
                  <span className={styles.componentName}>{names[n.typeId] ?? `#${n.typeId}`}</span>
                </span>
                <span className={styles.num}>{formatUnits(n.need)}</span>
                <span className={styles.num}>{formatUnits(n.delivered)}</span>
                <span className={styles.num}>{formatUnits(n.allocated)}</span>
                <span className={styles.num}>{formatUnits(n.inHand)}</span>
                <span className={styles.stockTags}>
                  {n.notFound > 0 ? (
                    <span
                      className={`${styles.tag} ${styles.tagWarn}`}
                      title="Units that pilots delivered and that no stack holds yet. The next pull of the assets looks for them."
                    >
                      {formatUnits(n.notFound)} not found
                    </span>
                  ) : null}
                  {n.lost > 0 ? (
                    <span className={`${styles.tag} ${styles.tagWarn}`}>{formatUnits(n.lost)} lost</span>
                  ) : null}
                </span>
              </div>
              {n.lines.map((l) => (
                <div key={l.row.id} className={`${styles.row} ${styles.stockLineRow}`}>
                  <span className={styles.num}>{formatUnits(l.row.quantity)}</span>
                  <span className={styles.linkedName}>
                    <span className={styles.componentName}>
                      {l.row.status === 'lost' ? 'last seen in ' : ''}
                      {placeOf(l.row, stock.placeNames)}
                    </span>
                    {l.row.status === 'lost' ? (
                      <span
                        className={`${styles.tag} ${styles.tagWarn}`}
                        title="The stack is not in the assets any more, and its units were not found in the same place. These units do not count."
                      >
                        lost
                      </span>
                    ) : (
                      <MarkTag mark={l.mark} />
                    )}
                    <span
                      className={styles.tag}
                      title={
                        l.row.source === 'auto'
                          ? 'Held by itself for the units that pilots delivered. It follows the deliveries.'
                          : 'You allocated these units.'
                      }
                    >
                      {l.row.source === 'auto' ? 'delivered' : 'by hand'}
                    </span>
                  </span>
                  <HolderName holder={l.row.holder} characters={stock.characters} />
                  <span className={styles.linkedAction}>
                    {l.row.source === 'manual' ? (
                      <HeldStockActions
                        projectId={projectId}
                        stockId={l.row.id}
                        targets={
                          l.row.status === 'held'
                            ? map(
                                (t: Target) => ({ id: t.id, name: t.name }),
                                filter((t: Target) => t.typeIds.includes(n.typeId), stock.targets)
                              )
                            : []
                        }
                      />
                    ) : null}
                  </span>
                </div>
              ))}
              {n.free.map((f) => (
                <div
                  key={`free-${f.stack.itemId}`}
                  className={`${styles.row} ${styles.stockLineRow} ${styles.stockFree}`}
                >
                  <span className={styles.num}>{formatUnits(f.free)}</span>
                  <span className={styles.linkedName}>
                    <span className={industryStyles.faint}>free</span>
                    <span className={styles.componentName}>{placeOf(f.stack, stock.placeNames)}</span>
                    <MarkTag mark={f.mark} />
                    {f.free < f.stack.quantity ? (
                      <span className={industryStyles.faint}>of a stack of {formatUnits(f.stack.quantity)}</span>
                    ) : null}
                  </span>
                  <HolderName holder={f.stack.holder} characters={stock.characters} />
                  <span className={styles.linkedAction}>
                    {open ? <AllocateButton projectId={projectId} itemId={f.stack.itemId} free={f.free} /> : null}
                  </span>
                </div>
              ))}
              {n.others.map((o) => (
                <div key={`other-${o.row.id}`} className={`${styles.row} ${styles.stockLineRow} ${styles.stockFree}`}>
                  <span className={styles.num}>{formatUnits(o.row.quantity)}</span>
                  <span className={styles.linkedName}>
                    <span className={industryStyles.faint}>held for {o.projectName}</span>
                    <span className={styles.componentName}>{placeOf(o.row, stock.placeNames)}</span>
                  </span>
                  <HolderName holder={o.row.holder} characters={stock.characters} />
                  <span />
                </div>
              ))}
            </div>
          ))}
        </div>
      )}
      <div className={industryStyles.panelFoot}>
        <span>
          One unit of stock counts for one project. In hand is the larger of delivered and allocated. The places are as
          of the last pull of the assets (one each day, or press refresh).
          {hidden > 0
            ? ` ${hidden === 1 ? '1 component has' : `${formatUnits(hidden)} components have`} no stock in the hangars that we read.`
            : ''}
          {open ? '' : ' A closed project holds no stock.'}
        </span>
      </div>
    </section>
  )
}
