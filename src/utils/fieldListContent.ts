/**
 * 需求说明书「页面字段」表格：DOCX 预处理常把表格拆成逐行「| 单元格」格式，需还原为标准 Markdown 表格。
 */

export type FieldListRow = {
  index: string
  name: string
  format: string
  defaultValue: string
  required: string
  remark: string
  isSection?: boolean
}

const YUNZU_FIELD_HEADERS = ['序号', '字段名', '格式', '缺省值', '必填', '备注'] as const

function isHeaderFragment(line: string): boolean {
  const t = line.replace(/^\|/, '').trim()
  return YUNZU_FIELD_HEADERS.includes(t as (typeof YUNZU_FIELD_HEADERS)[number]) || t === '序号'
}

function splitPipeCells(line: string): string[] {
  const body = line.trim().startsWith('|') ? line.trim().slice(1) : line.trim()
  return body.split('|').map((c) => c.trim())
}

/** 将 DOCX 预处理产生的「竖排单元格」格式还原为 Markdown 表格 */
export function reconstructVerticalPipeFieldTable(text: string): string | null {
  const lines = text
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length > 0)

  if (lines.length < 3) return null
  if (!lines.some((l) => l.includes('|'))) return null

  // 已是标准 Markdown 表格则不再处理
  const tableLine = lines.find((l) => /^\|[^|]+\|/.test(l))
  if (tableLine && lines.some((l) => /^\|\s*:?-{2,}/.test(l))) return null

  const rows: string[][] = []
  let i = 0

  while (i < lines.length && (isHeaderFragment(lines[i]) || lines[i] === '|' || /^\|\s*[^|]*$/.test(lines[i]))) {
    i += 1
  }

  while (i < lines.length) {
    const line = lines[i]

    if (line === '|') {
      i += 1
      continue
    }

    if (/^\d+$/.test(line)) {
      const row: string[] = [line]
      i += 1
      while (i < lines.length && lines[i].startsWith('|')) {
        row.push(...splitPipeCells(lines[i]))
        i += 1
      }
      while (row.length < 6) row.push('')
      rows.push(row.slice(0, 6))
      continue
    }

    if (!line.includes('|')) {
      const section: string[] = [line, '', '', '', '', '']
      rows.push(section)
      i += 1
      if (i < lines.length && lines[i] === '|') i += 1
      continue
    }

    i += 1
  }

  if (rows.length === 0) return null

  const header = `| ${YUNZU_FIELD_HEADERS.join(' | ')} |`
  const sep = `| ${YUNZU_FIELD_HEADERS.map(() => '---').join(' | ')} |`
  const body = rows.map((r) => `| ${r.join(' | ')} |`)
  return [header, sep, ...body].join('\n')
}

/** 规范化页面字段内容（竖排表格 → 标准 Markdown 表格） */
export function normalizeFieldListMarkdown(text: string): string {
  const trimmed = text.trim()
  if (!trimmed) return trimmed
  const reconstructed = reconstructVerticalPipeFieldTable(trimmed)
  return reconstructed ?? trimmed
}

export function parseYunzuFieldTableMarkdown(content: string): FieldListRow[] {
  const normalized = normalizeFieldListMarkdown(content)
  const lines = normalized
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)

  const rows: FieldListRow[] = []
  for (const line of lines) {
    if (!line.startsWith('|') || /^\|\s*:?-{2,}/.test(line)) continue
    const cells = line
      .split('|')
      .map((c) => c.trim())
      .filter((_, idx, arr) => idx > 0 && idx < arr.length - 1)
    if (cells.length < 2) continue

    const index = cells[0] ?? ''
    const name = cells[1] ?? ''
    const format = cells[2] ?? ''
    const defaultValue = cells[3] ?? ''
    const required = cells[4] ?? ''
    const remark = cells[5] ?? ''

    if (/^序号$/.test(index) && /字段名/.test(name)) continue

    if (index && !/^\d+$/.test(index) && !name) {
      rows.push({
        index,
        name: '',
        format: '',
        defaultValue: '',
        required: '',
        remark: '',
        isSection: true,
      })
      continue
    }

    if (!index && !name && !format && !defaultValue && !required && !remark) continue
    rows.push({ index, name, format, defaultValue, required, remark })
  }
  return rows
}

export type EmbeddedFieldSection = {
  title: string
  markdown: string
}

export type EmbeddedFieldExtractResult = {
  ruleText: string
  fieldSections: EmbeddedFieldSection[]
}

function isMarkdownTableLine(line: string): boolean {
  return /^\|/.test(line.trim())
}

function isTableSeparatorLine(line: string): boolean {
  return /^\|\s*:?-{2,}/.test(line.trim())
}

function isFieldTableHeaderLine(line: string): boolean {
  if (!isMarkdownTableLine(line)) return false
  return /字段名/.test(line)
}

/** 从业务逻辑等正文中抽取嵌入的 Markdown 字段表（无独立「页面字段」章节时） */
export function extractEmbeddedFieldTables(content: string): EmbeddedFieldExtractResult {
  const lines = content.replace(/\r\n/g, '\n').split('\n')
  const ruleLines: string[] = []
  const fieldSections: EmbeddedFieldSection[] = []
  let i = 0

  const pickContextTitle = (): string => {
    for (let j = ruleLines.length - 1; j >= 0; j -= 1) {
      const prev = ruleLines[j].trim()
      if (!prev) continue
      if (isMarkdownTableLine(prev) || /^!\[/.test(prev)) continue
      return prev
        .replace(/^[·•\s]+/, '')
        .replace(/[:：]\s*$/, '')
        .trim()
    }
    return '字段清单'
  }

  const popContextLabelIfMatches = (title: string) => {
    while (ruleLines.length > 0) {
      const last = ruleLines[ruleLines.length - 1].trim()
      if (!last) {
        ruleLines.pop()
        continue
      }
      const norm = (s: string) => s.replace(/^[·•\s]+/, '').replace(/[:：]\s*$/, '').trim()
      if (norm(last) === norm(title) || last === title) {
        ruleLines.pop()
      }
      break
    }
  }

  while (i < lines.length) {
    const line = lines[i]

    if (isFieldTableHeaderLine(line)) {
      const title = pickContextTitle()
      const tableLines: string[] = [line.trim()]
      i += 1
      while (i < lines.length) {
        const cur = lines[i]
        const trimmed = cur.trim()
        if (!trimmed) {
          if (i + 1 < lines.length && isMarkdownTableLine(lines[i + 1])) {
            i += 1
            continue
          }
          break
        }
        if (isMarkdownTableLine(cur) || isTableSeparatorLine(cur)) {
          tableLines.push(trimmed)
          i += 1
          continue
        }
        break
      }

      const markdown = tableLines.join('\n')
      if (/字段名/.test(markdown)) {
        fieldSections.push({ title, markdown })
        popContextLabelIfMatches(title)
      } else {
        ruleLines.push(...tableLines)
      }
      continue
    }

    ruleLines.push(line)
    i += 1
  }

  return {
    ruleText: ruleLines.join('\n').trim(),
    fieldSections,
  }
}

export function fieldListRowsToStorageMetadata(rows: FieldListRow[]): {
  groups: Array<{ title: string | null; fields: Array<Record<string, string>> }>
} {
  const groups: Array<{ title: string | null; fields: Array<Record<string, string>> }> = []
  let current: { title: string | null; fields: Array<Record<string, string>> } = { title: null, fields: [] }

  const flush = () => {
    if (current.fields.length > 0 || current.title) groups.push(current)
    current = { title: null, fields: [] }
  }

  for (const row of rows) {
    if (row.isSection || (!/^\d+$/.test(row.index) && row.index && !row.name)) {
      flush()
      current = { title: row.index, fields: [] }
      continue
    }
    if (!row.name && !row.format) continue
    current.fields.push({
      name: row.name,
      code: row.format,
      required: row.required,
      defaultValue: row.defaultValue,
      description: row.remark,
    })
  }
  flush()
  return { groups: groups.filter((g) => g.fields.length > 0) }
}
