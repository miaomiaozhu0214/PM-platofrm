import { useMemo, useState } from 'react';

type FieldRow = {
  name: string;
  code: string;
  required: string;
  defaultValue: string;
  description: string;
};

export type FieldListGroup = {
  title?: string | null;
  rows: FieldRow[];
};

type FeatureContentBlockLike = {
  id: string;
  title?: string | null;
  content: string;
  metadata?: unknown;
};

function asString(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') return value;
  return String(value);
}

function normalizeLine(input: string): string {
  return input
    .replace(/\r\n/g, '\n')
    .replace(/\u00A0/g, ' ')
    .trim();
}

function parseMarkdownTable(content: string): FieldRow[] | null {
  const text = normalizeLine(content);
  if (!text.includes('|')) return null;
  const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);
  if (lines.length < 2) return null;

  // Find the first table header line and separator.
  for (let i = 0; i < lines.length - 1; i++) {
    const header = lines[i];
    const sep = lines[i + 1];
    if (!header.includes('|')) continue;
    if (!/^\|?.*\|.*\|?.*$/.test(header)) continue;
    if (!/^\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)+\|?$/.test(sep)) continue;

    const headerCells = header
      .split('|')
      .map((c) => c.trim())
      .slice(1, -1);
    const idxName = headerCells.findIndex((c) => /字段名|字段名称/.test(c));
    const idxCode = headerCells.findIndex((c) => /字段编码|编码|格式|code/i.test(c));
    const idxRequired = headerCells.findIndex((c) => /是否必填|必填|required/i.test(c));
    const idxDefault = headerCells.findIndex((c) => /缺省值|默认值|default/i.test(c));
    const idxDesc = headerCells.findIndex((c) => /备注|说明|描述|description/i.test(c));
    const idxIndex = headerCells.findIndex((c) => /^序号$/.test(c));
    if (idxName < 0 && idxCode < 0 && idxRequired < 0 && idxDefault < 0 && idxDesc < 0) continue;

    const rows: FieldRow[] = [];
    for (let r = i + 2; r < lines.length; r++) {
      const line = lines[r];
      if (!line.includes('|')) break;
      const cells = line
        .split('|')
        .map((c) => c.trim())
        .slice(1, -1);
      if (cells.length === 0) continue;
      const indexCell = idxIndex >= 0 ? (cells[idxIndex] ?? '') : (cells[0] ?? '');
      const name = idxName >= 0 ? (cells[idxName] ?? '') : '';
      const code = idxCode >= 0 ? (cells[idxCode] ?? '') : '';
      const required = idxRequired >= 0 ? (cells[idxRequired] ?? '') : '';
      const defaultValue = idxDefault >= 0 ? (cells[idxDefault] ?? '') : '';
      const description = idxDesc >= 0 ? (cells[idxDesc] ?? '') : '';
      if (indexCell && !/^\d+$/.test(indexCell) && !name && !code) continue;
      if (!name && !code && !required && !defaultValue && !description) continue;
      rows.push({ name: name || indexCell, code, required, defaultValue, description });
    }
    return rows.length ? rows : null;
  }
  return null;
}

function reconstructVerticalPipeFieldTable(text: string): string | null {
  const lines = text
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length > 0);
  if (lines.length < 3 || !lines.some((l) => l.includes('|'))) return null;
  if (lines.some((l) => /^\|\s*:?-{2,}/.test(l))) return null;

  const headerWords = ['序号', '字段名', '格式', '缺省值', '必填', '备注'];
  const isHeaderFragment = (line: string) => {
    const t = line.replace(/^\|/, '').trim();
    return headerWords.includes(t);
  };
  const splitPipeCells = (line: string) => line.trim().slice(1).split('|').map((c) => c.trim());

  const rows: string[][] = [];
  let i = 0;
  while (i < lines.length && (isHeaderFragment(lines[i]) || lines[i] === '|' || /^\|\s*[^|]*$/.test(lines[i]))) {
    i += 1;
  }
  while (i < lines.length) {
    const line = lines[i];
    if (line === '|') {
      i += 1;
      continue;
    }
    if (/^\d+$/.test(line)) {
      const row: string[] = [line];
      i += 1;
      while (i < lines.length && lines[i].startsWith('|')) {
        row.push(...splitPipeCells(lines[i]));
        i += 1;
      }
      while (row.length < 6) row.push('');
      rows.push(row.slice(0, 6));
      continue;
    }
    if (!line.includes('|')) {
      rows.push([line, '', '', '', '', '']);
      i += 1;
      if (i < lines.length && lines[i] === '|') i += 1;
      continue;
    }
    i += 1;
  }
  if (rows.length === 0) return null;
  const header = `| ${headerWords.join(' | ')} |`;
  const sep = `| ${headerWords.map(() => '---').join(' | ')} |`;
  return [header, sep, ...rows.map((r) => `| ${r.join(' | ')} |`)].join('\n');
}

function parseLooseLinesToRows(content: string): FieldRow[] {
  const reconstructed = reconstructVerticalPipeFieldTable(normalizeLine(content));
  if (reconstructed) {
    const tableRows = parseMarkdownTable(reconstructed);
    if (tableRows?.length) return tableRows;
  }

  const text = normalizeLine(content);
  if (!text) return [];

  const lines = text
    .split('\n')
    .map((l) => l.trim())
    .map((l) => l.replace(/^[-*]\s+/, ''))
    .filter(Boolean);

  const rows: FieldRow[] = [];
  for (const line of lines) {
    // Fast-path: "字段名称 | 字段编码 | 是否必填 | 默认值 | 说明" (no index)
    if (line.includes('|')) {
      const parts = line.split('|').map((p) => p.trim()).filter(Boolean);
      if (parts.length >= 5) {
        rows.push({
          name: parts[0] || '',
          code: parts[1] || '',
          required: parts[2] || '',
          defaultValue: parts[3] || '',
          description: parts.slice(4).join(' | ') || '',
        });
        continue;
      }
    }

    // Heuristic: "字段名称：xxx 字段编码：yyy 是否必填：是 默认值：zzz 说明：..."
    const nameMatch = line.match(/字段名(?:称)?[:：]\s*([^，,;；]+)\s*/);
    const codeMatch = line.match(/字段编码[:：]\s*([^，,;；]+)\s*/i);
    const requiredMatch = line.match(/是否必填[:：]\s*([^，,;；]+)\s*/);
    const defaultMatch = line.match(/默认值[:：]\s*([^，,;；]+)\s*/);
    const descMatch = line.match(/说明[:：]\s*(.+)\s*/);
    if (nameMatch || codeMatch || requiredMatch || defaultMatch || descMatch) {
      rows.push({
        name: asString(nameMatch?.[1] ?? '').trim(),
        code: asString(codeMatch?.[1] ?? '').trim(),
        required: asString(requiredMatch?.[1] ?? '').trim(),
        defaultValue: asString(defaultMatch?.[1] ?? '').trim(),
        description: asString(descMatch?.[1] ?? '').trim(),
      });
      continue;
    }

    // 跳过竖排表格残留的「| xxx」行，避免把管道符写入字段名
    if (/^\|/.test(line) || line === '|' || /^字段名|格式|缺省值|必填|备注$/.test(line)) {
      continue;
    }

    // Fallback: treat as "字段名称"，其余列空
    rows.push({ name: line, code: '', required: '', defaultValue: '', description: '' });
  }

  return rows;
}

function extractGroupsFromMetadata(block: FeatureContentBlockLike): FieldListGroup[] | null {
  const meta = block.metadata as any;
  if (!meta || typeof meta !== 'object') return null;

  // Supported shapes:
  // 1) { groups: [{ title, fields: [{ name, code, required, defaultValue, description }] }] }
  // 2) { fields: [{ name, code, required, defaultValue, description }], category?: string }
  // 3) { categories: { [title]: [{...}] } }
  const groups: FieldListGroup[] = [];

  const groupList = Array.isArray(meta.fieldGroups) ? meta.fieldGroups : meta.groups
  if (Array.isArray(groupList)) {
    for (const g of groupList) {
      const title = asString(g?.title ?? '');
      const fields = Array.isArray(g?.fields) ? g.fields : [];
      const rows = fields
        .map((f: any) => ({
          name: asString(f?.name ?? '').trim(),
          code: asString(f?.code ?? f?.fieldCode ?? '').trim(),
          required: asString(f?.required ?? f?.isRequired ?? '').trim(),
          defaultValue: asString(f?.defaultValue ?? f?.default ?? '').trim(),
          description: asString(f?.description ?? f?.desc ?? f?.rule ?? f?.rules ?? '').trim(),
        }))
        .filter((r: FieldRow) => r.name || r.code || r.required || r.defaultValue || r.description);
      if (rows.length) groups.push({ title: title || undefined, rows });
    }
  }

  if (Array.isArray(meta.fields)) {
    const title = asString(meta.category ?? meta.title ?? block.title ?? '').trim();
    const rows = meta.fields
      .map((f: any) => ({
        name: asString(f?.name ?? '').trim(),
        code: asString(f?.code ?? f?.fieldCode ?? '').trim(),
        required: asString(f?.required ?? f?.isRequired ?? '').trim(),
        defaultValue: asString(f?.defaultValue ?? f?.default ?? '').trim(),
        description: asString(f?.description ?? f?.desc ?? f?.rule ?? f?.rules ?? '').trim(),
      }))
      .filter((r: FieldRow) => r.name || r.code || r.required || r.defaultValue || r.description);
    if (rows.length) groups.push({ title: title || undefined, rows });
  }

  if (meta.categories && typeof meta.categories === 'object') {
    for (const [key, val] of Object.entries(meta.categories)) {
      if (!Array.isArray(val)) continue;
      const rows = (val as any[])
        .map((f) => ({
          name: asString(f?.name ?? '').trim(),
          code: asString(f?.code ?? f?.fieldCode ?? '').trim(),
          required: asString(f?.required ?? f?.isRequired ?? '').trim(),
          defaultValue: asString(f?.defaultValue ?? f?.default ?? '').trim(),
          description: asString(f?.description ?? f?.desc ?? f?.rule ?? f?.rules ?? '').trim(),
        }))
        .filter((r: FieldRow) => r.name || r.code || r.required || r.defaultValue || r.description);
      if (rows.length) groups.push({ title: key || undefined, rows });
    }
  }

  return groups.length ? groups : null;
}

function buildGroups(blocks: FeatureContentBlockLike[]): FieldListGroup[] {
  const result: FieldListGroup[] = [];
  for (const block of blocks) {
    const metaGroups = extractGroupsFromMetadata(block);
    if (metaGroups?.length) {
      for (const g of metaGroups) {
        result.push({ title: g.title ?? block.title ?? undefined, rows: g.rows });
      }
      continue;
    }

    const normalizedContent = reconstructVerticalPipeFieldTable(block.content) ?? block.content;
    const tableRows = parseMarkdownTable(normalizedContent);
    const rows = tableRows ?? parseLooseLinesToRows(block.content);
    if (rows.length) {
      result.push({ title: block.title, rows });
    }
  }

  // Merge groups with the same title (preserve order).
  const merged: FieldListGroup[] = [];
  const idx = new Map<string, number>();
  for (const g of result) {
    const key = (g.title ?? '').trim();
    if (!key) {
      merged.push(g);
      continue;
    }
    const existing = idx.get(key);
    if (existing === undefined) {
      idx.set(key, merged.length);
      merged.push({ title: g.title, rows: [...g.rows] });
    } else {
      merged[existing].rows.push(...g.rows);
    }
  }
  return merged;
}

export default function FieldListTable(props: {
  blocks: FeatureContentBlockLike[];
  emptyText?: string;
}) {
  const groups = useMemo(() => buildGroups(props.blocks), [props.blocks]);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});

  if (!props.blocks.length || groups.length === 0) {
    return <div style={{ color: '#64748b' }}>{props.emptyText ?? '暂无字段清单内容'}</div>;
  }

  const renderTable = (rows: FieldRow[]) => (
    <div style={{ overflowX: 'auto' }}>
      <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
        <thead>
          <tr style={{ background: '#f8fafc' }}>
            <th style={{ textAlign: 'left', padding: '10px 12px', borderBottom: '1px solid #e2e8f0', width: 64 }}>序号</th>
            <th style={{ textAlign: 'left', padding: '10px 12px', borderBottom: '1px solid #e2e8f0' }}>字段名称</th>
            <th style={{ textAlign: 'left', padding: '10px 12px', borderBottom: '1px solid #e2e8f0', width: 180 }}>字段编码</th>
            <th style={{ textAlign: 'left', padding: '10px 12px', borderBottom: '1px solid #e2e8f0', width: 96 }}>是否必填</th>
            <th style={{ textAlign: 'left', padding: '10px 12px', borderBottom: '1px solid #e2e8f0', width: 140 }}>默认值</th>
            <th style={{ textAlign: 'left', padding: '10px 12px', borderBottom: '1px solid #e2e8f0' }}>说明</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => (
            <tr key={`${row.name}-${i}`} style={{ borderBottom: '1px solid #f1f5f9' }}>
              <td style={{ padding: '10px 12px', color: '#64748b' }}>{i + 1}</td>
              <td style={{ padding: '10px 12px', whiteSpace: 'pre-wrap' }}>{row.name || '--'}</td>
              <td style={{ padding: '10px 12px', whiteSpace: 'pre-wrap', color: row.code ? '#0f172b' : '#94a3b8' }}>
                {row.code || '--'}
              </td>
              <td style={{ padding: '10px 12px', whiteSpace: 'pre-wrap', color: row.required ? '#0f172b' : '#94a3b8' }}>
                {row.required || '--'}
              </td>
              <td style={{ padding: '10px 12px', whiteSpace: 'pre-wrap', color: row.defaultValue ? '#0f172b' : '#94a3b8' }}>
                {row.defaultValue || '--'}
              </td>
              <td style={{ padding: '10px 12px', whiteSpace: 'pre-wrap', color: row.description ? '#0f172b' : '#94a3b8' }}>
                {row.description || '--'}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );

  if (groups.length === 1 && !(groups[0].title ?? '').trim()) {
    return renderTable(groups[0].rows);
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      {groups.map((g, idx) => {
        const title = (g.title ?? '').trim() || `分类 ${idx + 1}`;
        const key = title;
        const isExpanded = expanded[key] ?? true;
        return (
          <div key={`${key}-${idx}`} style={{ border: '1px solid #e2e8f0', borderRadius: 12, overflow: 'hidden' }}>
            <button
              type="button"
              onClick={() => setExpanded((prev) => ({ ...prev, [key]: !isExpanded }))}
              style={{
                width: '100%',
                textAlign: 'left',
                background: '#ffffff',
                border: 'none',
                padding: '10px 12px',
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 12,
              }}
            >
              <div style={{ fontWeight: 600, color: '#0f172b' }}>{title}</div>
              <div style={{ fontSize: 12, color: '#64748b' }}>
                {g.rows.length} 行 {isExpanded ? '收起' : '展开'}
              </div>
            </button>
            {isExpanded ? <div style={{ padding: 8 }}>{renderTable(g.rows)}</div> : null}
          </div>
        );
      })}
    </div>
  );
}

