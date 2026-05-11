import { FeatureStatus } from '@prisma/client'
import { prisma } from '../utils/prisma'
import { extractHtmlChunks } from '../utils/documentParser'
import type { CompareKnowledgeChunk, DifferenceDto } from '../types'

const CHUNK_SOURCE_DOCUMENT = 'document_step4'
const CHUNK_SOURCE_MANUAL = 'manual_conflict_resolution'
const COMPARE_MAX_CHUNKS = Number(process.env.COMPARE_KNOWLEDGE_MAX_CHUNKS || 8)
const COMPARE_MAX_TOTAL_CHARS = Number(process.env.COMPARE_KNOWLEDGE_MAX_CHARS || 40_000)
const HIGH_RISK_KEYWORDS = ['删除', '取消', '下线', '状态', '流转', '驳回', '审批', '审核', '金额', '退款', '支付', '结算', '权限', '角色', '可见', '同步', '回调']

function normalizeKey(input: string): string {
  const key = input
    .toLowerCase()
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 180)
  return key || `chunk-${Date.now()}`
}

function extractImageRefs(html: string): Array<{ imageUrl: string; imagePath?: string }> {
  const regex = /<img[^>]*src=["']([^"']+)["'][^>]*>/gi
  const refs: Array<{ imageUrl: string; imagePath?: string }> = []
  let match: RegExpExecArray | null = null
  while ((match = regex.exec(html)) !== null) {
    const imageUrl = match[1]
    refs.push({
      imageUrl,
      imagePath: imageUrl.startsWith('/uploads/') ? imageUrl : undefined,
    })
  }
  return refs
}

async function createChunkVersion(
  tx: any,
  params: {
    productLineId: string
    docId: string
    logicalChunkKey: string
    title: string
    content: string
    source: string
    images?: Array<{ imageUrl: string; imagePath?: string }>
  },
) {
  const latest = await tx.knowledgeChunk.findFirst({
    where: {
      productLineId: params.productLineId,
      logicalChunkKey: params.logicalChunkKey,
    },
    orderBy: { version: 'desc' },
    select: { version: true },
  })
  const version = (latest?.version ?? 0) + 1
  const chunk = await tx.knowledgeChunk.create({
    data: {
      productLineId: params.productLineId,
      docId: params.docId,
      logicalChunkKey: params.logicalChunkKey,
      title: params.title.slice(0, 500),
      content: params.content,
      source: params.source,
      version,
      images: params.images?.length
        ? {
            create: params.images.map((img) => ({
              imageUrl: img.imageUrl,
              imagePath: img.imagePath,
            })),
          }
        : undefined,
    },
    select: { id: true },
  })
  await tx.currentKnowledgeState.upsert({
    where: {
      productLineId_logicalChunkKey: {
        productLineId: params.productLineId,
        logicalChunkKey: params.logicalChunkKey,
      },
    },
    create: {
      productLineId: params.productLineId,
      logicalChunkKey: params.logicalChunkKey,
      chunkId: chunk.id,
    },
    update: {
      chunkId: chunk.id,
    },
  })
  return chunk.id
}

export async function persistKnowledgeFromContent(params: {
  productLineId: string
  docId: string
  content: string
  source?: string
  changes?: Array<{
    path: string[]
    type: FeatureStatus
    name: string
    description?: string | null
  }>
}) {
  const source = params.source ?? CHUNK_SOURCE_DOCUMENT
  const htmlChunks = extractHtmlChunks(params.content || '')
  await prisma.$transaction(async (tx) => {
    const txAny = tx as any
    for (let i = 0; i < htmlChunks.length; i++) {
      const chunk = htmlChunks[i]
      const logicalChunkKey = normalizeKey(`${chunk.title}|${i}`)
      const images = extractImageRefs(chunk.content)
      await createChunkVersion(txAny, {
        productLineId: params.productLineId,
        docId: params.docId,
        logicalChunkKey,
        title: chunk.title,
        content: chunk.content,
        source,
        images,
      })
    }
    if (params.changes?.length) {
      await txAny.knowledgeFact.createMany({
        data: params.changes.map((change) => ({
          productLineId: params.productLineId,
          docId: params.docId,
          factKey: normalizeKey(change.path.join('>') || change.name),
          subject: change.path.join('>') || change.name,
          predicate: change.type,
          object: change.description || change.name,
          source,
        })),
      })
    }
  })
}

export async function persistManualConflictKnowledge(params: {
  productLineId: string
  docId: string
  conflictItems: Array<{ description: string; resolutionText: string; ignored: boolean }>
}) {
  await prisma.$transaction(async (tx) => {
    const txAny = tx as any
    for (const item of params.conflictItems) {
      const logicalChunkKey = normalizeKey(item.description)
      const content = item.resolutionText || item.description
      const chunkId = await createChunkVersion(txAny, {
        productLineId: params.productLineId,
        docId: params.docId,
        logicalChunkKey,
        title: item.description.slice(0, 500),
        content,
        source: CHUNK_SOURCE_MANUAL,
        images: extractImageRefs(content),
      })
      await txAny.knowledgeFact.create({
        data: {
          productLineId: params.productLineId,
          docId: params.docId,
          chunkId,
          factKey: logicalChunkKey,
          subject: item.description.slice(0, 300),
          predicate: item.ignored ? 'ignored_conflict' : 'resolved_conflict',
          object: content.slice(0, 4000),
          source: CHUNK_SOURCE_MANUAL,
        },
      })
    }
  })
}

export async function getCurrentKnowledgeSnapshot(productLineId: string) {
  const prismaAny = prisma as any
  try {
    return await prismaAny.currentKnowledgeState.findMany({
      where: { productLineId },
      include: {
        chunk: {
          include: {
            images: true,
            document: { select: { id: true, fileName: true } },
          },
        },
      },
      orderBy: { updatedAt: 'asc' },
    })
  } catch (err) {
    // 某些环境/分支可能未创建 current_knowledge_states（历史遗留）。
    // 对于检索/比对链路：缺快照时直接降级为“无证据”，避免全链路 500。
    const msg = String(err)
    if (msg.includes('current_knowledge_states') && msg.includes('does not exist')) {
      return []
    }
    throw err
  }
}

function splitToKeywords(input: string): string[] {
  return input
    .split(/[\s>（）()、，,。：:；;\/|]+/)
    .map((item) => item.trim())
    .filter((item) => item.length >= 2)
}

function uniqByOrder(items: string[], limit = 30): string[] {
  const seen = new Set<string>()
  const result: string[] = []
  for (const item of items) {
    const normalized = item.toLowerCase()
    if (seen.has(normalized)) continue
    seen.add(normalized)
    result.push(item)
    if (result.length >= limit) break
  }
  return result
}

function extractFallbackKeywords(content: string): string[] {
  const matched = content.match(/[\u4e00-\u9fa5A-Za-z0-9]{2,20}/g) ?? []
  return uniqByOrder(matched, 20)
}

export interface CompareKnowledgeContext {
  chunks: CompareKnowledgeChunk[]
  matchedFeatureCount: number
  totalChunkChars: number
  riskSignals: string[]
  usedFallback: boolean
}

interface ScoredKnowledgeChunk extends CompareKnowledgeChunk {
  score: number
  matchedKeywordCount: number
}

export async function retrieveCompareKnowledgeContext(params: {
  productLineId: string
  coveredFeatures: string[]
  parsedContent: string
  relatedEntities?: string[]
}) : Promise<CompareKnowledgeContext> {
  const snapshot = await getCurrentKnowledgeSnapshot(params.productLineId)
  const featureKeywords = uniqByOrder(
    params.coveredFeatures.flatMap((feature) => [feature, ...splitToKeywords(feature)]),
    40,
  )
  const graphKeywords = uniqByOrder(params.relatedEntities?.flatMap((item) => splitToKeywords(item)) ?? [], 20)
  const fallbackKeywords = featureKeywords.length > 0 ? [] : extractFallbackKeywords(params.parsedContent)
  const keywords = uniqByOrder([...featureKeywords, ...graphKeywords, ...fallbackKeywords], 50)
  const usedFallback = featureKeywords.length === 0 && fallbackKeywords.length > 0

  if (keywords.length === 0) {
    return {
      chunks: [],
      matchedFeatureCount: 0,
      totalChunkChars: 0,
      riskSignals: [],
      usedFallback,
    }
  }

  const matchedFeatureCount = params.coveredFeatures.filter((feature) => {
    const pieces = uniqByOrder([feature, ...splitToKeywords(feature)], 10)
    return pieces.some((piece) => keywords.includes(piece))
  }).length

  const scored: ScoredKnowledgeChunk[] = snapshot
    .map((state: any): ScoredKnowledgeChunk => {
      const title = String(state.chunk.title || '')
      const content = String(state.chunk.content || '')
      let score = 0
      let matchedKeywordCount = 0
      for (const kw of keywords) {
        const inTitle = title.includes(kw)
        const inContent = content.includes(kw)
        if (inTitle || inContent) matchedKeywordCount += 1
        if (inTitle) score += 3
        if (inContent) score += 1
      }
      if (state.chunk.source === CHUNK_SOURCE_MANUAL) score += 1
      return {
        id: state.chunk.id as string,
        logicalChunkKey: state.logicalChunkKey as string,
        title,
        content,
        score,
        matchedKeywordCount,
      }
    })
    .filter((item: ScoredKnowledgeChunk) => (item.score ?? 0) > 0)
    .sort((a: ScoredKnowledgeChunk, b: ScoredKnowledgeChunk) => {
      const scoreA = a.score ?? 0
      const scoreB = b.score ?? 0
      if (scoreB !== scoreA) return scoreB - scoreA
      if (b.matchedKeywordCount !== a.matchedKeywordCount) return b.matchedKeywordCount - a.matchedKeywordCount
      return a.title.length - b.title.length
    })

  const chunks: CompareKnowledgeChunk[] = []
  let totalChunkChars = 0
  for (const item of scored) {
    const nextChars = item.title.length + item.content.length
    if (chunks.length >= COMPARE_MAX_CHUNKS) break
    if (chunks.length > 0 && totalChunkChars + nextChars > COMPARE_MAX_TOTAL_CHARS) break
    totalChunkChars += nextChars
    chunks.push({
      id: item.id,
      logicalChunkKey: item.logicalChunkKey,
      title: item.title,
      content: item.content,
      score: item.score,
    })
  }

  const riskSignals = uniqByOrder(
    HIGH_RISK_KEYWORDS.filter((keyword) =>
      params.parsedContent.includes(keyword)
      || params.coveredFeatures.some((feature) => feature.includes(keyword))
      || (params.relatedEntities ?? []).some((item) => item.includes(keyword)),
    ),
    HIGH_RISK_KEYWORDS.length,
  )

  return {
    chunks,
    matchedFeatureCount,
    totalChunkChars,
    riskSignals,
    usedFallback,
  }
}

export function buildStep4InputFromDiffs(
  baselineContent: string,
  differences: DifferenceDto[],
  manualResolutions: Array<{ description: string; resolutionText: string; ignored: boolean }> = [],
) {
  const diffSection = differences
    .map((d, idx) => {
      const path = d.featurePath || d.section || '未指定路径'
      return `<h3>差异${idx + 1} - ${path}</h3><p>类型：${d.type}</p><p>${d.description || ''}</p><p>${d.targetText || d.originalText || ''}</p>`
    })
    .join('\n')
  const manualSection = manualResolutions
    .map((r, idx) => `<h3>人工决议${idx + 1}</h3><p>${r.description}</p><p>${r.resolutionText}</p><p>ignored=${String(r.ignored)}</p>`)
    .join('\n')
  return `<h2>当前基线参考</h2>${baselineContent || '<p>无</p>'}<h2>本次变更</h2>${diffSection || '<p>无差异</p>'}<h2>人工冲突决议</h2>${manualSection || '<p>无</p>'}`
}

export async function searchKnowledge(params: { productLineId: string; question: string }) {
  const keywords = params.question
    .split(/[\s,，。！？；、]+/)
    .map((w) => w.trim())
    .filter((w) => w.length >= 2)
    .slice(0, 10)
  const states = await getCurrentKnowledgeSnapshot(params.productLineId)
  const matchedChunks = states
    .map((state: any) => {
      const score = keywords.reduce((acc, kw) => {
        return acc + (state.chunk.title.includes(kw) || state.chunk.content.includes(kw) ? 1 : 0)
      }, 0)
      return { state, score }
    })
    .filter((x: any) => x.score > 0)
    .sort((a: any, b: any) => b.score - a.score)
    .slice(0, 8)
  const prismaAny = prisma as any
  let facts: any[] = []
  try {
    facts = await prismaAny.knowledgeFact.findMany({
      where: {
        productLineId: params.productLineId,
        OR: keywords.map((kw) => ({
          OR: [
            { subject: { contains: kw, mode: 'insensitive' } },
            { object: { contains: kw, mode: 'insensitive' } },
          ],
        })),
      },
      take: 20,
      orderBy: { createdAt: 'desc' },
    })
  } catch (err) {
    const msg = String(err)
    if (msg.includes('knowledge_facts') && msg.includes('does not exist')) {
      facts = []
    } else {
      throw err
    }
  }
  return { matchedChunks, facts }
}
