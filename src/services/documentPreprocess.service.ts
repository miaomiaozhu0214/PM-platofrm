import fs from 'fs'
import path from 'path'
import mammoth from 'mammoth'
import pdfParse from 'pdf-parse'
import { logger } from '../utils/logger'

export type PreprocessAsset = {
  type: 'image'
  fileName: string
  filePath: string
  url: string
  order: number
}

export type PreprocessResult = {
  markdown: string
  assets: PreprocessAsset[]
  warnings: string[]
}

type SupportedPreprocessFileType = 'docx' | 'pdf' | 'md' | 'html'

const ASSET_ROOT = path.join(process.cwd(), 'public', 'uploads', 'document-assets')

function ensureDir(dir: string) {
  fs.mkdirSync(dir, { recursive: true })
}

function normalizeFileType(fileType: string): SupportedPreprocessFileType {
  if (fileType === 'htm') return 'html'
  if (fileType === 'docx' || fileType === 'pdf' || fileType === 'md' || fileType === 'html') return fileType
  throw new Error(`暂不支持的文档类型：${fileType}`)
}

function safeExtension(input?: string | null): string {
  const raw = (input || '').toLowerCase().replace(/^\./, '')
  const normalized = raw === 'jpeg' ? 'jpg' : raw
  if (/^[a-z0-9]{1,8}$/.test(normalized)) return normalized
  return 'png'
}

function decodeHtmlEntities(text: string): string {
  return text
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
}

function stripTags(text: string): string {
  return decodeHtmlEntities(text.replace(/<[^>]+>/g, '')).trim()
}

function convertHtmlTablesToMarkdown(html: string): string {
  return html.replace(/<table\b[^>]*>([\s\S]*?)<\/table>/gi, (_match, tableBody: string) => {
    const rows: string[][] = []
    const trRegex = /<tr\b[^>]*>([\s\S]*?)<\/tr>/gi
    let trMatch: RegExpExecArray | null
    while ((trMatch = trRegex.exec(tableBody)) !== null) {
      const cells: string[] = []
      const cellRegex = /<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/gi
      let cellMatch: RegExpExecArray | null
      while ((cellMatch = cellRegex.exec(trMatch[1])) !== null) {
        cells.push(stripTags(cellMatch[1]).replace(/\s+/g, ' ').trim())
      }
      if (cells.length > 0) rows.push(cells)
    }
    if (rows.length === 0) return ''

    const colCount = Math.max(...rows.map((r) => r.length))
    const normalized = rows.map((r) => {
      const padded = [...r]
      while (padded.length < colCount) padded.push('')
      return padded
    })
    const lines = normalized.map((r) => `| ${r.join(' | ')} |`)
    const firstRow = normalized[0].join(' ')
    const looksLikeHeader = /字段名|序号|格式|缺省|必填|备注/.test(firstRow)
    if (looksLikeHeader && lines.length > 1) {
      const sep = `| ${normalized[0].map(() => '---').join(' | ')} |`
      return `\n${[lines[0], sep, ...lines.slice(1)].join('\n')}\n`
    }
    return `\n${lines.join('\n')}\n`
  })
}

function htmlToMarkdown(html: string): string {
  let md = convertHtmlTablesToMarkdown(html)
    .replace(/\r\n/g, '\n')
    .replace(/<\s*br\s*\/?>/gi, '\n')
    .replace(/<\s*img\b[^>]*\bsrc=["']([^"']+)["'][^>]*>/gi, (_m, src) => `\n![](${src})\n`)
    .replace(/<\s*h1[^>]*>([\s\S]*?)<\s*\/\s*h1\s*>/gi, (_m, text) => `\n# ${stripTags(text)}\n`)
    .replace(/<\s*h2[^>]*>([\s\S]*?)<\s*\/\s*h2\s*>/gi, (_m, text) => `\n## ${stripTags(text)}\n`)
    .replace(/<\s*h3[^>]*>([\s\S]*?)<\s*\/\s*h3\s*>/gi, (_m, text) => `\n### ${stripTags(text)}\n`)
    .replace(/<\s*h4[^>]*>([\s\S]*?)<\s*\/\s*h4\s*>/gi, (_m, text) => `\n#### ${stripTags(text)}\n`)
    .replace(/<\s*li[^>]*>([\s\S]*?)<\s*\/\s*li\s*>/gi, (_m, text) => `\n- ${stripTags(text)}`)
    .replace(/<\s*\/\s*(p|div|section|article|tr)\s*>/gi, '\n')
    .replace(/<[^>]+>/g, '')

  md = decodeHtmlEntities(md)
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()

  return md
}

function buildAssetWriter(documentId: string) {
  const imageDir = path.join(ASSET_ROOT, documentId, 'images')
  ensureDir(imageDir)

  const assets: PreprocessAsset[] = []
  let order = 0

  const writeImage = (buffer: Buffer, ext: string) => {
    order += 1
    const fileName = `image-${String(order).padStart(3, '0')}.${safeExtension(ext)}`
    const filePath = path.join(imageDir, fileName)
    fs.writeFileSync(filePath, buffer)
    const url = `/uploads/document-assets/${documentId}/images/${fileName}`
    assets.push({ type: 'image', fileName, filePath, url, order })
    return url
  }

  return { assets, writeImage }
}

function resolveLocalImagePath(src: string, sourceFilePath: string): string | null {
  if (!src || /^https?:\/\//i.test(src)) return null
  const withoutQuery = src.split('?')[0].split('#')[0]
  if (withoutQuery.startsWith('/uploads/')) {
    return path.join(process.cwd(), 'public', withoutQuery.replace(/^\/+/, ''))
  }
  if (path.isAbsolute(withoutQuery)) return withoutQuery
  return path.resolve(path.dirname(sourceFilePath), withoutQuery)
}

async function replaceAsync(input: string, regex: RegExp, replacer: (...args: any[]) => Promise<string>) {
  const matches = Array.from(input.matchAll(regex))
  const replacements = await Promise.all(matches.map((match) => replacer(...match)))
  let output = input
  matches.forEach((match, index) => {
    output = output.replace(match[0], replacements[index])
  })
  return output
}

async function rewriteMarkdownImages(markdown: string, sourceFilePath: string, writeImage: (buffer: Buffer, ext: string) => string, warnings: string[]) {
  return replaceAsync(markdown, /!\[([^\]]*)\]\(([^)]+)\)/g, async (match, alt: string, src: string) => {
    const cleanSrc = src.trim().replace(/^["']|["']$/g, '')
    if (/^data:image\//i.test(cleanSrc)) {
      const parsed = cleanSrc.match(/^data:image\/([^;]+);base64,(.+)$/i)
      if (!parsed) return match
      const url = writeImage(Buffer.from(parsed[2], 'base64'), parsed[1])
      return `![${alt}](${url})`
    }

    const localPath = resolveLocalImagePath(cleanSrc, sourceFilePath)
    if (!localPath) return match
    if (!fs.existsSync(localPath)) {
      warnings.push(`Markdown 图片未找到，已保留原路径：${cleanSrc}`)
      return match
    }
    const url = writeImage(fs.readFileSync(localPath), path.extname(localPath).slice(1))
    return `![${alt}](${url})`
  })
}

async function rewriteHtmlImages(html: string, sourceFilePath: string, writeImage: (buffer: Buffer, ext: string) => string, warnings: string[]) {
  return replaceAsync(html, /<img\b[^>]*\bsrc=["']([^"']+)["'][^>]*>/gi, async (match: string, src: string) => {
    const cleanSrc = src.trim()
    let url: string | null = null

    if (/^data:image\//i.test(cleanSrc)) {
      const parsed = cleanSrc.match(/^data:image\/([^;]+);base64,(.+)$/i)
      if (parsed) url = writeImage(Buffer.from(parsed[2], 'base64'), parsed[1])
    } else {
      const localPath = resolveLocalImagePath(cleanSrc, sourceFilePath)
      if (localPath && fs.existsSync(localPath)) {
        url = writeImage(fs.readFileSync(localPath), path.extname(localPath).slice(1))
      } else if (localPath) {
        warnings.push(`HTML 图片未找到，已保留原路径：${cleanSrc}`)
      }
    }

    if (!url) return match
    return match.replace(src, url)
  })
}

export async function preprocessDocument(documentId: string, sourceFilePath: string, fileType: string): Promise<PreprocessResult> {
  if (!fs.existsSync(sourceFilePath)) {
    throw new Error(`原始文件不存在：${sourceFilePath}`)
  }

  const normalizedType = normalizeFileType(fileType)
  const warnings: string[] = []
  const { assets, writeImage } = buildAssetWriter(documentId)
  let markdown = ''

  if (normalizedType === 'docx') {
    const result = await mammoth.convertToHtml(
      { path: sourceFilePath },
      {
        convertImage: mammoth.images.imgElement(async (element: any) => {
          const buffer = await element.read()
          const ext = safeExtension(String(element.contentType || '').split('/')[1])
          return { src: writeImage(buffer, ext) }
        }),
        styleMap: [
          "p[style-name='Heading 1'] => h1:fresh",
          "p[style-name='Heading 2'] => h2:fresh",
          "p[style-name='Heading 3'] => h3:fresh",
          "p[style-name='Heading 4'] => h4:fresh",
          "p[style-name='标题 1'] => h1:fresh",
          "p[style-name='标题 2'] => h2:fresh",
          "p[style-name='标题 3'] => h3:fresh",
          "p[style-name='标题 4'] => h4:fresh",
        ],
      },
    )
    result.messages.forEach((message) => warnings.push(String(message.message || message)))
    markdown = htmlToMarkdown(result.value)
  } else if (normalizedType === 'pdf') {
    const parsed = await pdfParse(fs.readFileSync(sourceFilePath))
    markdown = [`# ${path.basename(sourceFilePath)}`, '', parsed.text.trim()].join('\n')
    warnings.push('PDF 当前仅支持文本提取，图片抽取暂未完整支持')
  } else if (normalizedType === 'md') {
    markdown = await rewriteMarkdownImages(
      fs.readFileSync(sourceFilePath, 'utf8'),
      sourceFilePath,
      writeImage,
      warnings,
    )
  } else {
    const html = await rewriteHtmlImages(
      fs.readFileSync(sourceFilePath, 'utf8'),
      sourceFilePath,
      writeImage,
      warnings,
    )
    markdown = htmlToMarkdown(html)
  }

  if (!markdown.trim()) {
    throw new Error('文档预处理后 Markdown 内容为空')
  }

  const markdownDir = path.join(ASSET_ROOT, documentId)
  ensureDir(markdownDir)
  fs.writeFileSync(path.join(markdownDir, 'document.md'), markdown, 'utf8')
  logger.info(`[Preprocess] documentId=${documentId} markdownLength=${markdown.length} imageCount=${assets.length}`)

  return { markdown, assets, warnings }
}
