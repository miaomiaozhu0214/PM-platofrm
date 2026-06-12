import React, { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import axios from 'axios'
import styles from './index.module.scss'
import Sidebar from '../../components/Sidebar'
import { getErrorMessage } from '../../utils/errorMessage'

import iconAdd from '../../assets/productLines/mmudts5q-40h3yf8.svg'
import iconSearch from '../../assets/productLines/mmudts5q-618nph3.svg'
import iconEdit from '../../assets/productLines/mmudts5q-xg9yqci.svg'
import iconDelete from '../../assets/productLines/mmudts5q-35upu3k.svg'
import iconUserSmall from '../../assets/productLines/mmudts5q-fcbgxyc.svg'
import iconDesc from '../../assets/productLines/mmudts5q-57ig9it.svg'
import iconClose from '../../assets/productLines/icon-close.svg'

type ProductLineType = 'face_to_customer' | 'internal' | 'public_service' | 'design_spec'
type ProductLinePlatform =
  | 'yunlian_front'
  | 'yunzu_front'
  | 'yunzu_app'
  | 'middle_platform'
  | 'yunlian_back'
  | 'yunzu_back'
  | 'lianxin'
  | 'lianxin_app'

interface ProductLine {
  id: string
  name: string
  owners: string[]
  type: ProductLineType
  platforms: ProductLinePlatform[]
  platform?: ProductLinePlatform
  description?: string
  memberRole?: 'owner' | 'participant' | 'viewer' | null
  canEdit?: boolean
  canDelete?: boolean
}

interface UserOption {
  id: string
  username: string
  role: 'admin' | 'pm'
}

const PRODUCT_LINE_TYPE_LABELS: Record<ProductLineType, string> = {
  face_to_customer: '面客产品',
  internal: '内部产品',
  public_service: '公共服务',
  design_spec: '设计规范',
}

const PLATFORM_OPTIONS: Array<{ value: ProductLinePlatform; label: string }> = [
  { value: 'yunlian_front', label: '云链前台' },
  { value: 'yunzu_front', label: '云租前台' },
  { value: 'yunzu_app', label: '云租APP' },
  { value: 'middle_platform', label: '中台' },
  { value: 'yunlian_back', label: '云链后台' },
  { value: 'yunzu_back', label: '云租后台' },
  { value: 'lianxin', label: '链信' },
  { value: 'lianxin_app', label: '链信APP' },
]

const getProductLinePlatforms = (pl: ProductLine) => {
  if (pl.platforms?.length) return pl.platforms
  return pl.platform ? [pl.platform] : []
}

const splitOwners = (owners: string) =>
  owners
    .split(/[,，]/)
    .map((s) => s.trim())
    .filter(Boolean)

const isSystemUserOwner = (owner: string, users: UserOption[]) =>
  users.some((user) => user.username === owner)

export type ProductLinesPanelProps = {
  /** 为 true 时用于「基础配置」内嵌 tab：自带一层 frame 以满足样式嵌套，且不渲染侧栏 */
  embedded?: boolean
}

const ProductLinesPanel: React.FC<ProductLinesPanelProps> = ({ embedded = false }) => {
  const navigate = useNavigate()
  const [productLines, setProductLines] = useState<ProductLine[]>([])
  const [userOptions, setUserOptions] = useState<UserOption[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [searchQuery, setSearchQuery] = useState('')

  const [isModalOpen, setIsModalOpen] = useState(false)
  const [modalMode, setModalMode] = useState<'create' | 'edit'>('create')
  const [currentProductLineId, setCurrentProductLineId] = useState<string | null>(null)

  const [newProductLine, setNewProductLine] = useState({
    name: '',
    owners: '',
    type: 'face_to_customer' as ProductLineType,
    platforms: ['yunlian_front'] as ProductLinePlatform[],
    description: '',
  })

  const [isDeleteModalOpen, setIsDeleteModalOpen] = useState(false)
  const [productLineToDelete, setProductLineToDelete] = useState<ProductLine | null>(null)

  const [submitLoading, setSubmitLoading] = useState(false)
  const [submitError, setSubmitError] = useState('')

  useEffect(() => {
    const delayDebounceFn = setTimeout(() => {
      fetchProductLines()
    }, 300)

    return () => clearTimeout(delayDebounceFn)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchQuery])

  useEffect(() => {
    fetchUserOptions()
  }, [])

  const fetchUserOptions = async () => {
    try {
      const token = localStorage.getItem('token')
      const response = await axios.get('/api/auth/user-options', {
        headers: { Authorization: `Bearer ${token}` },
      })
      if (response.data.success) {
        setUserOptions(response.data.data)
      }
    } catch (err) {
      console.error('Error fetching user options:', err)
    }
  }

  const fetchProductLines = async () => {
    setLoading(true)
    try {
      const token = localStorage.getItem('token')
      if (!token) {
        navigate('/login')
        return
      }

      const response = await axios.get('/api/product-lines', {
        headers: { Authorization: `Bearer ${token}` },
        params: { q: searchQuery },
      })

      if (response.data.success) {
        setProductLines(response.data.data)
      } else {
        setError('获取产品线失败')
      }
    } catch (err) {
      console.error('Error fetching product lines:', err)
      const status = axios.isAxiosError(err) ? err.response?.status : undefined
      if (status === 401) {
        navigate('/login')
      } else {
        setError(getErrorMessage(err, '加载产品线失败'))
      }
    } finally {
      setLoading(false)
    }
  }

  const openCreateModal = () => {
    setModalMode('create')
    setNewProductLine({
      name: '',
      owners: '',
      type: 'face_to_customer',
      platforms: ['yunlian_front'],
      description: '',
    })
    setIsModalOpen(true)
    setSubmitError('')
  }

  const openEditModal = (pl: ProductLine) => {
    setModalMode('edit')
    setCurrentProductLineId(pl.id)
    setNewProductLine({
      name: pl.name,
      owners: pl.owners.join(', '),
      type: pl.type,
      platforms: getProductLinePlatforms(pl),
      description: pl.description || '',
    })
    setIsModalOpen(true)
    setSubmitError('')
  }

  const openDeleteModal = (pl: ProductLine) => {
    setProductLineToDelete(pl)
    setIsDeleteModalOpen(true)
    setSubmitError('')
  }

  const handleSubmitProductLine = async () => {
    if (
      !newProductLine.name ||
      !newProductLine.owners ||
      !newProductLine.type ||
      newProductLine.platforms.length === 0
    ) {
      setSubmitError('请填写必要信息')
      return
    }

    setSubmitLoading(true)
    setSubmitError('')

    try {
      const token = localStorage.getItem('token')
      const ownersList = splitOwners(newProductLine.owners).filter((owner) =>
        isSystemUserOwner(owner, userOptions),
      )
      if (ownersList.length === 0) {
        setSubmitError('请选择至少一个系统用户作为负责人')
        setSubmitLoading(false)
        return
      }

      let response
      if (modalMode === 'create') {
        response = await axios.post(
          '/api/product-lines',
          {
            name: newProductLine.name,
            owners: ownersList,
            type: newProductLine.type,
            platforms: newProductLine.platforms,
            description: newProductLine.description,
          },
          {
            headers: { Authorization: `Bearer ${token}` },
          },
        )
      } else {
        if (!currentProductLineId) return
        response = await axios.put(
          `/api/product-lines/${currentProductLineId}`,
          {
            name: newProductLine.name,
            owners: ownersList,
            type: newProductLine.type,
            platforms: newProductLine.platforms,
            description: newProductLine.description,
          },
          {
            headers: { Authorization: `Bearer ${token}` },
          },
        )
      }

      if (response.data.success) {
        setIsModalOpen(false)
        setNewProductLine({
          name: '',
          owners: '',
          type: 'face_to_customer',
          platforms: ['yunlian_front'],
          description: '',
        })
        fetchProductLines()
      } else {
        setSubmitError(
          response.data.message ||
            response.data.error ||
            `${modalMode === 'create' ? '创建失败' : '更新失败'}：${JSON.stringify(response.data)}`,
        )
      }
    } catch (err) {
      console.error('Submit error:', err)
      setSubmitError(getErrorMessage(err, modalMode === 'create' ? '创建失败' : '更新失败'))
    } finally {
      setSubmitLoading(false)
    }
  }

  const togglePlatform = (platform: ProductLinePlatform) => {
    setNewProductLine((prev) => {
      const exists = prev.platforms.includes(platform)
      const nextPlatforms = exists
        ? prev.platforms.filter((item) => item !== platform)
        : [...prev.platforms, platform]
      return { ...prev, platforms: nextPlatforms }
    })
  }

  const toggleOwner = (username: string) => {
    setNewProductLine((prev) => {
      const owners = splitOwners(prev.owners).filter((owner) => isSystemUserOwner(owner, userOptions))
      const nextOwners = owners.includes(username)
        ? owners.filter((owner) => owner !== username)
        : [...owners, username]
      return { ...prev, owners: nextOwners.join(', ') }
    })
  }

  const handleConfirmDelete = async () => {
    if (!productLineToDelete) return

    setSubmitLoading(true)
    try {
      const token = localStorage.getItem('token')
      const response = await axios.delete(`/api/product-lines/${productLineToDelete.id}`, {
        headers: { Authorization: `Bearer ${token}` },
      })

      if (response.data.success) {
        setIsDeleteModalOpen(false)
        setProductLineToDelete(null)
        fetchProductLines()
      } else {
        alert(response.data.message || response.data.error || `删除失败：${JSON.stringify(response.data)}`)
      }
    } catch (err) {
      console.error('Delete error:', err)
      alert(getErrorMessage(err, '删除失败'))
    } finally {
      setSubmitLoading(false)
    }
  }

  const listSection = (
    <div className={styles.productLines6}>
      <div className={styles.container8}>
        <div className={styles.container7}>
          <div className={styles.heading12}>
            <p className={styles.text6}>产品线管理</p>
          </div>
          <div className={styles.paragraph}>
            <p className={styles.text7}>
              {embedded
                ? '在基础配置中管理产品线分类、负责人与涉及平台'
                : '管理公司的产品线分类及负责人信息'}
            </p>
          </div>
        </div>
        <div className={styles.button2} style={{ cursor: 'pointer' }} onClick={openCreateModal}>
          <img src={iconAdd} className={styles.icon5} alt="Add" />
          <p className={styles.text8}>新增产品线</p>
        </div>
      </div>

      <div className={styles.productLines}>
        <div className={styles.textInput}>
          <input
            type="text"
            className={styles.text9}
            style={{ border: 'none', background: 'transparent', outline: 'none', width: '100%' }}
            placeholder="搜索产品线或负责人..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
          />
          <img src={iconSearch} className={styles.icon6} alt="Search" />
        </div>
      </div>

      <div className={styles.gridContainer}>
        {loading ? (
          <div>加载中...</div>
        ) : error ? (
          <div>{error}</div>
        ) : (
          productLines.map((pl) => (
            <div key={pl.id} className={styles.productLineCard}>
              <div className={styles.productLines2}>
                <div className={styles.container10}>
                  <div className={styles.heading3}>
                    <p className={styles.text10} title={pl.name}>
                      {pl.name}
                    </p>
                  </div>
                  <div className={styles.cardTopRight}>
                    <span className={styles.typeTag}>{PRODUCT_LINE_TYPE_LABELS[pl.type]}</span>
                  </div>
                </div>
                <div className={styles.container14}>
                  <div className={styles.container12}>
                    <img src={iconUserSmall} className={styles.icon5} alt="User" />
                    <div className={styles.container11}>
                      {pl.owners.map((owner, idx) => (
                        <div key={idx} className={styles.text12} style={{ marginRight: 4 }} title={owner}>
                          <p className={styles.text11}>{owner}</p>
                        </div>
                      ))}
                    </div>
                  </div>
                  <div className={styles.container13}>
                    <img src={iconDesc} className={styles.icon7} alt="Desc" />
                    <div className={styles.paragraph2}>
                      <p className={styles.text13} title={pl.description || '暂无描述'}>
                        {pl.description || '暂无描述'}
                      </p>
                    </div>
                  </div>
                </div>
                {(pl.canEdit || pl.canDelete) && (
                  <div className={styles.cardFooter}>
                    {pl.canEdit && (
                      <button type="button" className={styles.cardActionButton} onClick={() => openEditModal(pl)}>
                        <img src={iconEdit} className={styles.icon4} alt="" />
                        编辑
                      </button>
                    )}
                    {pl.canDelete && (
                      <button
                        type="button"
                        className={`${styles.cardActionButton} ${styles.cardActionDanger}`}
                        onClick={() => openDeleteModal(pl)}
                      >
                        <img src={iconDelete} className={styles.icon4} alt="" />
                        删除
                      </button>
                    )}
                  </div>
                )}
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  )

  const modals = (
    <>
      {isModalOpen && (
        <div className={styles.modalOverlay}>
          <div className={styles.container25}>
            <div className={styles.modal}>
              <div className={styles.heading2}>
                <p className={styles.text14}>{modalMode === 'create' ? '新增产品线' : '编辑产品线'}</p>
              </div>
              <div className={styles.button6} onClick={() => setIsModalOpen(false)} style={{ cursor: 'pointer' }}>
                <img src={iconClose} className={styles.icon8} alt="Close" />
              </div>
            </div>
            <div className={styles.productLineForm}>
              <div className={styles.container21}>
                <div className={styles.label}>
                  <p className={styles.text17}>
                    <span className={styles.text15}>产品线名称&nbsp;</span>
                    <span className={styles.text16}>*</span>
                  </p>
                </div>
                <input
                  className={styles.textInput2}
                  placeholder="例如：电商交易核心"
                  value={newProductLine.name}
                  onChange={(e) => setNewProductLine({ ...newProductLine, name: e.target.value })}
                />
              </div>

              <div className={styles.container22}>
                <div className={styles.label2}>
                  <p className={styles.text17}>
                    <span className={styles.text15}>产品线类型&nbsp;</span>
                    <span className={styles.text16}>*</span>
                  </p>
                </div>
                <select
                  className={styles.textInput2}
                  value={newProductLine.type}
                  onChange={(e) =>
                    setNewProductLine({ ...newProductLine, type: e.target.value as ProductLineType })
                  }
                >
                  <option value="face_to_customer">面客产品</option>
                  <option value="internal">内部产品</option>
                  <option value="public_service">公共服务</option>
                  <option value="design_spec">设计规范</option>
                </select>
              </div>

              <div className={styles.container22}>
                <div className={styles.label2}>
                  <p className={styles.text17}>
                    <span className={styles.text15}>涉及平台&nbsp;</span>
                    <span className={styles.text16}>*</span>
                  </p>
                </div>
                <div className={styles.platformCheckboxGroup}>
                  {PLATFORM_OPTIONS.map((option) => (
                    <label
                      key={option.value}
                      className={`${styles.platformCheckboxItem} ${
                        newProductLine.platforms.includes(option.value) ? styles.platformCheckboxItemActive : ''
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={newProductLine.platforms.includes(option.value)}
                        onChange={() => togglePlatform(option.value)}
                      />
                      <span>{option.label}</span>
                    </label>
                  ))}
                </div>
              </div>

              <div className={styles.container22}>
                <div className={styles.label2}>
                  <p className={styles.text17}>
                    <span className={styles.text15}>负责人&nbsp;</span>
                    <span className={styles.text16}>*</span>
                  </p>
                </div>
                <div className={styles.ownerCheckboxGroup}>
                  {userOptions.map((user) => {
                    const owners = splitOwners(newProductLine.owners)
                    const checked = owners.includes(user.username)
                    return (
                      <label
                        key={user.id}
                        className={`${styles.ownerCheckboxItem} ${checked ? styles.ownerCheckboxItemActive : ''}`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleOwner(user.username)}
                        />
                        <span>{user.username}</span>
                        <em>{user.role === 'admin' ? '管理员' : '产品经理'}</em>
                      </label>
                    )
                  })}
                  {userOptions.length === 0 && <div className={styles.emptyOwnerOptions}>暂无可选用户</div>}
                  {splitOwners(newProductLine.owners)
                    .filter((owner) => !userOptions.some((user) => user.username === owner))
                    .map((owner) => (
                      <div key={owner} className={styles.unboundOwnerHint}>
                        历史负责人“{owner}”未绑定系统用户，请重新选择负责人
                      </div>
                    ))}
                </div>
              </div>
              <div className={styles.container23}>
                <div className={styles.label3}>
                  <p className={styles.text20}>
                    <span className={styles.text15}>业务介绍&nbsp;</span>
                    <span className={styles.text19}>{newProductLine.description.length}/2000</span>
                  </p>
                </div>
                <textarea
                  className={styles.textArea}
                  placeholder="请输入产品线业务介绍..."
                  value={newProductLine.description}
                  onChange={(e) => setNewProductLine({ ...newProductLine, description: e.target.value })}
                />
              </div>

              {submitError && <div style={{ color: 'red', padding: '0 24px' }}>{submitError}</div>}

              <div className={styles.container24}>
                <div className={styles.button7} onClick={() => setIsModalOpen(false)} style={{ cursor: 'pointer' }}>
                  <p className={styles.text22}>取消</p>
                </div>
                <div
                  className={styles.button8}
                  onClick={handleSubmitProductLine}
                  style={{ cursor: 'pointer', opacity: submitLoading ? 0.7 : 1 }}
                >
                  <p className={styles.text8}>{submitLoading ? '保存中...' : '确认保存'}</p>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {isDeleteModalOpen && (
        <div className={styles.modalOverlay}>
          <div className={styles.deleteModalContainer}>
            <div className={styles.modal}>
              <div className={styles.heading2}>
                <p className={styles.text}>删除产品线</p>
              </div>
              <div className={styles.button} onClick={() => setIsDeleteModalOpen(false)}>
                <img src={iconClose} className={styles.icon} alt="Close" />
              </div>
            </div>
            <p className={styles.text5}>
              <span className={styles.text2}>确定删除产品线</span>
              <span className={styles.text3}>&nbsp;</span>
              <span className={styles.text4}>{productLineToDelete?.name}</span>
              <span className={styles.text2}>&nbsp;吗？ 删除后无法恢复，且关联数据将不可见。</span>
            </p>
            <div className={styles.autoWrapper}>
              <div className={styles.button2} onClick={() => setIsDeleteModalOpen(false)}>
                <p className={styles.text6}>取消</p>
              </div>
              <div className={styles.button3} onClick={handleConfirmDelete} style={{ opacity: submitLoading ? 0.7 : 1 }}>
                <p className={styles.text7}>{submitLoading ? '删除中...' : '确认'}</p>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  )

  if (embedded) {
    return (
      <div className={`${styles.frame} ${styles.embedInPlatform}`}>
        <div className={styles.layout4}>{listSection}</div>
        {modals}
      </div>
    )
  }

  return (
    <>
      <div className={styles.layout4}>
        <Sidebar />
        {listSection}
      </div>
      {modals}
    </>
  )
}

export default ProductLinesPanel
