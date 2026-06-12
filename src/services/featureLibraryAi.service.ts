import { FeatureContentBlockType, FeatureStatus, FeatureType } from '@prisma/client'
import { prisma } from '../utils/prisma'
import { NotFoundError } from '../utils/errors'

export type FeatureLibraryHitBlock = {
  id: string
  type: FeatureContentBlockType
  title: string | null
  snippet: string
  score: number
}

export type FeatureLibraryHitHistory = {
  id: string
  docName: string
  type: FeatureStatus
  description: string
  date: Date
  score: number
}

export type FeatureLibraryHit = {
  id: string
  name: string
  type: FeatureType
  status: FeatureStatus
  path: string[]
  description: string | null
  score: number
  matchedFields: string[]
  contentBlocks: FeatureLibraryHitBlock[]
  histories: FeatureLibraryHitHistory[]
}

export type FeatureLibrarySearchResult = {
  productLine: {
    id: string
    name: string
  }
  question: string
  keywords: string[]
  hits: FeatureLibraryHit[]
  materials: Array<{
    title: string
    content: string
  }>
  contextText: string
}

type SearchFeature = {
  id: string
  parentId: string | null
  name: string
  description: string | null
  type: FeatureType
  status: FeatureStatus
  contentBlocks: Array<{
    id: string
    type: FeatureContentBlockType
    title: string | null
    content: string
    metadata?: unknown | null
    order: number
  }>
  histories: Array<{
    id: string
    docName: string
    type: FeatureStatus
    description: string
    date: Date
  }>
}

const DEFAULT_LIMIT = 8
const MAX_LIMIT = 20
const BLOCK_SNIPPET_CHARS = 800
const HISTORY_SNIPPET_CHARS = 300
const MAX_CONTEXT_CHARS = 30_000

function isDeletedContentBlock(block: { metadata?: unknown | null }) {
  return Boolean(
    block.metadata
      && typeof block.metadata === 'object'
      && 'deleted' in block.metadata
      && (block.metadata as { deleted?: unknown }).deleted,
  )
}

const CONTENT_TYPE_LABELS: Record<FeatureContentBlockType, string> = {
  overview: '概述',
  screenshot: '效果图',
  rule: '规则说明',
  field: '字段清单',
  api: '接口',
}

const STOP_WORDS = new Set([
  '一下',
  '哪些',
  '什么',
  '怎么',
  '如何',
  '是否',
  '以及',
  '还有',
  '这个',
  '那个',
  '请问',
  '请',
  '的',
  '了',
  '和',
  '与',
  '或',
])

function normalizeLimit(limit?: number) {
  if (!limit || !Number.isFinite(limit)) return DEFAULT_LIMIT
  return Math.min(Math.max(Math.floor(limit), 1), MAX_LIMIT)
}

function normalizeText(text: string) {
  return text.toLowerCase().replace(/\s+/g, '')
}

function compactText(text: string, maxChars: number) {
  const normalized = text.replace(/\s+/g, ' ').trim()
  if (normalized.length <= maxChars) return normalized
  return `${normalized.slice(0, maxChars)}...`
}

function extractKeywords(question: string) {
  const raw = question
    .replace(/[，。！？、；：,.!?;:()[\]{}"'`~@#$%^&*+=|\\/<>《》【】（）]/g, ' ')
    .split(/\s+/)
    .map((item) => item.trim())
    .filter(Boolean)

  const keywords = new Set<string>()
  for (const item of raw) {
    if (item.length >= 2 && !STOP_WORDS.has(item)) keywords.add(item)
    const chineseParts = item.match(/[\u4e00-\u9fa5]{2,}/g) || []
    for (const part of chineseParts) {
      if (!STOP_WORDS.has(part)) keywords.add(part)
      if (part.length >= 4) {
        for (let size = 2; size <= Math.min(6, part.length); size += 1) {
          for (let i = 0; i <= part.length - size; i += 1) {
            const token = part.slice(i, i + size)
            if (!STOP_WORDS.has(token)) keywords.add(token)
          }
        }
      }
    }
  }

  return Array.from(keywords).slice(0, 80)
}

function scoreText(text: string | null | undefined, keywords: string[], weight: number) {
  if (!text) return 0
  const normalized = normalizeText(text)
  let score = 0
  for (const keyword of keywords) {
    const token = normalizeText(keyword)
    if (!token) continue
    if (normalized.includes(token)) score += weight + Math.min(token.length, 8)
  }
  return score
}

function buildFeaturePath(feature: SearchFeature, featureMap: Map<string, SearchFeature>) {
  const path: string[] = []
  const visited = new Set<string>()
  let current: SearchFeature | undefined = feature
  while (current && !visited.has(current.id)) {
    visited.add(current.id)
    path.unshift(current.name)
    current = current.parentId ? featureMap.get(current.parentId) : undefined
  }
  return path
}

function formatHitForMaterial(hit: FeatureLibraryHit) {
  const lines = [
    `# ${hit.path.join(' > ')}`,
    `节点类型：${hit.type}`,
    `当前状态：${hit.status}`,
  ]
  if (hit.description) lines.push(`描述：${compactText(hit.description, 500)}`)

  for (const block of hit.contentBlocks) {
    lines.push('')
    lines.push(`## ${CONTENT_TYPE_LABELS[block.type]}${block.title ? `：${block.title}` : ''}`)
    lines.push(block.snippet)
  }

  if (hit.histories.length > 0) {
    lines.push('')
    lines.push('## 历史版本与更新记录')
    for (const history of hit.histories) {
      lines.push(`- ${history.date.toISOString().slice(0, 10)} ${history.docName} [${history.type}] ${history.description}`)
    }
  }

  return lines.join('\n')
}

function buildContextText(hits: FeatureLibraryHit[]) {
  const sections: string[] = []
  let total = 0
  for (const hit of hits) {
    const section = formatHitForMaterial(hit)
    if (total + section.length > MAX_CONTEXT_CHARS) break
    sections.push(section)
    total += section.length
  }
  return sections.join('\n\n---\n\n')
}

export async function searchFeatureLibraryContext(input: {
  productLineId: string
  question: string
  limit?: number
}): Promise<FeatureLibrarySearchResult> {
  const question = input.question.trim()
  const limit = normalizeLimit(input.limit)
  const keywords = extractKeywords(question)

  const productLine = await prisma.productLine.findFirst({
    where: { id: input.productLineId, deletedAt: null },
    select: { id: true, name: true },
  })
  if (!productLine) {
    throw new NotFoundError('产品线')
  }

  const features = await prisma.feature.findMany({
    where: {
      productLineId: input.productLineId,
      status: { not: FeatureStatus.deleted },
    },
    orderBy: [{ order: 'asc' }, { createdAt: 'asc' }],
    include: {
      contentBlocks: { orderBy: [{ type: 'asc' }, { order: 'asc' }, { createdAt: 'asc' }] },
      histories: { orderBy: { date: 'desc' }, take: 8 },
    },
  })

  const searchableFeatures = (features as SearchFeature[]).map((feature) => ({
    ...feature,
    contentBlocks: feature.contentBlocks.filter((block) => !isDeletedContentBlock(block)),
  }))
  const featureMap = new Map<string, SearchFeature>()
  for (const feature of searchableFeatures) featureMap.set(feature.id, feature)

  const scored = searchableFeatures
    .map((feature) => {
      const blockHits = feature.contentBlocks
        .map((block) => ({
          id: block.id,
          type: block.type,
          title: block.title,
          snippet: compactText(block.content, BLOCK_SNIPPET_CHARS),
          score: scoreText(block.title, keywords, 8) + scoreText(block.content, keywords, 4),
          order: block.order,
        }))
        .filter((block) => block.score > 0)
        .sort((a, b) => b.score - a.score || a.order - b.order)
        .slice(0, 5)

      const historyHits = feature.histories
        .map((history) => ({
          id: history.id,
          docName: history.docName,
          type: history.type,
          description: compactText(history.description, HISTORY_SNIPPET_CHARS),
          date: history.date,
          score: scoreText(history.docName, keywords, 4) + scoreText(history.description, keywords, 3),
        }))
        .filter((history) => history.score > 0)
        .sort((a, b) => b.score - a.score)
        .slice(0, 5)

      const nameScore = scoreText(feature.name, keywords, 20)
      const descScore = scoreText(feature.description, keywords, 8)
      const blockScore = blockHits.reduce((sum, block) => sum + block.score, 0)
      const historyScore = historyHits.reduce((sum, history) => sum + history.score, 0)
      const totalScore = nameScore + descScore + blockScore + historyScore

      const matchedFields = [
        nameScore > 0 ? 'name' : null,
        descScore > 0 ? 'description' : null,
        blockScore > 0 ? 'contentBlocks' : null,
        historyScore > 0 ? 'histories' : null,
      ].filter(Boolean) as string[]

      const fallbackBlocks = blockHits.length > 0
        ? blockHits
        : feature.contentBlocks.slice(0, 3).map((block) => ({
            id: block.id,
            type: block.type,
            title: block.title,
            snippet: compactText(block.content, BLOCK_SNIPPET_CHARS),
            score: 0,
          }))

      return {
        id: feature.id,
        name: feature.name,
        type: feature.type,
        status: feature.status,
        path: buildFeaturePath(feature, featureMap),
        description: feature.description,
        score: totalScore,
        matchedFields,
        contentBlocks: fallbackBlocks,
        histories: historyHits,
      }
    })
    .filter((hit) => hit.score > 0)
    .sort((a, b) => b.score - a.score || a.path.length - b.path.length)
    .slice(0, limit)

  const hits = scored.length > 0
    ? scored
    : searchableFeatures.slice(0, Math.min(limit, 5)).map((feature) => ({
        id: feature.id,
        name: feature.name,
        type: feature.type,
        status: feature.status,
        path: buildFeaturePath(feature, featureMap),
        description: feature.description,
        score: 0,
        matchedFields: [],
        contentBlocks: feature.contentBlocks.slice(0, 3).map((block) => ({
          id: block.id,
          type: block.type,
          title: block.title,
          snippet: compactText(block.content, BLOCK_SNIPPET_CHARS),
          score: 0,
        })),
        histories: [],
      }))

  const contextText = buildContextText(hits)
  return {
    productLine,
    question,
    keywords,
    hits,
    contextText,
    materials: contextText
      ? [{ title: `功能库上下文：${productLine.name}`, content: contextText }]
      : [],
  }
}
