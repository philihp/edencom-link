// The blueprints an industry project can build, read from the SDE mirror
// (docs/industry-project/design.md section 3): every titan, the Keepstar and
// the Sotiyo, each with its materials for one run at ME 0. The pure rules are
// in bill.ts; this module is the I/O that feeds them.
//
// A choice is plain data, so the list page can give the whole list to the form
// (a client component), and the form can show the bill as the choices change.
// The save action reads the list again and never trusts what the form sent.
import { ascend, chain, map, prop, sortWith, uniq } from 'ramda'

import { getBlueprintsForProducts, type Blueprint } from '@/sdeBlueprints'
import { getSdeTypeNames, getSdeTypes, getSdeTypesInGroups, type SdeType } from '@/sdeTypes'
import { sdeSupabase } from '@/utils/supabase/sde'

import { CHOICE_KINDS, choiceKind, STRUCTURE_PRODUCT_IDS, TITAN_GROUP_ID, type ChoiceKind } from './bill'

export type ChoiceMaterial = { typeId: number; name: string; quantity: number; buildable: boolean }

export type Choice = {
  blueprintTypeId: number
  productTypeId: number
  // The product's name: "Keepstar", "Avatar".
  name: string
  kind: ChoiceKind
  // The blueprint has a research_material activity, so its ME can be above 0.
  researchable: boolean
  materials: ChoiceMaterial[]
}

type ResearchRow = { _key: number | string; research: unknown }

// Which of these blueprints can have their ME researched. The view the other
// loaders read holds only manufacturing and reactions, so this one question
// goes to the raw mirror table, by primary key.
const researchableBlueprints = async (blueprintTypeIds: readonly number[]): Promise<Set<number>> => {
  if (blueprintTypeIds.length === 0) return new Set()
  const { data, error } = await sdeSupabase()
    .from('sde_blueprints')
    .select('_key, research:data->activities->research_material')
    .in('_key', [...blueprintTypeIds])
  if (error) console.error(`[industry project] research lookup failed: ${error.message}`)
  return new Set(((data ?? []) as ResearchRow[]).filter((r) => r.research != null).map((r) => Number(r._key)))
}

const byKindThenName = sortWith<Choice>([ascend((c) => CHOICE_KINDS.indexOf(c.kind)), ascend(prop('name'))])

export const loadChoices = async (): Promise<Choice[]> => {
  const [titans, structures] = await Promise.all([
    getSdeTypesInGroups([TITAN_GROUP_ID]),
    getSdeTypes(STRUCTURE_PRODUCT_IDS),
  ])
  const products: SdeType[] = [...Object.values(structures), ...titans]
  const blueprints = await getBlueprintsForProducts(map(prop('typeID'), products))

  // A product with no blueprint in the mirror is not a choice.
  const built = chain((product): Array<{ product: SdeType; blueprint: Blueprint }> => {
    const blueprint = blueprints[product.typeID]
    return blueprint ? [{ product, blueprint }] : []
  }, products)

  const materialIds = uniq(chain(({ blueprint }) => map(prop('typeID'), blueprint.materials), built))
  const [researchable, names, makers] = await Promise.all([
    researchableBlueprints(map(({ blueprint }) => blueprint.blueprintTypeID, built)),
    getSdeTypeNames(materialIds),
    // A material that a blueprint makes is a component that pilots build.
    getBlueprintsForProducts(materialIds),
  ])

  return byKindThenName(
    map(({ product, blueprint }): Choice => {
      const canResearch = researchable.has(blueprint.blueprintTypeID)
      return {
        blueprintTypeId: blueprint.blueprintTypeID,
        productTypeId: product.typeID,
        name: product.name,
        kind: choiceKind(product.typeID, canResearch),
        researchable: canResearch,
        materials: map(
          (m): ChoiceMaterial => ({
            typeId: m.typeID,
            name: names[m.typeID] ?? `#${m.typeID}`,
            quantity: m.quantity,
            buildable: makers[m.typeID] != null,
          }),
          blueprint.materials
        ),
      }
    }, built)
  )
}
