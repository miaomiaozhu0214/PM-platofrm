/**
 * 按页面命名规律重组功能树层级（列表→详情、管理→详情/签订 等）
 *
 * 用法：
 *   npx ts-node --transpile-only scripts/reorganize-feature-hierarchy.ts 云租
 *   npx ts-node --transpile-only scripts/reorganize-feature-hierarchy.ts 云租 --dry-run
 */
import 'dotenv/config'
import { FeatureStatus, FeatureType, PrismaClient } from '@prisma/client'
import {
  inferHierarchyMoves,
  sortMovesForApply,
} from '../src/utils/featureHierarchyInference'

const prisma = new PrismaClient()

const PLATFORM_ROOTS = ['云租前台', '云租APP', '云租后台', '云租公共']

async function ensureModuleTypesForParents(productLineId: string) {
  const childCounts = await prisma.feature.groupBy({
    by: ['parentId'],
    where: { productLineId, parentId: { not: null }, status: { not: FeatureStatus.deleted } },
    _count: { id: true },
  })
  const parentIds = childCounts
    .filter((row) => row.parentId && row._count.id > 0)
    .map((row) => row.parentId as string)
  if (parentIds.length === 0) return
  await prisma.feature.updateMany({
    where: { id: { in: parentIds }, productLineId },
    data: { type: FeatureType.module },
  })
}

async function reorganizePlatformBranch(
  productLineId: string,
  platformRootId: string,
  platformName: string,
  dryRun: boolean,
) {
  const siblings = await prisma.feature.findMany({
    where: { productLineId, parentId: platformRootId, status: { not: FeatureStatus.deleted } },
    orderBy: { order: 'asc' },
    select: { id: true, name: true, type: true, parentId: true },
  })

  if (siblings.length === 0) return { platform: platformName, moves: 0 }

  const names = siblings.map((s) => s.name)
  const moves = sortMovesForApply(inferHierarchyMoves(names))
  const nameToFeature = new Map(siblings.map((s) => [s.name, s]))

  let applied = 0
  for (const move of moves) {
    const child = nameToFeature.get(move.childName)
    const parent = nameToFeature.get(move.parentName)
    if (!child || !parent) continue
    if (child.parentId === parent.id) continue

    console.log(`  [${platformName}] ${move.childName} → ${move.parentName}  (${move.reason})`)

    if (!dryRun) {
      await prisma.$transaction([
        prisma.feature.update({
          where: { id: parent.id },
          data: { type: FeatureType.module },
        }),
        prisma.feature.update({
          where: { id: child.id },
          data: { parentId: parent.id },
        }),
      ])
    }
    applied += 1
  }

  return { platform: platformName, moves: applied }
}

async function main() {
  const dryRun = process.argv.includes('--dry-run')
  const plName = process.argv[2] && !process.argv[2].startsWith('-') ? process.argv[2] : '云租'

  const pl = await prisma.productLine.findFirst({ where: { name: plName } })
  if (!pl) throw new Error(`未找到产品线：${plName}`)

  console.log(dryRun ? '[dry-run] ' : '', `产品线：${pl.name} (${pl.id})`)

  let total = 0
  for (const rootName of PLATFORM_ROOTS) {
    const root = await prisma.feature.findFirst({
      where: { productLineId: pl.id, name: rootName, parentId: null },
    })
    if (!root) {
      console.log(`跳过：无根节点「${rootName}」`)
      continue
    }
    const result = await reorganizePlatformBranch(pl.id, root.id, rootName, dryRun)
    total += result.moves
  }

  console.log(`\n${dryRun ? '预计' : '已'}调整 ${total} 条父子关系`)
  if (!dryRun) {
    await ensureModuleTypesForParents(pl.id)
    console.log('已将含子节点的功能项标记为 module 类型')
  }
  if (!dryRun && total > 0) {
    const { syncProductLineOverviewFromPublicFeatures } = await import('../src/services/productLineOverview.service')
    const sync = await syncProductLineOverviewFromPublicFeatures(pl.id)
    console.log('总览同步:', sync.message)
  }
}

main()
  .catch((e) => {
    console.error(e)
    process.exit(1)
  })
  .finally(() => prisma.$disconnect())
