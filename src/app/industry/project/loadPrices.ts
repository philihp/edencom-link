// Today's prices and the type names of a project page. Public data, the same
// for every viewer.
import { chain, map, uniq } from 'ramda'

import { getSdeTypeNames } from '@/sdeTypes'

import { loadJitaSplit, loadRecipes, type Project } from './load'

// The type ids of the bill, and of the components that pilots build.
export const billTypes = (project: Project) => ({
  typeIds: map((n) => n.typeId, project.needs),
  builtTypeIds: map(
    (n) => n.typeId,
    project.needs.filter((n) => n.buildable)
  ),
})

// Today's Jita split of every need and of every input of a component, with
// the recipes (the raw materials).
export const loadPrices = async (project: Project) => {
  const { typeIds, builtTypeIds } = billTypes(project)
  const [needPrices, recipes] = await Promise.all([loadJitaSplit(typeIds), loadRecipes(builtTypeIds)])
  const materialTypeIds = uniq(chain((r) => map((m) => m.typeId, r.materials), Object.values(recipes)))
  const materialPrices = await loadJitaSplit(materialTypeIds)
  return { recipes, materialTypeIds, prices: { ...materialPrices, ...needPrices } }
}

// The prices, with the names of every type that a visitor's page shows. The
// names need the recipes only, so they are read with the prices and not
// after everything else.
export const loadPricesAndNames = async (project: Project) => {
  const priced = await loadPrices(project)
  const names = await getSdeTypeNames(
    uniq([project.productTypeId, ...billTypes(project).typeIds, ...priced.materialTypeIds])
  )
  return { priced, names }
}
