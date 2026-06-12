/**
 * 方式 B：从《云租需求说明书 V1.3》结构化导入全量功能库（支持 .docx / .md）
 *
 * 映射：PC功能 → 云租前台，APP功能 → 云租APP，后台功能 → 云租后台
 * 第 1～3 章 → 云租公共 / 章节 / 小节
 *
 * 用法：
 *   npx ts-node --transpile-only scripts/import-yunzu-v13-from-md.ts --wipe --import
 *   npx ts-node --transpile-only scripts/import-yunzu-v13-from-md.ts --wipe --import Doc-spec/云租需求说明书V1.3.docx
 *   npx ts-node --transpile-only scripts/import-yunzu-v13-from-md.ts --dry-run
 */
import 'dotenv/config'
import fs from 'fs'
import path from 'path'
import { PrismaClient, FeatureContentBlockType, FeatureStatus, FeatureType, DocumentStatus } from '@prisma/client'
import { clearProductLineGraph } from '../src/utils/neo4j'
import { persistKnowledgeFromContent } from '../src/services/knowledge.service'
import { syncProductLineOverviewFromPublicFeatures } from '../src/services/productLineOverview.service'
import { preprocessDocument } from '../src/services/documentPreprocess.service'
import {
  fieldListRowsToStorageMetadata,
  normalizeFieldListMarkdown,
  parseYunzuFieldTableMarkdown,
} from '../src/utils/fieldListContent'
import { execSync } from 'child_process'

const PRODUCT_LINE_NAME = '云租'
const DEFAULT_DOCX = path.resolve(__dirname, '../Doc-spec/云租需求说明书V1.3.docx')
const DEFAULT_MD = path.resolve(
  __dirname,
  '../../../产品文档/产品方案/01云租/02现场管理/一期-基础及现场管理/04 需求说明/云租需求说明书V1.3.md',
)

const PLATFORM_SECTION: Record<string, string> = {
  'PC功能': '云租前台',
  'APP功能': '云租APP',
  '后台功能': '云租后台',
}

const SUBSECTION_BLOCK: Record<string, FeatureContentBlockType> = {
  功能概述: FeatureContentBlockType.overview,
  流程说明: FeatureContentBlockType.rule,
  界面原型: FeatureContentBlockType.screenshot,
  业务逻辑: FeatureContentBlockType.rule,
  页面字段: FeatureContentBlockType.field,
  关联关系: FeatureContentBlockType.rule,
}

type ImportChange = {
  path: string[]
  nodeType: 'module' | 'feature'
  type: 'added'
  name: string
  description: string
  contentUpdates: Array<{
    blockType: FeatureContentBlockType
    operation: 'append'
    title: string | null
    content: string
    metadata?: Record<string, unknown>
  }>
}

const prisma = new PrismaClient()

type SourceKind = 'docx' | 'md'

function resolveSourcePath(): { filePath: string; kind: SourceKind } {
  const arg = process.argv.find((a) => /\.(md|docx)$/i.test(a))
  if (arg) {
    const filePath = path.resolve(arg)
    if (!fs.existsSync(filePath)) throw new Error(`文件不存在：${filePath}`)
    const ext = path.extname(filePath).toLowerCase()
    return { filePath, kind: ext === '.docx' ? 'docx' : 'md' }
  }
  if (fs.existsSync(DEFAULT_DOCX)) return { filePath: DEFAULT_DOCX, kind: 'docx' }
  if (fs.existsSync(DEFAULT_MD)) return { filePath: DEFAULT_MD, kind: 'md' }
  throw new Error(`未找到源文件。请指定 .docx 或 .md，或放置于：\n  ${DEFAULT_DOCX}\n  ${DEFAULT_MD}`)
}

async function loadMarkdownFromSource(filePath: string, kind: SourceKind, importDocId: string): Promise<{
  markdown: string
  warnings: string[]
}> {
  if (kind === 'md') {
    return { markdown: fs.readFileSync(filePath, 'utf8'), warnings: [] }
  }

  console.log('[preprocess] 正在将 DOCX 转为 Markdown（mammoth）…')
  const result = await preprocessDocument(importDocId, filePath, 'docx')
  if (result.warnings.length > 0) {
    console.log('[preprocess] 警告条数:', result.warnings.length)
    result.warnings.slice(0, 5).forEach((w) => console.log('  -', w))
  }
  const cachePath = path.join(path.dirname(filePath), `${path.basename(filePath, '.docx')}.import-cache.md`)
  fs.writeFileSync(cachePath, result.markdown, 'utf8')
  console.log('[preprocess] 已缓存 Markdown:', cachePath)
  return { markdown: result.markdown, warnings: result.warnings }
}

function trimContent(text: string): string {
  const t = text.trim()
  if (!t || t === '无') return ''
  return t
}

/** Markdown 图片：![](url) */
const MARKDOWN_IMAGE_RE = /!\[[^\]]*\]\(([^)]+)\)/g

function extractMarkdownImageUrls(text: string): string[] {
  const urls: string[] = []
  for (const match of text.matchAll(MARKDOWN_IMAGE_RE)) {
    const url = match[1].trim().replace(/^["']|["']$/g, '')
    if (url) urls.push(url)
  }
  return urls
}

function stripMarkdownImages(text: string): string {
  return text.replace(MARKDOWN_IMAGE_RE, '').trim()
}

function parseMarkdown(md: string): ImportChange[] {
  const lines = md.split(/\r?\n/)
  const changes: ImportChange[] = []
  let inFunctionalReq = false
  let currentPlatform: string | null = null
  let currentChapter = '文档公共'
  let currentFeature: ImportChange | null = null
  let currentSubsection: string | null = null
  let buffer: string[] = []

  const flushSubsection = () => {
    if (!currentFeature) {
      buffer = []
      return
    }
    const content = trimContent(buffer.join('\n'))
    buffer = []
    if (!content) return

    if (currentSubsection && SUBSECTION_BLOCK[currentSubsection]) {
      const blockType = SUBSECTION_BLOCK[currentSubsection]
      if (blockType === FeatureContentBlockType.screenshot) {
        const imageUrls = extractMarkdownImageUrls(content)
        if (imageUrls.length > 0) {
          imageUrls.forEach((url, index) => {
            currentFeature!.contentUpdates.push({
              blockType,
              operation: 'append',
              title: imageUrls.length > 1 ? `${currentSubsection} ${index + 1}` : currentSubsection,
              content: url,
            })
          })
          return
        }
        const captionOnly = stripMarkdownImages(content)
        if (captionOnly) {
          currentFeature!.contentUpdates.push({
            blockType: FeatureContentBlockType.overview,
            operation: 'append',
            title: currentSubsection,
            content: captionOnly,
          })
        }
        return
      }
      if (blockType === FeatureContentBlockType.field) {
        const normalized = normalizeFieldListMarkdown(content)
        const rows = parseYunzuFieldTableMarkdown(normalized)
        const { groups } = fieldListRowsToStorageMetadata(rows)
        currentFeature!.contentUpdates.push({
          blockType,
          operation: 'append',
          title: currentSubsection,
          content: normalized,
          metadata: groups.length > 0 ? { fieldGroups: groups } : undefined,
        })
        return
      }
      currentFeature.contentUpdates.push({
        blockType,
        operation: 'append',
        title: currentSubsection,
        content,
      })
      return
    }

    // 第 1～3 章：无 #### 时按 ## / ### 标题落 overview 或 rule
    currentFeature.contentUpdates.push({
      blockType: FeatureContentBlockType.overview,
      operation: 'append',
      title: currentSubsection || '说明',
      content,
    })
  }

  const flushFeature = () => {
    flushSubsection()
    if (!currentFeature) return
    if (currentFeature.contentUpdates.length === 0) {
      currentFeature.contentUpdates.push({
        blockType: FeatureContentBlockType.overview,
        operation: 'append',
        title: '功能概述',
        content: currentFeature.description || currentFeature.name,
      })
    }
    changes.push(currentFeature)
    currentFeature = null
    currentSubsection = null
  }

  const startFeature = (platformOrModule: string, name: string) => {
    flushFeature()
    const pathSegs = platformOrModule === '云租公共'
      ? ['云租公共', currentChapter, name]
      : [platformOrModule, name]
    currentFeature = {
      path: pathSegs,
      nodeType: 'feature',
      type: 'added',
      name,
      description: name,
      contentUpdates: [],
    }
  }

  for (const line of lines) {
    if (line.startsWith('# 功能需求说明')) {
      inFunctionalReq = true
      currentPlatform = null
      continue
    }

    const h2 = line.match(/^## (.+)$/)
    const h3 = line.match(/^### (.+)$/)
    const h4 = line.match(/^#### (.+)$/)
    const h1 = line.match(/^# (.+)$/)

    if (inFunctionalReq && h2) {
      const title = h2[1].trim()
      if (PLATFORM_SECTION[title]) {
        flushFeature()
        currentPlatform = PLATFORM_SECTION[title]
        continue
      }
    }

    if (inFunctionalReq && currentPlatform && h3) {
      startFeature(currentPlatform, h3[1].trim())
      continue
    }

    if (inFunctionalReq && currentFeature && h4) {
      flushSubsection()
      currentSubsection = h4[1].trim()
      continue
    }

    if (!inFunctionalReq && h1) {
      flushFeature()
      currentChapter = h1[1].trim()
      currentPlatform = null
      continue
    }

    if (!inFunctionalReq && h2) {
      startFeature('云租公共', h2[1].trim())
      currentSubsection = null
      buffer = []
      continue
    }

    if (!inFunctionalReq && h3) {
      if (currentFeature) flushSubsection()
      else startFeature('云租公共', h3[1].trim())
      currentSubsection = h3[1].trim()
      buffer = []
      continue
    }

    if (currentFeature) {
      buffer.push(line)
    }
  }

  flushFeature()
  return changes
}

function blockTypeLabel(type: FeatureContentBlockType): string {
  if (type === FeatureContentBlockType.rule) return '规则说明'
  if (type === FeatureContentBlockType.field) return '字段清单'
  if (type === FeatureContentBlockType.api) return '接口'
  if (type === FeatureContentBlockType.screenshot) return '效果图'
  return '概述'
}

async function applyImportChanges(
  productLineId: string,
  docId: string,
  docName: string,
  changes: ImportChange[],
) {
  const nextOrder = async (tx: typeof prisma, parentId: string | null) => {
    const lastSibling = await tx.feature.findFirst({
      where: { productLineId, parentId, status: { not: FeatureStatus.deleted } },
      orderBy: { order: 'desc' },
      select: { order: true },
    })
    return (lastSibling?.order ?? -1) + 1
  }

  await prisma.$transaction(async (tx) => {
    for (const change of changes) {
      let parentId: string | null = null
      let featureId: string | null = null

      for (let i = 0; i < change.path.length; i += 1) {
        const segment = change.path[i]
        const existing = await tx.feature.findFirst({
          where: { productLineId, parentId, name: segment, status: { not: FeatureStatus.deleted } },
        })
        if (existing) {
          parentId = existing.id
          featureId = existing.id
          continue
        }

        const isLeaf = i === change.path.length - 1
        const created = await tx.feature.create({
          data: {
            productLineId,
            parentId,
            name: segment,
            description: isLeaf ? change.description : undefined,
            type: isLeaf ? FeatureType.feature : FeatureType.module,
            status: FeatureStatus.added,
            order: await nextOrder(tx, parentId),
          },
        })
        await tx.featureHistory.create({
          data: {
            featureId: created.id,
            docId,
            docName,
            type: FeatureStatus.added,
            description: isLeaf ? change.description : `模块「${segment}」`,
          },
        })
        parentId = created.id
        featureId = created.id
      }

      if (!featureId) continue

      for (const update of change.contentUpdates) {
        const latest = await tx.featureContentBlock.findFirst({
          where: { featureId, type: update.blockType },
          orderBy: { order: 'desc' },
          select: { order: true },
        })
        await tx.featureContentBlock.create({
          data: {
            featureId,
            type: update.blockType,
            title: update.title || blockTypeLabel(update.blockType),
            content: update.content,
            sourceDocId: docId,
            order: (latest?.order ?? -1) + 1,
            metadata: {
              source: 'yunzu_v13_structured_import',
              ...(update.metadata || {}),
            },
          },
        })
      }
    }
  })
}

async function wipeProductLine(productLineId: string) {
  const docs = await prisma.document.findMany({
    where: { productLineId },
    select: { id: true },
  })
  const docIds = docs.map((d) => d.id)

  await prisma.$transaction(async (tx) => {
    if (docIds.length > 0) {
      await tx.aiTask.deleteMany({ where: { docId: { in: docIds } } })
      const orders = await tx.conflictOrder.findMany({ where: { docId: { in: docIds } }, select: { id: true } })
      if (orders.length > 0) {
        await tx.conflictItem.deleteMany({ where: { conflictId: { in: orders.map((o) => o.id) } } })
      }
      await tx.conflictOrder.deleteMany({ where: { docId: { in: docIds } } })
      await tx.document.deleteMany({ where: { id: { in: docIds } } })
    }

    await tx.currentKnowledgeState.deleteMany({ where: { productLineId } })
    await tx.knowledgeFact.deleteMany({ where: { productLineId } })
    await tx.knowledgeChunk.deleteMany({ where: { productLineId } })
    await tx.productLineOverviewSection.deleteMany({ where: { productLineId } })
    await tx.feature.deleteMany({ where: { productLineId } })
    await tx.changeProposal.deleteMany({ where: { productLineId } })

    await tx.productLine.update({
      where: { id: productLineId },
      data: {
        currentMergedContent: null,
        version: 0,
        isProcessing: false,
      },
    })
  })

  try {
    await clearProductLineGraph(productLineId)
  } catch (err) {
    console.warn('[wipe] Neo4j 清空跳过:', String(err))
  }
}

async function main() {
  const dryRun = process.argv.includes('--dry-run')
  const doWipe = process.argv.includes('--wipe')
  const doImport = process.argv.includes('--import')

  if (!dryRun && !(doWipe && doImport)) {
    console.log('请使用：--dry-run  或  --wipe --import')
    process.exit(1)
  }

  const { filePath: sourcePath, kind: sourceKind } = resolveSourcePath()
  const sourceFileName = path.basename(sourcePath)

  const pl = await prisma.productLine.findFirst({ where: { name: PRODUCT_LINE_NAME } })
  if (!pl) throw new Error(`未找到产品线：${PRODUCT_LINE_NAME}`)

  const logParseSummary = (changes: ImportChange[], mdDocId: string) => {
    const byPlatform = changes.reduce<Record<string, number>>((acc, c) => {
      const key = c.path[0]
      acc[key] = (acc[key] || 0) + 1
      return acc
    }, {})
    const screenshotBlocks = changes.reduce((n, c) => (
      n + c.contentUpdates.filter((u) => u.blockType === FeatureContentBlockType.screenshot).length
    ), 0)
    console.log('源文件:', sourcePath, `(${sourceKind})`)
    console.log('产品线:', pl.name, pl.id)
    console.log('资源目录 documentId:', mdDocId)
    console.log('解析功能点数:', changes.length)
    console.log('分布:', byPlatform)
    console.log('效果图（screenshot）块数:', screenshotBlocks)
  }

  if (dryRun) {
    const dryDocId = `dry-run-${Date.now()}`
    const { markdown: md } = await loadMarkdownFromSource(sourcePath, sourceKind, dryDocId)
    const changes = parseMarkdown(md)
    logParseSummary(changes, dryDocId)
    const withShots = changes.find((c) => c.contentUpdates.some((u) => u.blockType === FeatureContentBlockType.screenshot))
    console.log('\n含效果图示例:')
    console.log(JSON.stringify(withShots, null, 2).slice(0, 2000))
    return
  }

  console.log('\n[wipe] 清空产品线数据...')
  await wipeProductLine(pl.id)

  const doc = await prisma.document.create({
    data: {
      productLineId: pl.id,
      projectName: '云租V1.3全量导入',
      jiraNumbers: [],
      fileName: sourceFileName,
      fileUrl: sourcePath,
      fileType: sourceKind,
      fileSize: fs.statSync(sourcePath).size,
      status: DocumentStatus.processing,
      preprocessStatus: 'pending',
      summary: '云租需求说明书 V1.3 结构化全量导入（方式B，DOCX/MD）',
    },
  })

  const { markdown: md } = await loadMarkdownFromSource(sourcePath, sourceKind, doc.id)
  const changes = parseMarkdown(md)
  logParseSummary(changes, doc.id)

  await prisma.document.update({
    where: { id: doc.id },
    data: {
      status: DocumentStatus.success,
      preprocessStatus: 'completed',
      preprocessedMarkdown: md,
      parsedContent: md,
    },
  })

  console.log('[import] 写入功能库...')
  await applyImportChanges(pl.id, doc.id, sourceFileName, changes)

  console.log('[import] 写入知识分片...')
  await persistKnowledgeFromContent({
    productLineId: pl.id,
    docId: doc.id,
    content: md,
    source: 'document_step4',
    changes: changes.map((c) => ({
      path: c.path,
      type: FeatureStatus.added,
      name: c.name,
      description: c.description,
    })),
  })

  const counts = await prisma.$transaction([
    prisma.feature.count({ where: { productLineId: pl.id } }),
    prisma.featureContentBlock.count({
      where: { feature: { productLineId: pl.id } },
    }),
    prisma.knowledgeChunk.count({ where: { productLineId: pl.id } }),
  ])

  const overviewSync = await syncProductLineOverviewFromPublicFeatures(pl.id)

  console.log('[hierarchy] 按页面命名推断功能树层级…')
  execSync(`npx ts-node --transpile-only scripts/reorganize-feature-hierarchy.ts ${PRODUCT_LINE_NAME}`, {
    stdio: 'inherit',
    cwd: path.resolve(__dirname, '..'),
  })

  console.log('\n完成。')
  console.log('文档 ID:', doc.id)
  console.log('功能节点数:', counts[0])
  console.log('内容块数:', counts[1])
  console.log('知识分片数:', counts[2])
  console.log('产品线总览:', overviewSync.message)
}

main()
  .catch((err) => {
    console.error(err)
    process.exit(1)
  })
  .finally(() => prisma.$disconnect())
