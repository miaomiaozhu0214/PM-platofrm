import { useCallback, useEffect, useMemo, useState } from 'react'
import axios from 'axios'
import { useNavigate } from 'react-router-dom'
import Sidebar from '../../components/Sidebar'
import styles from './index.module.scss'

type Status = {
  configured: boolean
  model: string
  runtime: string
  sessionCount: number
  maxInputChars: number
}

type RunOutput = {
  runId?: string
  agentId?: string
  status: 'finished' | 'error' | 'cancelled'
  result?: string
  model?: unknown
  durationMs?: number
  conversation?: unknown[]
}

type SessionItem = {
  sessionId: string
  agentId: string
  model: string
  cwd: string
  createdAt: string
  updatedAt: string
  messageCount: number
  busy: boolean
  lastRunId?: string
}

type Material = {
  title: string
  content: string
}

type ProductLine = {
  id: string
  name: string
}

type FeatureLibraryHit = {
  id: string
  name: string
  type: string
  status: string
  path: string[]
  description: string | null
  score: number
  matchedFields: string[]
  contentBlocks: Array<{
    id: string
    type: string
    title: string | null
    snippet: string
    score: number
  }>
  histories: Array<{
    id: string
    docName: string
    type: string
    description: string
    date: string
    score: number
  }>
}

type FeatureLibraryContext = {
  productLine: ProductLine
  question: string
  keywords: string[]
  hits: FeatureLibraryHit[]
  contextText: string
}

type FeatureLibraryAskResult = {
  context: FeatureLibraryContext
  answer: RunOutput
}

const emptyMaterial: Material = { title: '', content: '' }

function getErrorMessage(e: unknown) {
  const err = e as {
    message?: string
    response?: {
      status?: number
      data?: string | { error?: string; message?: string; code?: string }
    }
  }
  const data = err.response?.data
  const statusText = err.response?.status ? `HTTP ${err.response.status}` : ''
  if (typeof data === 'string' && data.trim()) {
    return [statusText, data].filter(Boolean).join('：')
  }
  const detail = data && typeof data === 'object'
    ? data.error || data.message || err.message || String(e)
    : err.message || String(e)
  const code = data && typeof data === 'object' && data.code ? `（${data.code}）` : ''
  return [statusText, `${detail}${code}`].filter(Boolean).join('：')
}

function formatJson(value: unknown) {
  if (value === undefined || value === null) return ''
  try {
    return JSON.stringify(value, null, 2)
  } catch {
    return String(value)
  }
}

export default function CursorSdkDebug() {
  const navigate = useNavigate()
  const token = useMemo(() => localStorage.getItem('token') || '', [])
  const userRole = useMemo(() => {
    try {
      const raw = localStorage.getItem('user')
      const u = raw ? JSON.parse(raw) : null
      return u?.role || ''
    } catch {
      return ''
    }
  }, [])

  const [status, setStatus] = useState<Status | null>(null)
  const [sessions, setSessions] = useState<SessionItem[]>([])
  const [productLines, setProductLines] = useState<ProductLine[]>([])
  const [selectedProductLineId, setSelectedProductLineId] = useState('')
  const [activeSessionId, setActiveSessionId] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [featureLoading, setFeatureLoading] = useState(false)

  const [oneShotPrompt, setOneShotPrompt] = useState('请用三句话总结这段素材的核心信息。')
  const [oneShotMaterials, setOneShotMaterials] = useState<Material[]>([{ ...emptyMaterial }])
  const [oneShotResult, setOneShotResult] = useState<RunOutput | null>(null)

  const [initialPrompt, setInitialPrompt] = useState('我们开始一个持续会话，请记住：后续都围绕 PM 平台需求分析展开。')
  const [message, setMessage] = useState('请基于刚才的上下文，说明你记住了什么。')
  const [sessionResult, setSessionResult] = useState<RunOutput | null>(null)
  const [includeConversation, setIncludeConversation] = useState(false)
  const [featureQuestion, setFeatureQuestion] = useState('企业用户列表有哪些字段和规则？')
  const [featureLimit, setFeatureLimit] = useState(8)
  const [featureContext, setFeatureContext] = useState<FeatureLibraryContext | null>(null)
  const [featureAnswer, setFeatureAnswer] = useState<RunOutput | null>(null)

  const authHeaders = useMemo(() => ({ Authorization: `Bearer ${token}` }), [token])

  const normalizeMaterials = (materials: Material[]) =>
    materials
      .map((item) => ({ title: item.title.trim() || undefined, content: item.content.trim() }))
      .filter((item) => item.content)

  const loadStatus = useCallback(async () => {
    const res = await axios.get('/api/cursor-sdk-test/status', { headers: authHeaders })
    setStatus(res.data?.data || null)
  }, [authHeaders])

  const loadSessions = useCallback(async () => {
    const res = await axios.get('/api/cursor-sdk-test/sessions', { headers: authHeaders })
    const items: SessionItem[] = res.data?.data?.items || []
    setSessions(items)
    setActiveSessionId((prev) => prev || items[0]?.sessionId || '')
  }, [authHeaders])

  const loadProductLines = useCallback(async () => {
    const res = await axios.get('/api/product-lines', { headers: authHeaders })
    const items: ProductLine[] = res.data?.data || []
    setProductLines(items)
    setSelectedProductLineId((prev) => prev || items[0]?.id || '')
  }, [authHeaders])

  const refresh = useCallback(async () => {
    setError(null)
    await Promise.all([loadStatus(), loadSessions(), loadProductLines()])
  }, [loadProductLines, loadSessions, loadStatus])

  useEffect(() => {
    if (!token) {
      navigate('/login')
      return
    }
    if (userRole && userRole !== 'admin') {
      navigate('/dashboard')
      return
    }
    refresh().catch((e) => setError(getErrorMessage(e)))
  }, [navigate, refresh, token, userRole])

  const updateMaterial = (
    materials: Material[],
    setter: (next: Material[]) => void,
    index: number,
    key: keyof Material,
    value: string,
  ) => {
    setter(materials.map((item, i) => (i === index ? { ...item, [key]: value } : item)))
  }

  const renderMaterials = (materials: Material[], setter: (next: Material[]) => void) => (
    <div className={styles.materialList}>
      {materials.map((item, index) => (
        <div key={index} className={styles.materialCard}>
          <div className={styles.materialHeader}>
            <input
              className={styles.input}
              value={item.title}
              onChange={(e) => updateMaterial(materials, setter, index, 'title', e.target.value)}
              placeholder={`素材 ${index + 1} 标题（可选）`}
            />
            <button
              type="button"
              className={styles.secondaryBtn}
              onClick={() => setter(materials.filter((_, i) => i !== index))}
              disabled={materials.length <= 1}
            >
              删除
            </button>
          </div>
          <textarea
            className={styles.textarea}
            value={item.content}
            onChange={(e) => updateMaterial(materials, setter, index, 'content', e.target.value)}
            placeholder="粘贴已有素材、需求片段、结构化数据等"
          />
        </div>
      ))}
      <button type="button" className={styles.secondaryBtn} onClick={() => setter([...materials, { ...emptyMaterial }])}>
        新增素材
      </button>
    </div>
  )

  const runOneShot = async () => {
    setLoading(true)
    setError(null)
    setOneShotResult(null)
    try {
      const res = await axios.post(
        '/api/cursor-sdk-test/one-shot',
        {
          prompt: oneShotPrompt,
          materials: normalizeMaterials(oneShotMaterials),
        },
        { headers: authHeaders },
      )
      setOneShotResult(res.data?.data || null)
      await refresh()
    } catch (e) {
      setError(getErrorMessage(e))
    } finally {
      setLoading(false)
    }
  }

  const createSession = async () => {
    setLoading(true)
    setError(null)
    setSessionResult(null)
    try {
      const res = await axios.post(
        '/api/cursor-sdk-test/sessions',
        { initialPrompt, includeConversation },
        { headers: authHeaders },
      )
      const session: SessionItem = res.data?.data
      if (session?.sessionId) setActiveSessionId(session.sessionId)
      if (res.data?.data?.lastResult) setSessionResult(res.data.data.lastResult)
      await refresh()
    } catch (e) {
      setError(getErrorMessage(e))
    } finally {
      setLoading(false)
    }
  }

  const sendMessage = async () => {
    if (!activeSessionId) {
      setError('请先创建或选择一个 Cursor 会话')
      return
    }
    setLoading(true)
    setError(null)
    setSessionResult(null)
    try {
      const res = await axios.post(
        `/api/cursor-sdk-test/sessions/${activeSessionId}/messages`,
        { message, includeConversation },
        { headers: authHeaders },
      )
      setSessionResult(res.data?.data || null)
      await refresh()
    } catch (e) {
      setError(getErrorMessage(e))
    } finally {
      setLoading(false)
    }
  }

  const closeSession = async () => {
    if (!activeSessionId) return
    setLoading(true)
    setError(null)
    try {
      await axios.delete(`/api/cursor-sdk-test/sessions/${activeSessionId}`, { headers: authHeaders })
      setActiveSessionId('')
      setSessionResult(null)
      await refresh()
    } catch (e) {
      setError(getErrorMessage(e))
    } finally {
      setLoading(false)
    }
  }

  const searchFeatureLibrary = async () => {
    if (!selectedProductLineId) {
      setError('请选择产品线')
      return
    }
    setFeatureLoading(true)
    setError(null)
    setFeatureContext(null)
    setFeatureAnswer(null)
    try {
      const res = await axios.post(
        '/api/feature-library-ai/search',
        {
          productLineId: selectedProductLineId,
          question: featureQuestion,
          limit: featureLimit,
        },
        { headers: authHeaders },
      )
      setFeatureContext(res.data?.data || null)
    } catch (e) {
      setError(getErrorMessage(e))
    } finally {
      setFeatureLoading(false)
    }
  }

  const askFeatureLibrary = async () => {
    if (!selectedProductLineId) {
      setError('请选择产品线')
      return
    }
    setFeatureLoading(true)
    setError(null)
    setFeatureContext(null)
    setFeatureAnswer(null)
    try {
      const res = await axios.post(
        '/api/feature-library-ai/ask-with-cursor',
        {
          productLineId: selectedProductLineId,
          question: featureQuestion,
          limit: featureLimit,
        },
        { headers: authHeaders },
      )
      const data: FeatureLibraryAskResult = res.data?.data
      setFeatureContext(data?.context || null)
      setFeatureAnswer(data?.answer || null)
    } catch (e) {
      setError(getErrorMessage(e))
    } finally {
      setFeatureLoading(false)
    }
  }

  const renderResult = (result: RunOutput | null) => {
    if (!result) return <p className={styles.emptyText}>暂无返回结果</p>
    return (
      <div className={styles.resultWrap}>
        <div className={styles.metaGrid}>
          <span>状态：{result.status}</span>
          <span>运行 ID：{result.runId || '-'}</span>
          <span>Agent：{result.agentId || '-'}</span>
          <span>耗时：{result.durationMs ? `${result.durationMs}ms` : '-'}</span>
        </div>
        <pre className={styles.resultPre}>{result.result || '无文本结果'}</pre>
        {result.conversation && (
          <>
            <p className={styles.label}>conversation</p>
            <pre className={styles.jsonPre}>{formatJson(result.conversation)}</pre>
          </>
        )}
      </div>
    )
  }

  const renderFeatureContext = () => {
    if (!featureContext) return <p className={styles.emptyText}>暂无检索结果</p>
    return (
      <div className={styles.featureContext}>
        <div className={styles.metaGrid}>
          <span>产品线：{featureContext.productLine.name}</span>
          <span>命中节点：{featureContext.hits.length}</span>
          <span>关键词：{featureContext.keywords.slice(0, 12).join('、') || '-'}</span>
          <span>上下文字符：{featureContext.contextText.length}</span>
        </div>
        <div className={styles.hitList}>
          {featureContext.hits.map((hit) => (
            <div key={hit.id} className={styles.hitCard}>
              <div className={styles.hitHeader}>
                <div>
                  <p className={styles.hitTitle}>{hit.path.join(' / ')}</p>
                  <p className={styles.hitMeta}>score {hit.score} · {hit.type} · {hit.status}</p>
                </div>
                <div className={styles.badgeList}>
                  {hit.matchedFields.map((field) => (
                    <span key={field} className={styles.badge}>{field}</span>
                  ))}
                </div>
              </div>
              {hit.description && <p className={styles.hitDesc}>{hit.description}</p>}
              {hit.contentBlocks.length > 0 && (
                <div className={styles.hitBlocks}>
                  {hit.contentBlocks.map((block) => (
                    <div key={block.id} className={styles.blockItem}>
                      <p className={styles.blockTitle}>{block.type}{block.title ? ` · ${block.title}` : ''}</p>
                      <p className={styles.blockSnippet}>{block.snippet}</p>
                    </div>
                  ))}
                </div>
              )}
              {hit.histories.length > 0 && (
                <div className={styles.hitBlocks}>
                  {hit.histories.map((history) => (
                    <div key={history.id} className={styles.blockItem}>
                      <p className={styles.blockTitle}>历史 · {history.docName} · {history.type}</p>
                      <p className={styles.blockSnippet}>{history.description}</p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          ))}
        </div>
      </div>
    )
  }

  return (
    <div className={styles.frame}>
      <div className={styles.layout4}>
        <Sidebar />
        <div className={styles.content}>
          <div className={styles.header}>
            <div className={styles.titleBlock}>
              <p className={styles.title}>Cursor SDK 调试</p>
              <p className={styles.subtitle}>
                独立测试 Cursor SDK 的一次性调用和持续会话能力，不影响现有 Kimi 大模型链路。仅管理员可见。
              </p>
            </div>
            <div className={styles.actions}>
              <button type="button" className={styles.secondaryBtn} onClick={() => refresh().catch((e) => setError(getErrorMessage(e)))}>
                刷新状态
              </button>
            </div>
          </div>

          {status && (
            <div className={`${styles.card} ${status.configured ? styles.okCard : styles.warnCard}`}>
              <div className={styles.statusLine}>
                <span>API Key：{status.configured ? '已配置' : '未配置'}</span>
                <span>模型：{status.model}</span>
                <span>运行模式：{status.runtime}</span>
                <span>会话数：{status.sessionCount}</span>
                <span>输入上限：{status.maxInputChars} 字符</span>
              </div>
              {!status.configured && (
                <p className={styles.warnText}>
                  请在后端 `.env` 中填写 `CURSOR_API_KEY`，然后重启后端服务。
                </p>
              )}
            </div>
          )}

          {error && <div className={styles.errorBox}>{error}</div>}

          <div className={styles.card}>
            <div className={styles.sectionHeader}>
              <div>
                <p className={styles.sectionTitle}>功能库问答</p>
                <p className={styles.subtitle}>先检索全量功能库的结构化内容，再把命中的功能细节交给 Cursor SDK 回答。</p>
              </div>
              <div className={styles.actions}>
                <button type="button" className={styles.secondaryBtn} onClick={searchFeatureLibrary} disabled={featureLoading || !selectedProductLineId}>
                  {featureLoading ? '查询中...' : '只检索'}
                </button>
                <button type="button" className={styles.primaryBtn} onClick={askFeatureLibrary} disabled={featureLoading || !status?.configured || !selectedProductLineId}>
                  {featureLoading ? '调用中...' : '检索并问 Cursor'}
                </button>
              </div>
            </div>
            <div className={styles.qaGrid}>
              <div>
                <p className={styles.label}>产品线</p>
                <select
                  className={styles.select}
                  value={selectedProductLineId}
                  onChange={(e) => setSelectedProductLineId(e.target.value)}
                >
                  <option value="">请选择产品线</option>
                  {productLines.map((item) => (
                    <option key={item.id} value={item.id}>{item.name}</option>
                  ))}
                </select>
              </div>
              <div>
                <p className={styles.label}>命中数量</p>
                <input
                  className={styles.input}
                  type="number"
                  min={1}
                  max={20}
                  value={featureLimit}
                  onChange={(e) => setFeatureLimit(Number(e.target.value) || 8)}
                />
              </div>
            </div>
            <p className={styles.label}>问题</p>
            <textarea
              className={styles.promptArea}
              value={featureQuestion}
              onChange={(e) => setFeatureQuestion(e.target.value)}
              placeholder="例如：企业用户列表有哪些字段和规则？"
            />
            <p className={styles.label}>检索命中</p>
            {renderFeatureContext()}
            <p className={styles.label}>Cursor 回答</p>
            {renderResult(featureAnswer)}
          </div>

          <div className={styles.twoColumns}>
            <div className={styles.card}>
              <div className={styles.sectionHeader}>
                <div>
                  <p className={styles.sectionTitle}>一次性调用</p>
                  <p className={styles.subtitle}>适合一次性提交提示词和素材，并等待完整结果的处理。</p>
                </div>
                <button type="button" className={styles.primaryBtn} onClick={runOneShot} disabled={loading || !status?.configured}>
                  {loading ? '调用中...' : '发送'}
                </button>
              </div>
              <p className={styles.label}>提示词</p>
              <textarea className={styles.promptArea} value={oneShotPrompt} onChange={(e) => setOneShotPrompt(e.target.value)} />
              <p className={styles.label}>素材</p>
              {renderMaterials(oneShotMaterials, setOneShotMaterials)}
              <p className={styles.label}>返回结果</p>
              {renderResult(oneShotResult)}
            </div>

            <div className={styles.card}>
              <div className={styles.sectionHeader}>
                <div>
                  <p className={styles.sectionTitle}>持续会话</p>
                  <p className={styles.subtitle}>同一个 Cursor Agent 会保留多轮上下文，用于验证记忆和压缩效果。</p>
                </div>
                <button type="button" className={styles.primaryBtn} onClick={createSession} disabled={loading || !status?.configured}>
                  创建会话
                </button>
              </div>

              <p className={styles.label}>初始消息</p>
              <textarea className={styles.promptArea} value={initialPrompt} onChange={(e) => setInitialPrompt(e.target.value)} />

              <div className={styles.sessionBar}>
                <select
                  className={styles.select}
                  value={activeSessionId}
                  onChange={(e) => setActiveSessionId(e.target.value)}
                >
                  <option value="">请选择会话</option>
                  {sessions.map((item) => (
                    <option key={item.sessionId} value={item.sessionId}>
                      {item.sessionId.slice(0, 8)} · {item.agentId} · {item.messageCount}轮
                    </option>
                  ))}
                </select>
                <button type="button" className={styles.secondaryBtn} onClick={closeSession} disabled={!activeSessionId || loading}>
                  关闭会话
                </button>
              </div>

              <label className={styles.checkboxLine}>
                <input
                  type="checkbox"
                  checked={includeConversation}
                  onChange={(e) => setIncludeConversation(e.target.checked)}
                />
                返回结构化 conversation 调试信息
              </label>

              <p className={styles.label}>继续发送</p>
              <textarea className={styles.promptArea} value={message} onChange={(e) => setMessage(e.target.value)} />
              <button type="button" className={styles.primaryBtn} onClick={sendMessage} disabled={loading || !status?.configured || !activeSessionId}>
                {loading ? '发送中...' : '发送到当前会话'}
              </button>

              <p className={styles.label}>返回结果</p>
              {renderResult(sessionResult)}
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
