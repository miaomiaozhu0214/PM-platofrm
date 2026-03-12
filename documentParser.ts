// src/utils/documentParser.ts
/**
 * 本地文档文本提取工具
 * 支持 .docx（mammoth）和 .pdf（pdf-parse）
 * 提取出的原始文本将传入 Kimi Step 1 进行进一步解析
 */

import mammoth from 'mammoth'
import pdfParse from 'pdf-parse'
import fs from 'fs'
import path from 'path'
import { ValidationError } from './errors'
import { logger } from './logger'

export type SupportedFileType = 'docx' | 'pdf'

/**
 * 从文件路径提取文件类型
 */
export function getFileType(fileName: string): SupportedFileType {
  const ext = path.extname(fileName).toLowerCase().slice(1)
  if (ext === 'docx') return 'docx'
  if (ext === 'pdf') return 'pdf'
  throw new ValidationError(`不支持的文件格式：.${ext}，仅支持 .docx 和 .pdf`)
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
