// src/utils/documentParser.ts
/**
 * 本地文档文本提取工具
 * 支持 .docx、.pdf、.md、.html
 * 提取出的原始文本将传入 Kimi Step 1 进行进一步解析
 */

import mammoth from 'mammoth'
import pdfParse from 'pdf-parse'
import fs from 'fs'
import path from 'path'
import { ValidationError } from './errors'
import { logger } from './logger'

import crypto from 'crypto'

export type SupportedFileType = 'docx' | 'pdf' | 'md' | 'html'

/**
 * 处理 Mammoth 解析出的图片
 * 保存到本地 public/uploads/images 目录，并返回可访问的 URL
 */
const imageTransform = mammoth.images.imgElement(async (element: any) => {
  try {
    const buffer = await element.read()
    const ext = element.contentType.split('/')[1] || 'png'
    const fileName = `${crypto.randomBytes(16).toString('hex')}.${ext}`
    
    // 确保目录存在
    const uploadDir = path.join(process.cwd(), 'public', 'uploads', 'images')
    if (!fs.existsSync(uploadDir)) {
      fs.mkdirSync(uploadDir, { recursive: true })
    }
    
    const filePath = path.join(uploadDir, fileName)
    fs.writeFileSync(filePath, buffer)
    
    // 返回图片 URL（由于是在后端渲染给前端，必须加上完整的后端 URL 域名或确保前端通过代理能访问）
    // 这里使用相对路径，前端通过代理(或者前端和后端在同域下)访问
    const baseUrl = process.env.API_BASE_URL || ''
    return {
      src: `${baseUrl}/uploads/images/${fileName}`
    }
  } catch (err) {
    logger.error('[Parser] 转换图片失败:', err)
    return { src: '' }
  }
})

/**
 * 从 Buffer 提取高保真 HTML (主要针对 docx)
 * 提取 HTML 时，将图片保存到本地并替换为 URL，以防止 base64 撑爆大模型 token
 */
export async function extractRichHtmlFromBuffer(
  buffer: Buffer,
  fileType: SupportedFileType,
): Promise<string> {
  if (fileType === 'docx') {
    try {
      const result = await mammoth.convertToHtml(
        { buffer },
        { 
          convertImage: imageTransform,
          // 保留更多样式，比如表格
          styleMap: [
            "p[style-name='Heading 1'] => h1:fresh",
            "p[style-name='Heading 2'] => h2:fresh",
            "p[style-name='Heading 3'] => h3:fresh",
            "table => table.docx-table:fresh",
            "tr => tr:fresh",
            "td => td:fresh",
          ]
        }
      )
      if (result.messages.length > 0) {
        logger.warn('[Parser] mammoth html warnings:', result.messages)
      }
      return result.value
    } catch (err) {
      logger.error('[Parser] docx 转换为 html 失败:', err)
      throw new Error('docx 转换为 html 失败')
    }
  }

  if (fileType === 'html') {
    return buffer.toString('utf8').trim()
  }

  return ''
}

/**
 * 提取 HTML 中的各个章节区块
 * 假设基线文档主要是通过 h1, h2, h3 等标签进行结构化
 */
/**
 * 将产品线基线 HTML 转为结构化 Markdown 风格纯文本，供 Step2 比对等 LLM 提示词使用。
 * - 去除 script/style 等噪声
 * - 标题转为 # / ## / ###
 * - 列表、段落换行统一，减少无意义标签干扰
 * 若清洗后过短而原文很长，回退为简单剥标签（避免转换异常导致丢内容）。
 */
export function normalizeBaselineForCompare(html: string): string {
  const raw = (html || '').trim()
  if (!raw) return ''

  const strippedNoise = raw
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, '')

  const decodeEntities = (text: string) =>
    text
      .replace(/&nbsp;/g, ' ')
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'")
      .replace(/&#(\d+);/g, (_, n) => {
        const code = Number(n)
        return Number.isFinite(code) ? String.fromCharCode(code) : _
      })
      .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCharCode(parseInt(h, 16)))

  const stripInnerTags = (text: string) => decodeEntities(text.replace(/<[^>]+>/g, '').trim())

  let md = strippedNoise
    .replace(/\r\n/g, '\n')
    .replace(/<\s*br\s*\/?>/gi, '\n')
    .replace(/<\s*img\b[^>]*\bsrc=["']([^"']+)["'][^>]*>/gi, (_m, src: string) => `\n[图片](${src})\n`)
    .replace(/<\s*h1[^>]*>([\s\S]*?)<\s*\/\s*h1\s*>/gi, (_m, text) => `\n# ${stripInnerTags(text)}\n`)
    .replace(/<\s*h2[^>]*>([\s\S]*?)<\s*\/\s*h2\s*>/gi, (_m, text) => `\n## ${stripInnerTags(text)}\n`)
    .replace(/<\s*h3[^>]*>([\s\S]*?)<\s*\/\s*h3\s*>/gi, (_m, text) => `\n### ${stripInnerTags(text)}\n`)
    .replace(/<\s*h4[^>]*>([\s\S]*?)<\s*\/\s*h4\s*>/gi, (_m, text) => `\n#### ${stripInnerTags(text)}\n`)
    .replace(/<\s*li[^>]*>([\s\S]*?)<\s*\/\s*li\s*>/gi, (_m, text) => `\n- ${stripInnerTags(text)}`)
    .replace(/<\s*\/\s*(p|div|section|article|tr)\s*>/gi, '\n')
    .replace(/<\s*\/\s*(td|th)\s*>/gi, ' | ')
    .replace(/<[^>]+>/g, '')

  md = decodeEntities(md)
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()

  if (md.length < 80 && strippedNoise.length > 400) {
    const fallback = decodeEntities(
      strippedNoise
        .replace(/<[^>]+>/g, ' ')
        .replace(/\s+/g, ' ')
        .trim(),
    )
    return fallback
  }

  return md
}

export function extractHtmlChunks(htmlContent: string): { title: string; content: string }[] {
  // 一个极其简单的基于正则的切块逻辑，按 h1/h2 标题切分
  // 实际生产中可以使用 cheerio 等更健壮的 HTML 解析器
  const chunks: { title: string; content: string }[] = []
  
  // 匹配类似 <h1>标题</h1> 或 <h2>标题</h2> 等
  const headerRegex = /<(h[1-3])[^>]*>(.*?)<\/\1>/gi
  let match
  let lastIndex = 0
  let currentTitle = '文档头部'

  while ((match = headerRegex.exec(htmlContent)) !== null) {
    // 截取上一个标题到当前标题之间的内容
    const chunkContent = htmlContent.substring(lastIndex, match.index).trim()
    if (chunkContent || chunks.length === 0) {
      chunks.push({ title: currentTitle, content: chunkContent })
    }
    
    // 提取纯文本标题（去除内部可能的标签）
    currentTitle = match[2].replace(/<[^>]+>/g, '').trim()
    lastIndex = match.index
  }

  // 截取最后一个标题到文档末尾的内容
  const lastChunkContent = htmlContent.substring(lastIndex).trim()
  if (lastChunkContent) {
    chunks.push({ title: currentTitle, content: lastChunkContent })
  }

  // 二级防线：如果某个 Chunk 长度过大 (例如超过 3000 字符)，强制按段落或换行拆分
  // 这样即使文档没有标准的 h1-h3 标签，也不会产生导致大模型超时的几万字超级大块
  const refinedChunks: { title: string; content: string }[] = []
  const MAX_CHUNK_LENGTH = 3000

  for (const chunk of chunks) {
    if (chunk.content.length <= MAX_CHUNK_LENGTH) {
      refinedChunks.push(chunk)
      continue
    }

    // 尝试按 <p> 标签或 <table 标签切分
    const subChunks = chunk.content.split(/(?=<p[^>]*>|<table[^>]*>)/i)
    let currentSubContent = ''
    let subIndex = 1

    for (const sub of subChunks) {
      if (currentSubContent.length + sub.length > MAX_CHUNK_LENGTH && currentSubContent.length > 0) {
        refinedChunks.push({
          title: `${chunk.title} (续${subIndex++})`,
          content: currentSubContent.trim()
        })
        currentSubContent = sub
      } else {
        currentSubContent += sub
      }
    }
    
    if (currentSubContent.trim()) {
      refinedChunks.push({
        title: subIndex > 1 ? `${chunk.title} (续${subIndex})` : chunk.title,
        content: currentSubContent.trim()
      })
    }
  }

  return refinedChunks
}

/**
 * 根据 coveredFeatures 过滤出相关的 chunks
 */
export function filterRelevantChunks(
  chunks: { title: string; content: string }[],
  coveredFeatures: string[],
  relatedEntities: string[] = []
): { relevantChunks: { id: number; title: string; content: string }[]; relevantIndices: number[] } {
  if ((!coveredFeatures || coveredFeatures.length === 0) && (!relatedEntities || relatedEntities.length === 0)) {
    // 如果没有明确提及，且没有相关实体，返回全文（降级处理）
    return { 
      relevantChunks: chunks.map((c, i) => ({ id: i, title: c.title, content: c.content })), 
      relevantIndices: chunks.map((_, i) => i) 
    }
  }

  const relevantIndices: number[] = []
  const relevantChunks: { id: number; title: string; content: string }[] = []

  // 构建一个打平并清洗过的关键词库
  const keywordsPool = new Set<string>()
  if (coveredFeatures) {
    coveredFeatures.forEach(feature => {
      // 按照 > 或括号进行拆分，增加匹配的命中率
      const parts = feature.split(/[>（）()、，,]/).map(s => s.trim()).filter(Boolean)
      parts.forEach(part => {
        // 忽略单字和常见的无意义词汇
        if (part.length >= 2 && !['新增', '修改', '删除', '优化', '调整'].includes(part)) {
          keywordsPool.add(part)
        }
      })
      // 为了防止特征词整体就是个有意义的长句，把整体也加进去
      if (feature.length >= 2) {
        keywordsPool.add(feature.trim())
      }
    })
  }

  // 将图谱关联实体也加入关键词库
  if (relatedEntities) {
    relatedEntities.forEach(entity => {
      const cleanEntity = entity.replace(/\s*\(.*?\)\s*/g, '').trim() // 移除 (Feature) 等标签
      if (cleanEntity.length >= 2) {
        keywordsPool.add(cleanEntity)
      }
    })
  }

  const keywordsArray = Array.from(keywordsPool)

  chunks.forEach((chunk, index) => {
    // 只要 title 或 content 中包含关键词库中的任意一个词，就视为相关
    const isRelevant = keywordsArray.some(kw => 
      chunk.title.includes(kw) || chunk.content.includes(kw)
    )

    // 为了保持上下文连贯性，如果当前 chunk 相关，我们可能也需要把它前后相邻的 chunk 带上
    // 这里为了简单，只取命中 chunk 及其内容
    if (isRelevant || index === 0 /* 总是带上文档头部作为上下文 */) {
      relevantIndices.push(index)
      relevantChunks.push({ id: index, title: chunk.title, content: chunk.content })
    }
  })

  // 如果什么都没匹配到，为了安全起见，回退到全量（避免误删）
  if (relevantIndices.length <= 1 && chunks.length > 1) {
    logger.warn(`[Parser] 警告：未能根据 coveredFeatures 匹配到任何相关切片，触发安全回退，返回全量文档。提取的关键字池为: [${keywordsArray.join(', ')}]`)
    return { 
      relevantChunks: chunks.map((c, i) => ({ id: i, title: c.title, content: c.content })), 
      relevantIndices: chunks.map((_, i) => i) 
    }
  }

  return {
    relevantChunks,
    relevantIndices
  }
}

/**
 * 将合并后的局部文本替换回原文档
 */
/**
 * 清理 HTML 中的空标签（如空的 <p></p>, <div></div> 等）
 * 用于删除操作后结构清洗
 */
function cleanEmptyHtmlTags(html: string): string {
  let previous = html
  let current = html
  // 匹配没有任何实际内容（只含空白字符或&nbsp;等）的块级或行内标签
  // 不清理自闭合标签如 <img>, <br>, <hr> 
  const emptyTagRegex = /<([^\s>]+)[^>]*>(?:\s|&nbsp;|<br\s*\/?>)*<\/\1>/gi

  do {
    previous = current
    current = current.replace(emptyTagRegex, '')
  } while (current !== previous)

  return current.trim()
}

export function reconstructHtml(
  originalChunks: { title: string; content: string }[],
  modifiedChunks: { id: number; content: string }[]
): string {
  // 基于 ID 精准替换
  const modifiedMap = new Map(modifiedChunks.map(c => [c.id, c.content]))
  
  const finalChunks = originalChunks.map((chunk, index) => {
    if (modifiedMap.has(index)) {
      return modifiedMap.get(index)!
    }
    return chunk.content // 未涉及修改部分原样保留
  })

  const mergedHtml = finalChunks.filter(Boolean).join('\n\n')
  return cleanEmptyHtmlTags(mergedHtml)
}

/**
 * 从文件路径提取文件类型
 */
export function getFileType(fileName: string): SupportedFileType {
  const ext = path.extname(fileName).toLowerCase().slice(1)
  if (ext === 'docx') return 'docx'
  if (ext === 'pdf') return 'pdf'
  if (ext === 'md') return 'md'
  if (ext === 'html' || ext === 'htm') return 'html'
  throw new ValidationError(`不支持的文件格式：.${ext}，仅支持 .docx、.pdf、.md 和 .html`)
}

/**
 * 从本地临时文件提取纯文本
 */
export async function extractTextFromFile(
  filePath: string,
  fileType: SupportedFileType,
): Promise<string> {
  const buffer = fs.readFileSync(filePath)
  return extractTextFromBuffer(buffer, fileType)
}

/**
 * 从 Buffer 提取纯文本
 */
export async function extractTextFromBuffer(
  buffer: Buffer,
  fileType: SupportedFileType,
): Promise<string> {
  try {
    if (fileType === 'docx') {
      const result = await mammoth.extractRawText({ buffer })
      if (result.messages.length > 0) {
        logger.warn('[Parser] mammoth warnings:', result.messages)
      }
      return result.value.trim()
    }

    if (fileType === 'pdf') {
      const result = await pdfParse(buffer)
      return result.text.trim()
    }

    if (fileType === 'md') {
      return buffer.toString('utf8').trim()
    }

    if (fileType === 'html') {
      return buffer
        .toString('utf8')
        .replace(/<script[\s\S]*?<\/script>/gi, ' ')
        .replace(/<style[\s\S]*?<\/style>/gi, ' ')
        .replace(/<[^>]+>/g, ' ')
        .replace(/&nbsp;/gi, ' ')
        .replace(/&amp;/gi, '&')
        .replace(/\s+/g, ' ')
        .trim()
    }

    throw new ValidationError('不支持的文件类型')
  } catch (err) {
    if (err instanceof ValidationError) throw err
    logger.error('[Parser] 文档解析失败:', err)
    throw new Error('文档内容提取失败，请检查文件是否损坏')
  }
}

/**
 * 将功能树转为文本摘要（供 Kimi Step 4 使用）
 * 格式: "path1 > path2 > featureName: description"
 */
export function buildFeatureTreeSummary(
  features: Array<{
    id: string
    parentId: string | null
    name: string
    description?: string | null
  }>,
): string {
  // 构建 id → 节点 Map
  const nodeMap = new Map(features.map((f) => [f.id, f]))

  function getPath(id: string): string {
    const node = nodeMap.get(id)
    if (!node) return ''
    if (!node.parentId) return node.name
    return `${getPath(node.parentId)} > ${node.name}`
  }

  return features
    .map((f) => {
      const fullPath = getPath(f.id)
      return f.description ? `${fullPath}: ${f.description}` : fullPath
    })
    .join('\n')
}
