import { useCallback, useEffect, useMemo, useState } from 'react'
import axios from 'axios'
import { useNavigate } from 'react-router-dom'
import Sidebar from '../../components/Sidebar'
import styles from './index.module.scss'

type ListItem = {
  id: string
  actorUserId: string
  actorUsername: string | null
  source: string
  trigger: string
  productLineId: string | null
  documentId: string | null
  chatSessionId: string | null
  model: string
  temperature: number | null
  requestCharCount: number
  createdAt: string
}

type Detail = ListItem & {
  systemPrompt: string
  userContent: string
}

export default function LlmPromptDebug() {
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

  const [enabled, setEnabled] = useState<boolean | null>(null)
  const [hint, setHint] = useState('')
  const [items, setItems] = useState<ListItem[]>([])
  const [total, setTotal] = useState(0)
  const [page, setPage] = useState(1)
  const pageSize = 20
  const [filterTrigger, setFilterTrigger] = useState('')
  const [filterSource, setFilterSource] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [detail, setDetail] = useState<Detail | null>(null)
  const [loading, setLoading] = useState(true)

  const loadStatus = useCallback(async () => {
    const res = await axios.get('/api/llm-prompt-debug-logs/status', {
      headers: { Authorization: `Bearer ${token}` },
    })
    setEnabled(!!res.data?.data?.enabled)
    setHint(res.data?.data?.hint || '')
  }, [token])

  const loadList = useCallback(async () => {
    setError(null)
    const res = await axios.get('/api/llm-prompt-debug-logs', {
      headers: { Authorization: `Bearer ${token}` },
      params: {
        page,
        pageSize,
        trigger: filterTrigger.trim() || undefined,
        source: filterSource.trim() || undefined,
      },
    })
    setItems(res.data?.data?.items || [])
    setTotal(res.data?.data?.total ?? 0)
  }, [token, page, filterTrigger, filterSource])

  useEffect(() => {
    if (!token) {
      navigate('/login')
      return
    }
    if (userRole && userRole !== 'admin') {
      navigate('/dashboard')
      return
    }
    setLoading(true)
    Promise.all([loadStatus(), loadList()])
      .catch((e) => setError(String(e?.response?.data?.error || e)))
      .finally(() => setLoading(false))
  }, [token, userRole, navigate, loadStatus, loadList])

  const openDetail = async (id: string) => {
    setError(null)
    try {
      const res = await axios.get(`/api/llm-prompt-debug-logs/${id}`, {
        headers: { Authorization: `Bearer ${token}` },
      })
      setDetail(res.data?.data || null)
    } catch (e: unknown) {
      setError(String((e as { response?: { data?: { error?: string } } })?.response?.data?.error || e))
    }
  }

  const fmtTime = (s: string) => {
    const d = new Date(s)
    return `${d.toLocaleDateString()} ${d.toLocaleTimeString()}`
  }

  return (
    <div className={styles.frame}>
      <div className={styles.layout4}>
        <Sidebar />
        <div className={styles.content}>
          <div className={styles.header}>
            <div className={styles.titleBlock}>
              <p className={styles.title}>LLM 提示词日志</p>
              <p className={styles.subtitle}>
                查看每次调用大模型时实际发送的 system 与 user 全文（需后端开启 LLM_PROMPT_DEBUG_LOG）。仅管理员可见。
              </p>
            </div>
            <div className={styles.actions}>
              <button
                className={styles.secondaryBtn}
                type="button"
                onClick={() => {
                  setLoading(true)
                  Promise.all([loadStatus(), loadList()])
                    .catch((e) => setError(String(e)))
                    .finally(() => setLoading(false))
                }}
              >
                刷新
              </button>
            </div>
          </div>

          {enabled === false && (
            <div className={styles.errorBox}>
              当前未开启写入：{hint || '请在 .env 中设置 LLM_PROMPT_DEBUG_LOG=1 并重启后端。'}
            </div>
          )}
          {enabled === true && <div className={styles.card} style={{ color: '#166534', background: '#f0fdf4', borderColor: '#bbf7d0' }}>{hint}</div>}

          {error && <div className={styles.errorBox}>{error}</div>}

          <div className={styles.card}>
            <div className={styles.rowGrid} style={{ gridTemplateColumns: '140px 1fr 140px 1fr auto' }}>
              <span className={styles.label}>trigger 包含</span>
              <input
                className={styles.input}
                value={filterTrigger}
                onChange={(e) => setFilterTrigger(e.target.value)}
                placeholder="如 Step1、KnowledgeQA"
              />
              <span className={styles.label}>source 包含</span>
              <input
                className={styles.input}
                value={filterSource}
                onChange={(e) => setFilterSource(e.target.value)}
                placeholder="如 document-job、qa"
              />
              <button
                type="button"
                className={styles.primaryBtn}
                onClick={() => {
                  setPage(1)
                  setLoading(true)
                  loadList()
                    .catch((e) => setError(String(e)))
                    .finally(() => setLoading(false))
                }}
              >
                筛选
              </button>
            </div>
          </div>

          <div className={styles.card}>
            {loading ? (
              <p>加载中...</p>
            ) : (
              <>
                <table className={styles.table}>
                  <thead>
                    <tr>
                      <th className={styles.th}>时间</th>
                      <th className={styles.th}>用户</th>
                      <th className={styles.th}>来源</th>
                      <th className={styles.th}>触发</th>
                      <th className={styles.th}>模型</th>
                      <th className={styles.th}>user 字符</th>
                      <th className={styles.th}>操作</th>
                    </tr>
                  </thead>
                  <tbody>
                    {items.map((row) => (
                      <tr key={row.id}>
                        <td className={styles.td}>{fmtTime(row.createdAt)}</td>
                        <td className={styles.td}>{row.actorUsername || row.actorUserId}</td>
                        <td className={styles.td}>{row.source}</td>
                        <td className={styles.td}>{row.trigger}</td>
                        <td className={styles.td}>{row.model}</td>
                        <td className={styles.td}>{row.requestCharCount}</td>
                        <td className={styles.td}>
                          <button type="button" className={styles.secondaryBtn} onClick={() => openDetail(row.id)}>
                            查看原文
                          </button>
                        </td>
                      </tr>
                    ))}
                    {items.length === 0 && (
                      <tr>
                        <td className={styles.td} colSpan={7} style={{ color: '#94a3b8' }}>
                          暂无记录（确认已开启 LLM_PROMPT_DEBUG_LOG 且已产生过大模型调用）
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
                <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 12, alignItems: 'center' }}>
                  <span style={{ fontSize: 14, color: '#64748b' }}>
                    共 {total} 条 · 第 {page} 页
                  </span>
                  <div style={{ display: 'flex', gap: 8 }}>
                    <button
                      type="button"
                      className={styles.secondaryBtn}
                      disabled={page <= 1}
                      onClick={() => setPage((p) => Math.max(1, p - 1))}
                    >
                      上一页
                    </button>
                    <button
                      type="button"
                      className={styles.secondaryBtn}
                      disabled={page * pageSize >= total}
                      onClick={() => setPage((p) => p + 1)}
                    >
                      下一页
                    </button>
                  </div>
                </div>
              </>
            )}
          </div>

          {detail && (
            <div className={styles.card}>
              <div className={styles.header} style={{ marginBottom: 8 }}>
                <p className={styles.title} style={{ fontSize: 18 }}>
                  记录详情
                </p>
                <button type="button" className={styles.secondaryBtn} onClick={() => setDetail(null)}>
                  关闭
                </button>
              </div>
              <p className={styles.subtitle} style={{ marginBottom: 8 }}>
                {fmtTime(detail.createdAt)} · {detail.actorUsername || detail.actorUserId} · {detail.source} · {detail.trigger}
              </p>
              <p className={styles.label}>system</p>
              <pre className={styles.monoPre}>{detail.systemPrompt}</pre>
              <p className={styles.label} style={{ marginTop: 12 }}>
                user（含可能注入的会话前缀）
              </p>
              <pre className={styles.monoPre}>{detail.userContent}</pre>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
