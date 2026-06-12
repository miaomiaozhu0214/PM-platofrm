import { FeatureContentBlockType, FeatureStatus, Prisma } from '@prisma/client'
import { prisma } from '../utils/prisma'

/** 功能库中承载第 1～3 章内容的根模块名（与导入脚本一致） */
export const PUBLIC_FEATURE_ROOT_NAME = '云租公共'

/** 与 Prisma enum ProductLineOverviewGroup 取值一致；用字面量避免 dev 热重载时旧 client 无枚举导致启动崩溃 */
export const OVERVIEW_GROUP_KEYS = ['project_overview', 'glossary', 'business_flow'] as const
export type OverviewGroupKey = typeof OVERVIEW_GROUP_KEYS[number]

const CHAPTER_GROUP: Record<string, OverviewGroupKey> = {
  项目概述: 'project_overview',
  定义术语及功能清单: 'glossary',
  业务流程: 'business_flow',
}

const GROUP_LABEL: Record<OverviewGroupKey, string> = {
  project_overview: '项目概述',
  glossary: '术语与功能清单',
  business_flow: '业务流程',
}

const HIGHLIGHT_BY_TITLE: Record<string, 'summary' | 'background' | 'goal' | 'flows'> = {
  应用场景: 'summary',
  背景及现状: 'background',
  建设目标: 'goal',
}

type ContentBlockRow = {
  type: FeatureContentBlockType
  title: string | null
  content: string
  order: number
  metadata?: unknown
}

function isDeletedBlock(metadata: unknown): boolean {
  return Boolean(
    metadata
      && typeof metadata === 'object'
      && 'deleted' in metadata
      && (metadata as { deleted?: unknown }).deleted,
  )
}

function formatFeatureBlocks(blocks: ContentBlockRow[]): string {
  const active = blocks
    .filter((b) => !isDeletedBlock(b.metadata))
    .sort((a, b) => a.order - b.order)

  if (active.length === 0) return ''

  return active
    .map((block) => {
      const heading = block.title?.trim() || blockLabel(block.type)
      return `### ${heading}\n\n${block.content.trim()}`
    })
    .join('\n\n')
}

function blockLabel(type: FeatureContentBlockType): string {
  if (type === FeatureContentBlockType.overview) return '概述'
  if (type === FeatureContentBlockType.rule) return '规则说明'
  if (type === FeatureContentBlockType.field) return '字段清单'
  if (type === FeatureContentBlockType.screenshot) return '界面原型'
  if (type === FeatureContentBlockType.api) return '接口'
  return '说明'
}

function excerpt(text: string, max = 220): string {
  const flat = text.replace(/\s+/g, ' ').trim()
  if (flat.length <= max) return flat
  return `${flat.slice(0, max)}…`
}

export async function syncProductLineOverviewFromPublicFeatures(productLineId: string) {
  const publicRoot = await prisma.feature.findFirst({
    where: {
      productLineId,
      parentId: null,
      name: PUBLIC_FEATURE_ROOT_NAME,
      status: { not: FeatureStatus.deleted },
    },
    select: { id: true },
  })

  if (!publicRoot) {
    await prisma.productLineOverviewSection.deleteMany({ where: { productLineId } })
    return { sectionCount: 0, message: '未找到云租公共模块，已清空总览' }
  }

  const chapters = await prisma.feature.findMany({
    where: { productLineId, parentId: publicRoot.id, status: { not: FeatureStatus.deleted } },
    orderBy: { order: 'asc' },
    select: { id: true, name: true },
  })

  const rows: Prisma.ProductLineOverviewSectionCreateManyInput[] = []
  let orderCursor = 0

  for (const chapter of chapters) {
    const group = CHAPTER_GROUP[chapter.name]
    if (!group) continue

    const items = await prisma.feature.findMany({
      where: { productLineId, parentId: chapter.id, status: { not: FeatureStatus.deleted } },
      orderBy: { order: 'asc' },
      include: {
        contentBlocks: {
          orderBy: [{ order: 'asc' }, { createdAt: 'asc' }],
          select: { type: true, title: true, content: true, order: true, metadata: true },
        },
      },
    })

    for (const item of items) {
      const content = formatFeatureBlocks(item.contentBlocks)
      if (!content.trim()) continue
      rows.push({
        productLineId,
        group,
        title: item.name,
        content,
        order: orderCursor++,
        sourceFeatureId: item.id,
      })
    }

    // 章下仅有模块、子节点在更深层时（如「定义及术语」下多个 ###）
    if (items.length === 0) {
      const chapterBlocks = await prisma.featureContentBlock.findMany({
        where: { featureId: chapter.id },
        orderBy: [{ order: 'asc' }, { createdAt: 'asc' }],
        select: { type: true, title: true, content: true, order: true, metadata: true },
      })
      const content = formatFeatureBlocks(chapterBlocks)
      if (content.trim()) {
        rows.push({
          productLineId,
          group,
          title: chapter.name,
          content,
          order: orderCursor++,
          sourceFeatureId: chapter.id,
        })
      }
    }
  }

  await prisma.$transaction([
    prisma.productLineOverviewSection.deleteMany({ where: { productLineId } }),
    ...(rows.length > 0
      ? [prisma.productLineOverviewSection.createMany({ data: rows })]
      : []),
  ])

  return { sectionCount: rows.length, message: `已同步 ${rows.length} 条总览小节` }
}

export async function getProductLineOverview(productLineId: string) {
  const sections = await prisma.productLineOverviewSection.findMany({
    where: { productLineId },
    orderBy: [{ group: 'asc' }, { order: 'asc' }],
  })

  const groups = OVERVIEW_GROUP_KEYS.map((group) => ({
    group,
    title: GROUP_LABEL[group],
    sections: sections
      .filter((s) => s.group === group)
      .map((s) => ({
        id: s.id,
        title: s.title,
        content: s.content,
        order: s.order,
        sourceFeatureId: s.sourceFeatureId,
      })),
  })).filter((g) => g.sections.length > 0)

  const highlights: Array<{ key: string; title: string; excerpt: string; sectionId?: string }> = []
  const allSections = groups.flatMap((g) => g.sections)

  const pickHighlight = (key: 'summary' | 'background' | 'goal', label: string) => {
    const section = allSections.find((s) => HIGHLIGHT_BY_TITLE[s.title] === key)
    if (!section) return
    highlights.push({
      key,
      title: label,
      excerpt: excerpt(section.content),
      sectionId: section.id,
    })
  }

  pickHighlight('summary', '概述')
  pickHighlight('background', '业务背景')
  pickHighlight('goal', '建设目标')

  const flowGroup = groups.find((g) => g.group === 'business_flow')
  if (flowGroup && flowGroup.sections.length > 0) {
    highlights.push({
      key: 'flows',
      title: '业务流程',
      excerpt: `共 ${flowGroup.sections.length} 个流程：${flowGroup.sections.slice(0, 3).map((s) => s.title).join('、')}${flowGroup.sections.length > 3 ? '…' : ''}`,
      sectionId: flowGroup.sections[0]?.id,
    })
  }

  return { highlights, groups, sectionCount: sections.length }
}
