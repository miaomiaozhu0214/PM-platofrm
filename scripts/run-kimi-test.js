require('dotenv').config()
const fs = require('fs')
const path = require('path')
const { extractTextFromFile, getFileType } = require('../dist/utils/documentParser')
const {
  parseDocumentContent,
  compareDocuments,
  mergeDocuments,
  extractFeatureChanges,
} = require('../dist/services/kimi.service')

const files = {
  baseline: 'c:/Users/陈凯铎/Desktop/project/A new new try/需求文档-链数一期V1.8.docx',
  iter1: 'c:/Users/陈凯铎/Desktop/project/A new new try/需求文档 - 北京银行直连链数V1.7.docx',
  iter2: 'c:/Users/陈凯铎/Desktop/project/A new new try/需求文档 - 应收账款转让通知回执V1.9（拆1）.docx',
}

const now = () => Date.now()

async function timed(name, fn) {
  const t = now()
  const data = await fn()
  return { name, durationMs: now() - t, data }
}

async function runCase(caseName, baselineContent, targetPath) {
  const raw = await timed('extractText', () => extractTextFromFile(targetPath, getFileType(targetPath)))
  const step1 = await timed('step1_parse', () => parseDocumentContent(raw.data, 'partial'))
  const step2 = await timed('step2_compare', () =>
    compareDocuments(baselineContent, step1.data.content, step1.data),
  )
  let step3 = null
  let step4 = null
  if (!step2.data.hasConflict) {
    step3 = await timed('step3_merge', () =>
      mergeDocuments(baselineContent, step2.data.differences, step1.data.docType),
    )
    step4 = await timed('step4_extract', () =>
      extractFeatureChanges(step3.data.mergedContent, '', step1.data.coveredFeatures || []),
    )
  }
  return {
    caseName,
    targetPath,
    metrics: {
      extractTextMs: raw.durationMs,
      step1Ms: step1.durationMs,
      step2Ms: step2.durationMs,
      step3Ms: step3 ? step3.durationMs : null,
      step4Ms: step4 ? step4.durationMs : null,
      totalMs:
        raw.durationMs +
        step1.durationMs +
        step2.durationMs +
        (step3 ? step3.durationMs : 0) +
        (step4 ? step4.durationMs : 0),
    },
    result: {
      step1: step1.data,
      step2: step2.data,
      step3: step3 ? step3.data : null,
      step4: step4 ? step4.data : null,
    },
  }
}

async function main() {
  if (!process.env.KIMI_API_KEY) {
    throw new Error('KIMI_API_KEY 未配置')
  }
  const baselineRaw = await timed('baseline_extractText', () =>
    extractTextFromFile(files.baseline, getFileType(files.baseline)),
  )
  const baselineStep1 = await timed('baseline_step1_parse', () =>
    parseDocumentContent(baselineRaw.data, 'full'),
  )
  const baselineContent = baselineStep1.data.content
  const case1 = await runCase('baseline_vs_beijing_bank', baselineContent, files.iter1)
  const case2 = await runCase('baseline_vs_receipt_notice', baselineContent, files.iter2)
  const output = {
    testedAt: new Date().toISOString(),
    model: process.env.KIMI_MODEL || 'kimi-k2-5',
    baseURL: process.env.KIMI_BASE_URL || 'https://api.moonshot.cn/v1',
    baseline: {
      path: files.baseline,
      metrics: {
        extractTextMs: baselineRaw.durationMs,
        step1Ms: baselineStep1.durationMs,
        totalMs: baselineRaw.durationMs + baselineStep1.durationMs,
      },
      result: { step1: baselineStep1.data },
    },
    cases: [case1, case2],
  }
  const outputPath = path.resolve('kimi_api_test_results.json')
  fs.writeFileSync(outputPath, JSON.stringify(output, null, 2), 'utf8')
  console.log(`DONE ${outputPath}`)
}

main().catch((err) => {
  console.error('FAILED')
  console.error(err && err.stack ? err.stack : String(err))
  process.exit(1)
})
