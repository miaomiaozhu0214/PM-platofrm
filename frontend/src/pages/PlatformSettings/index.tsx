import { useEffect, useMemo, useState } from 'react'
import axios from 'axios'
import { useNavigate, useSearchParams } from 'react-router-dom'
import Sidebar from '../../components/Sidebar'
import ProductLinesPanel from '../ProductLines/ProductLinesPanel'
import styles from './index.module.scss'

type SettingsTab = 'prompts' | 'modelApi' | 'productLines'

function tabFromSearchParam(tab: string | null): SettingsTab {
  if (tab === 'product-lines') return 'productLines'
  if (tab === 'model-api') return 'modelApi'
  return 'prompts'
}

function searchParamFromTab(tab: SettingsTab): string {
  if (tab === 'productLines') return 'product-lines'
  if (tab === 'modelApi') return 'model-api'
  return 'prompts'
}

type Item = {
  key: string
  value: string | null
  isSecret: boolean
  updatedAt: string
  updatedBy: string | null
}

type PromptTemplate = {
  key: string
  name: string
  category: string
  description: string | null
  content: string
  defaultContent: string
  variables: string[]
  enabled: boolean
  version: number
  updatedAt: string
}

const PROMPT_CATEGORY_ORDER = ['iteration_pipeline', 'baseline', 'qa']
const PROMPT_KEY_ORDER = [
  'document.parse.system',
  'document.compare.system',
  'feature.extract.candidate.system',
  'feature.extract.merge.system',
  'graph.extract.system',
  'baseline.synthesis.system',
  'knowledge.qa.system',
]

export default function PlatformSettings() {
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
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

  const [items, setItems] = useState<Item[]>([])
  const [promptTemplates, setPromptTemplates] = useState<PromptTemplate[]>([])
  const [selectedPromptKey, setSelectedPromptKey] = useState('')
  const [savingPromptKey, setSavingPromptKey] = useState<string | null>(null)
  const [activeTab, setActiveTab] = useState<SettingsTab>(() => tabFromSearchParam(searchParams.get('tab')))
  const [form, setForm] = useState({
    KIMI_API_KEY: '',
    KIMI_BASE_URL: '',
    KIMI_MODEL: '',
    KIMI_TIMEOUT_MS: '',
    KIMI_TEMPERATURE: '',
  })
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const load = async () => {
    setError(null)
    if (!token) {
      navigate('/login')
      return
    }
    const res = await axios.get('/api/platform-settings', {
      headers: { Authorization: `Bearer ${token}` },
    })
    const list: Item[] = res.data?.data?.items || []
    setItems(list)
    // 非敏感项用后端值回填；敏感项不回填真实值
    const map = Object.fromEntries(list.map((x) => [x.key, x.value]))
    setForm((prev) => ({
      ...prev,
      KIMI_BASE_URL: (map.KIMI_BASE_URL as string) || '',
      KIMI_MODEL: (map.KIMI_MODEL as string) || '',
      KIMI_TIMEOUT_MS: (map.KIMI_TIMEOUT_MS as string) || '',
      KIMI_TEMPERATURE: (map.KIMI_TEMPERATURE as string) || '',
      KIMI_API_KEY: '',
    }))
    const promptRes = await axios.get('/api/platform-settings/prompt-templates', {
      headers: { Authorization: `Bearer ${token}` },
    })
    const templates: PromptTemplate[] = promptRes.data?.data?.items || []
    setPromptTemplates(templates)
    setSelectedPromptKey((prev) => prev || templates[0]?.key || '')
  }

  useEffect(() => {
    if (!token) {
      navigate('/login')
      return
    }
    if (userRole && userRole !== 'admin') {
      navigate('/dashboard')
      return
    }
    load().catch((e) => setError(String(e)))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    setActiveTab(tabFromSearchParam(searchParams.get('tab')))
  }, [searchParams])

  const selectTab = (tab: SettingsTab) => {
    setActiveTab(tab)
    setSearchParams({ tab: searchParamFromTab(tab) }, { replace: true })
  }

  const save = async () => {
    setSaving(true)
    setError(null)
    try {
      await axios.put('/api/platform-settings', form, {
        headers: { Authorization: `Bearer ${token}` },
      })
      await load()
    } catch (e: any) {
      setError(e?.response?.data?.error || String(e))
    } finally {
      setSaving(false)
    }
  }

  const selectedPrompt = promptTemplates.find((x) => x.key === selectedPromptKey) || promptTemplates[0]
  const groupedPromptTemplates = useMemo(() => {
    const sorted = [...promptTemplates].sort((a, b) => {
      const categoryDiff = PROMPT_CATEGORY_ORDER.indexOf(a.category) - PROMPT_CATEGORY_ORDER.indexOf(b.category)
      if (categoryDiff !== 0) return categoryDiff
      const keyDiff = PROMPT_KEY_ORDER.indexOf(a.key) - PROMPT_KEY_ORDER.indexOf(b.key)
      if (keyDiff !== 0) return keyDiff
      return a.name.localeCompare(b.name, 'zh-Hans-CN')
    })
    return sorted.reduce<Array<{ category: string; items: PromptTemplate[] }>>((groups, item) => {
      const existing = groups.find((group) => group.category === item.category)
      if (existing) {
        existing.items.push(item)
      } else {
        groups.push({ category: item.category, items: [item] })
      }
      return groups
    }, [])
  }, [promptTemplates])

  const updatePromptContent = (key: string, content: string) => {
    setPromptTemplates((prev) => prev.map((item) => (item.key === key ? { ...item, content } : item)))
  }

  const savePrompt = async (template: PromptTemplate) => {
    setSavingPromptKey(template.key)
    setError(null)
    try {
      const res = await axios.put(
        `/api/platform-settings/prompt-templates/${encodeURIComponent(template.key)}`,
        { content: template.content, enabled: template.enabled },
        { headers: { Authorization: `Bearer ${token}` } },
      )
      const item: PromptTemplate = res.data?.data?.item
      if (item) {
        setPromptTemplates((prev) => prev.map((x) => (x.key === item.key ? item : x)))
      }
    } catch (e: any) {
      setError(e?.response?.data?.error || String(e))
    } finally {
      setSavingPromptKey(null)
    }
  }

  const resetPrompt = async (template: PromptTemplate) => {
    setSavingPromptKey(template.key)
    setError(null)
    try {
      const res = await axios.post(
        `/api/platform-settings/prompt-templates/${encodeURIComponent(template.key)}/reset`,
        {},
        { headers: { Authorization: `Bearer ${token}` } },
      )
      const item: PromptTemplate = res.data?.data?.item
      if (item) {
        setPromptTemplates((prev) => prev.map((x) => (x.key === item.key ? item : x)))
      }
    } catch (e: any) {
      setError(e?.response?.data?.error || String(e))
    } finally {
      setSavingPromptKey(null)
    }
  }

  const categoryLabel = (category: string) => {
    const map: Record<string, string> = {
      iteration_pipeline: '历史文档处理流程',
      document_pipeline: '历史文档处理流程',
      baseline: '基线生成',
      qa: '知识问答',
    }
    return map[category] || category
  }

  return (
    <div className={styles.frame}>
      <div className={styles.layout4}>
        <Sidebar />
        <div className={styles.content}>
          <div className={styles.header}>
            <div className={styles.titleBlock}>
              <p className={styles.title}>基础配置</p>
              <p className={styles.subtitle}>
                仅管理员可见。提示词、模型 API 与产品线管理在此集中维护；参数保存后立即生效，敏感参数读取时只显示掩码。
              </p>
            </div>
          </div>

          {error && <div className={styles.errorBox}>{error}</div>}

          <div className={styles.settingsShell}>
            <div className={styles.tabRail}>
              <button
                className={`${styles.tabButton} ${activeTab === 'prompts' ? styles.tabButtonActive : ''}`}
                onClick={() => selectTab('prompts')}
              >
                <span className={styles.tabTitle}>提示词配置</span>
                <span className={styles.tabDesc}>LLM 节点提示词</span>
              </button>
              <button
                className={`${styles.tabButton} ${activeTab === 'modelApi' ? styles.tabButtonActive : ''}`}
                onClick={() => selectTab('modelApi')}
              >
                <span className={styles.tabTitle}>模型 API 配置</span>
                <span className={styles.tabDesc}>Key、模型和温度</span>
              </button>
              <button
                className={`${styles.tabButton} ${activeTab === 'productLines' ? styles.tabButtonActive : ''}`}
                onClick={() => selectTab('productLines')}
              >
                <span className={styles.tabTitle}>产品线管理</span>
                <span className={styles.tabDesc}>分类、负责人与平台</span>
              </button>
            </div>

            <div
              className={`${styles.tabPanel} ${activeTab === 'productLines' ? styles.tabPanelStretch : ''}`}
            >
              {activeTab === 'prompts' && (
                <div className={styles.card}>
                  <div className={styles.sectionHeader}>
                    <div>
                      <p className={styles.sectionTitle}>提示词配置</p>
                      <p className={styles.sectionDesc}>
                        管理系统内各 LLM 节点使用的 system prompt。保存后新请求立即使用，重置会恢复代码内置默认值。
                      </p>
                    </div>
                    <button className={styles.secondaryBtn} onClick={() => load()} disabled={savingPromptKey !== null}>
                      重新加载
                    </button>
                  </div>

                  <div className={styles.promptLayout}>
                    <div className={styles.promptList}>
                      {groupedPromptTemplates.map((group) => (
                        <div key={group.category} className={styles.promptGroup}>
                          <div className={styles.promptGroupTitle}>{categoryLabel(group.category)}</div>
                          {group.items.map((item) => (
                            <button
                              key={item.key}
                              className={`${styles.promptItem} ${item.key === selectedPrompt?.key ? styles.promptItemActive : ''}`}
                              onClick={() => setSelectedPromptKey(item.key)}
                            >
                              <span className={styles.promptName}>{item.name}</span>
                              <span className={styles.promptMeta}>{item.key} · v{item.version}</span>
                            </button>
                          ))}
                        </div>
                      ))}
                      {promptTemplates.length === 0 && <div className={styles.emptyText}>暂无提示词模板</div>}
                    </div>

                    {selectedPrompt && (
                      <div className={styles.promptEditor}>
                        <div className={styles.promptEditorHeader}>
                          <div>
                            <p className={styles.promptEditorTitle}>{selectedPrompt.name}</p>
                            <p className={styles.promptEditorDesc}>{selectedPrompt.description || selectedPrompt.key}</p>
                          </div>
                          <div className={styles.actions}>
                            <button
                              className={styles.secondaryBtn}
                              onClick={() => resetPrompt(selectedPrompt)}
                              disabled={savingPromptKey !== null}
                            >
                              重置默认
                            </button>
                            <button
                              className={styles.primaryBtn}
                              onClick={() => savePrompt(selectedPrompt)}
                              disabled={savingPromptKey !== null}
                            >
                              {savingPromptKey === selectedPrompt.key ? '保存中...' : '保存提示词'}
                            </button>
                          </div>
                        </div>

                        <div className={styles.promptInfoGrid}>
                          <span>Key</span>
                          <code>{selectedPrompt.key}</code>
                          <span>可用变量</span>
                          <code>{selectedPrompt.variables?.length ? selectedPrompt.variables.join(', ') : '无'}</code>
                        </div>

                        <textarea
                          className={styles.textarea}
                          value={selectedPrompt.content}
                          onChange={(e) => updatePromptContent(selectedPrompt.key, e.target.value)}
                          spellCheck={false}
                        />
                      </div>
                    )}
                  </div>
                </div>
              )}

              {activeTab === 'modelApi' && (
                <>
                  <div className={styles.card}>
                    <div className={styles.sectionHeader}>
                      <div>
                        <p className={styles.sectionTitle}>模型 API 配置</p>
                        <p className={styles.sectionDesc}>控制大模型 API、模型、超时和温度等运行参数。</p>
                      </div>
                      <button className={styles.primaryBtn} onClick={save} disabled={saving}>
                        {saving ? '保存中...' : '保存模型参数'}
                      </button>
                    </div>
                    <div className={styles.rowGrid}>
                      <label className={styles.label}>KIMI_API_KEY</label>
                      <input
                        className={styles.input}
                        type="password"
                        placeholder="留空表示不修改"
                        value={form.KIMI_API_KEY}
                        onChange={(e) => setForm((p) => ({ ...p, KIMI_API_KEY: e.target.value }))}
                      />

                      <label className={styles.label}>KIMI_BASE_URL</label>
                      <input
                        className={styles.input}
                        placeholder="例如：https://api.moonshot.cn/v1"
                        value={form.KIMI_BASE_URL}
                        onChange={(e) => setForm((p) => ({ ...p, KIMI_BASE_URL: e.target.value }))}
                      />

                      <label className={styles.label}>KIMI_MODEL</label>
                      <input
                        className={styles.input}
                        placeholder="例如：kimi-k2.6"
                        value={form.KIMI_MODEL}
                        onChange={(e) => setForm((p) => ({ ...p, KIMI_MODEL: e.target.value }))}
                      />

                      <label className={styles.label}>KIMI_TIMEOUT_MS</label>
                      <input
                        className={styles.input}
                        placeholder="例如：600000"
                        value={form.KIMI_TIMEOUT_MS}
                        onChange={(e) => setForm((p) => ({ ...p, KIMI_TIMEOUT_MS: e.target.value }))}
                      />

                      <label className={styles.label}>KIMI_TEMPERATURE</label>
                      <input
                        className={styles.input}
                        placeholder="例如：0.5；kimi-k2.* 会按接口限制强制为 1"
                        value={form.KIMI_TEMPERATURE}
                        onChange={(e) => setForm((p) => ({ ...p, KIMI_TEMPERATURE: e.target.value }))}
                      />
                    </div>
                  </div>

                  <div className={styles.card}>
                    <p className={styles.label} style={{ marginBottom: 12 }}>
                      当前参数（脱敏展示）
                    </p>
                    <table className={styles.table}>
                      <thead>
                        <tr>
                          <th className={styles.th}>Key</th>
                          <th className={styles.th}>Value</th>
                          <th className={styles.th}>Secret</th>
                          <th className={styles.th}>UpdatedAt</th>
                        </tr>
                      </thead>
                      <tbody>
                        {items.map((x) => (
                          <tr key={x.key}>
                            <td className={styles.td}>{x.key}</td>
                            <td className={styles.td}>{x.value ?? ''}</td>
                            <td className={styles.td}>{x.isSecret ? '是' : '否'}</td>
                            <td className={styles.td}>{x.updatedAt}</td>
                          </tr>
                        ))}
                        {items.length === 0 && (
                          <tr>
                            <td className={styles.td} colSpan={4} style={{ color: '#999' }}>
                              暂无配置
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                </>
              )}

              {activeTab === 'productLines' && <ProductLinesPanel embedded />}
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}

