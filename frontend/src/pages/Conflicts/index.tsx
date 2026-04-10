import React, { useEffect, useState, useCallback } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import axios from 'axios';
import toast from 'react-hot-toast';
import Sidebar from '../../components/Sidebar';
import styles from './index.module.scss';

// Import icons
import iconTitle from '../../assets/conflicts/mmyq9smn-pi94mpd.svg';
import iconCheck from '../../assets/conflicts/mmyq9slx-d1bu260.svg';
import iconArrow from '../../assets/conflicts/mmyq9smn-wit0jnz.svg';
import iconDocPending from '../../assets/conflicts/mmyq9slx-y4hkc4j.svg'; // Using check icon for resolved doc in list
import iconSubmit from '../../assets/conflicts/mmyq9smn-vwhf4je.svg';

interface ConflictOrder {
  id: string;
  docId: string;
  productLineId: string;
  productLineName: string;
  fileName: string;
  projectName: string;
  jiraNumbers: string[];
  status: 'pending' | 'resolved';
  totalCount: number;
  resolvedCount: number;
  unresolvedCount: number;
  firstConflictDesc: string;
  createdAt: string;
  resolvedAt: string | null;
}

interface ConflictItem {
  id: string;
  description: string;
  originalText: string;
  targetText: string;
  resolved: boolean;
  ignored?: boolean;
  resolutionText: string | null;
}

interface CompareMeta {
  compareMode: 'full_baseline' | 'knowledge_chunks' | 'knowledge_chunks_weak' | 'no_evidence_skip' | null;
  confidence: 'high' | 'medium' | 'low' | null;
  requiresManualReview: boolean;
  manualReviewReason?: string | null;
  evidenceSummary?: {
    chunkCount: number;
    matchedFeatureCount: number;
    graphHintCount: number;
    usedFallback: boolean;
  } | null;
}

interface ConflictOrderDetails extends ConflictOrder {
  items: ConflictItem[];
  compareMeta?: CompareMeta | null;
}

const getCompareModeLabel = (mode: CompareMeta['compareMode']) => {
  if (mode === 'full_baseline') return '正式基线比对';
  if (mode === 'knowledge_chunks') return '知识快速比对';
  if (mode === 'knowledge_chunks_weak') return '知识弱证据比对';
  if (mode === 'no_evidence_skip') return '无证据跳过比对';
  return '未知模式';
};

const getConfidenceLabel = (confidence: CompareMeta['confidence']) => {
  if (confidence === 'high') return '高';
  if (confidence === 'medium') return '中';
  if (confidence === 'low') return '低';
  return '-';
};

const Conflicts: React.FC = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const [orders, setOrders] = useState<ConflictOrder[]>([]);
  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(null);
  const [selectedOrderDetails, setSelectedOrderDetails] = useState<ConflictOrderDetails | null>(null);
  const [resolutions, setResolutions] = useState<Record<string, string>>({});
  const [submittingItemId, setSubmittingItemId] = useState<string | null>(null);

  const fetchOrders = useCallback(async () => {
    try {
      const token = localStorage.getItem('token');
      const res = await axios.get('/api/conflicts', { headers: { Authorization: `Bearer ${token}` } });
      if (res.data.success) {
        setOrders(res.data.data);
        
        // Auto-select order if navigated from dashboard
        const state = location.state as { targetOrderId?: string } | null;
        if (state?.targetOrderId) {
          setSelectedOrderId(state.targetOrderId);
          // clear state to prevent re-selection on refresh
          window.history.replaceState({}, document.title);
        }
      }
    } catch (err) {
      console.error(err);
      toast.error('获取冲突列表失败');
    }
  }, [location.state]);

  const fetchOrderDetails = useCallback(async (id: string) => {
    try {
      const token = localStorage.getItem('token');
      const res = await axios.get(`/api/conflicts/${id}`, { headers: { Authorization: `Bearer ${token}` } });
      if (res.data.success) {
        setSelectedOrderDetails(res.data.data);
        // Initialize resolutions state
        const initialRes: Record<string, string> = {};
        res.data.data.items.forEach((item: ConflictItem) => {
          if (!item.resolved) {
            initialRes[item.id] = '';
          }
        });
        setResolutions(initialRes);
      }
    } catch (err) {
      console.error(err);
      toast.error('获取冲突详情失败');
    }
  }, []);

  useEffect(() => {
    const userStr = localStorage.getItem('user');
    if (!userStr) {
      navigate('/login');
    } else {
      fetchOrders();
    }
  }, [fetchOrders, navigate]);

  useEffect(() => {
    if (selectedOrderId) {
      fetchOrderDetails(selectedOrderId);
    } else {
      setSelectedOrderDetails(null);
    }
  }, [selectedOrderId, fetchOrderDetails]);

  useEffect(() => {
    // Poll for status updates if there are pending orders that have all items resolved (merging state)
    const hasMergingOrders = orders.some(o => o.status === 'pending' && o.unresolvedCount === 0);
    if (hasMergingOrders) {
      const interval = setInterval(() => {
        fetchOrders();
        if (selectedOrderId) {
          fetchOrderDetails(selectedOrderId);
        }
      }, 5000);
      return () => clearInterval(interval);
    }
  }, [orders, selectedOrderId, fetchOrders, fetchOrderDetails]);

  const handleResolutionChange = (itemId: string, val: string) => {
    setResolutions(prev => ({ ...prev, [itemId]: val }));
  };

  const handleIgnoreResolution = async (itemId: string) => {
    if (!selectedOrderDetails) return;
    try {
      setSubmittingItemId(itemId);
      const token = localStorage.getItem('token');
      const res = await axios.put(`/api/conflicts/${selectedOrderDetails.id}/items/${itemId}/resolve`, {
        ignored: true,
      }, { headers: { Authorization: `Bearer ${token}` } });
      
      toast.success(res.data.message || '已忽略');
      
      // Update local state
      setSelectedOrderDetails(prev => {
        if (!prev) return prev;
        const newItems = prev.items.map(item => {
          if (item.id === itemId) {
            return { 
              ...item, 
              resolved: true, 
              ignored: true,
              resolutionText: `【保留基线版本】：\n${item.originalText}\n\n【保留新提交版本】：\n${item.targetText}`
            };
          }
          return item;
        });
        const isAllResolved = newItems.every(i => i.resolved);
        return {
          ...prev,
          items: newItems,
          status: isAllResolved ? 'resolved' : prev.status
        };
      });

      if (res.data.data?.remainingCount === 0) {
        // Fetch list to update status if all resolved
        fetchOrders();
      }
    } catch (err: unknown) {
      console.error(err);
      if (axios.isAxiosError(err)) {
        toast.error(err.response?.data?.message || '忽略失败');
      } else {
        toast.error('忽略失败');
      }
    } finally {
      setSubmittingItemId(null);
    }
  };

  const handleSubmitResolution = async (itemId: string) => {
    const resText = resolutions[itemId];
    if (!resText || !resText.trim()) {
      toast.error('请填写处理方案');
      return;
    }

    setSubmittingItemId(itemId);
    try {
      const token = localStorage.getItem('token');
      const res = await axios.put(`/api/conflicts/${selectedOrderId}/items/${itemId}/resolve`, {
        resolutionText: resText
      }, { headers: { Authorization: `Bearer ${token}` } });
      
      if (res.data.success) {
        toast.success(res.data.message || '已解决');
        // Refresh details
        await fetchOrderDetails(selectedOrderId!);
        // Also refresh list to update counts
        await fetchOrders();
      }
    } catch (err: unknown) {
      console.error(err);
      if (axios.isAxiosError(err)) {
        toast.error(err.response?.data?.message || '提交失败');
      } else {
        toast.error('提交失败');
      }
    } finally {
      setSubmittingItemId(null);
    }
  };

  const pendingOrders = orders.filter(o => o.status === 'pending');
  const resolvedOrders = orders.filter(o => o.status === 'resolved');

  return (
    <div className={styles.frame}>
      <div className={styles.layout}>
        <Sidebar />
        
        <div className={styles.content}>
          <div className={styles.headerArea}>
            <div className={styles.titleRow}>
              <img src={iconTitle} className={styles.icon} alt="icon" />
              <p className={styles.title}>冲突检测与处理</p>
            </div>
            <p className={styles.descRow}>
              Kimi K2.5 模型深度比对历史基线文档，为您标记出逻辑相悖、功能重复或存在隐患的内容，确保系统迭代的平滑性与一致性。
            </p>
          </div>

          <div className={styles.mainArea}>
            {/* Left Card */}
            <div className={styles.leftCard}>
              <div className={styles.cardTitle}>检测任务列表</div>
              
              <div className={styles.taskList}>
                {pendingOrders.length === 0 ? (
                  <div className={styles.emptyState}>
                    <div className={styles.iconWrapper}>
                      <img src={iconCheck} alt="Check" />
                    </div>
                    <p className={styles.mainText}>太棒了，当前无冲突任务</p>
                    <p className={styles.subText}>所有上传的文档均已处理完成</p>
                  </div>
                ) : (
                  pendingOrders.map(order => (
                    <div 
                      key={order.id} 
                      className={`${styles.taskItem} ${selectedOrderId === order.id ? styles.active : ''}`}
                      onClick={() => setSelectedOrderId(order.id)}
                    >
                      <div className={styles.itemTop}>
                        <span className={styles.docName}>{order.fileName}</span>
                        <span className={`${order.unresolvedCount > 0 ? styles.badgePending : styles.badgeMerging}`}>
                          {order.unresolvedCount > 0 ? `${order.unresolvedCount} 待处理` : '合并中...'}
                        </span>
                      </div>
                      <div className={styles.itemProject}>项目: {order.projectName || '-'}</div>
                      <div className={styles.itemBottom}>
                        <span className={styles.jira}>{order.jiraNumbers?.join(', ') || 'N/A'}</span>
                        <img src={iconArrow} alt="arrow" />
                      </div>
                    </div>
                  ))
                )}

                {resolvedOrders.length > 0 && (
                  <>
                    <div className={styles.resolvedHeader}>
                      <span>已处理记录</span>
                      <span className={styles.count}>{resolvedOrders.length}</span>
                    </div>
                    {resolvedOrders.map(order => (
                      <div 
                        key={order.id} 
                        className={`${styles.taskItem} ${selectedOrderId === order.id ? styles.active : ''}`}
                        onClick={() => setSelectedOrderId(order.id)}
                      >
                        <div className={styles.itemTop}>
                          <span className={`${styles.docName} ${styles.resolved}`}>{order.fileName}</span>
                          <span className={styles.badgeResolved}>
                            <img src={iconDocPending} alt="resolved" style={{ width: 12, height: 12 }} />
                          </span>
                        </div>
                        <div className={styles.itemProject}>项目: {order.projectName || '-'}</div>
                        <div className={styles.itemBottom}>
                          <span className={styles.jira}>{order.jiraNumbers?.join(', ') || 'N/A'}</span>
                          <img src={iconArrow} alt="arrow" />
                        </div>
                      </div>
                    ))}
                  </>
                )}
              </div>
            </div>

            {/* Right Card */}
            <div className={styles.rightCard}>
              {!selectedOrderDetails ? (
                <div className={styles.emptyRight}>请在左侧选择一个任务查看详情</div>
              ) : (
                <>
                  <div className={styles.detailHeader}>
                    <div className={styles.docInfo}>
                      <div className={styles.docName}>{selectedOrderDetails.fileName}</div>
                      <div className={styles.meta}>
                        <span>所属产品线：</span>
                        <span className={styles.value}>{selectedOrderDetails.productLineName}</span>
                        <span className={styles.divider}>|</span>
                        <span>项目：</span>
                        <span className={styles.value}>{selectedOrderDetails.projectName || '-'}</span>
                      </div>
                    </div>
                    <div className={`${styles.statusBadge} ${selectedOrderDetails.status === 'resolved' ? styles.resolved : (selectedOrderDetails.items.every(i => i.resolved) ? styles.merging : styles.pending)}`}>
                      {selectedOrderDetails.status === 'resolved' 
                        ? (
                            <>
                              <img src={iconDocPending} alt="resolved" style={{ width: 12, height: 12 }} />
                              已全部解决
                            </>
                          )
                        : selectedOrderDetails.items.every(i => i.resolved) ? '合并中...' : '待人工审核'}
                    </div>
                  </div>

                  {selectedOrderDetails.compareMeta && (
                    <div className={`${styles.compareNotice} ${selectedOrderDetails.compareMeta.requiresManualReview ? styles.review : styles.normal}`}>
                      <div className={styles.noticeTop}>
                        <span className={styles.noticeTitle}>比对说明</span>
                        <span className={styles.noticeBadge}>{getCompareModeLabel(selectedOrderDetails.compareMeta.compareMode)}</span>
                      </div>
                      <div className={styles.noticeMeta}>
                        <span>置信度：{getConfidenceLabel(selectedOrderDetails.compareMeta.confidence)}</span>
                        <span>人工复核：{selectedOrderDetails.compareMeta.requiresManualReview ? '建议重点审核' : '无需额外提示'}</span>
                        <span>命中分片：{selectedOrderDetails.compareMeta.evidenceSummary?.chunkCount ?? 0}</span>
                        <span>覆盖功能：{selectedOrderDetails.compareMeta.evidenceSummary?.matchedFeatureCount ?? 0}</span>
                      </div>
                      {selectedOrderDetails.compareMeta.manualReviewReason && (
                        <div className={styles.noticeReason}>{selectedOrderDetails.compareMeta.manualReviewReason}</div>
                      )}
                    </div>
                  )}

                  <div className={styles.conflictList}>
                    {selectedOrderDetails.items.map((item, index) => (
                      <div key={item.id} className={`${styles.conflictItem} ${item.resolved ? (item.ignored ? styles.ignored : styles.resolved) : styles.pending}`}>
                        <div className={`${styles.itemHeader} ${item.resolved ? (item.ignored ? styles.ignored : styles.resolved) : styles.pending}`}>
                          <div className={styles.titleArea}>
                            <div className={`${styles.index} ${item.resolved ? (item.ignored ? styles.ignored : styles.resolved) : styles.pending}`}>
                              {index + 1}
                            </div>
                            <span className={styles.desc}>{item.description}</span>
                          </div>
                          <div className={styles.actionArea}>
                            {item.resolved ? (
                              <div className={`${styles.badge} ${item.ignored ? styles.ignored : styles.resolved}`}>
                                {item.ignored ? '已忽略' : '已解决'}
                              </div>
                            ) : (
                              <button 
                                className={styles.ignoreBtnTop}
                                onClick={() => handleIgnoreResolution(item.id)}
                                disabled={submittingItemId === item.id}
                              >
                                忽略此冲突
                              </button>
                            )}
                          </div>
                        </div>

                        <div className={styles.itemBody}>
                          <div className={styles.compareArea}>
                            <div className={styles.compareBox}>
                              <div className={styles.boxHeader}>
                                <span className={`${styles.boxLabel} ${styles.baseline}`}>基线版本内容</span>
                                {!item.resolved && (
                                  <button 
                                    className={styles.acceptBtn} 
                                    onClick={() => handleResolutionChange(item.id, item.originalText)}
                                  >
                                    采纳该版本
                                  </button>
                                )}
                              </div>
                              <div className={`${styles.boxContent} ${styles.baseline}`}>
                                {item.originalText}
                              </div>
                            </div>
                            <div className={styles.divider} />
                            <div className={styles.compareBox}>
                              <div className={styles.boxHeader}>
                                <span className={`${styles.boxLabel} ${styles.new}`}>新提交版本内容</span>
                                {!item.resolved && (
                                  <button 
                                    className={styles.acceptBtn} 
                                    onClick={() => handleResolutionChange(item.id, item.targetText)}
                                  >
                                    采纳该版本
                                  </button>
                                )}
                              </div>
                              <div className={`${styles.boxContent} ${styles.new}`}>
                                {item.targetText}
                              </div>
                            </div>
                          </div>

                          <div className={`${styles.resolutionArea} ${item.resolved ? styles.resolved : ''}`}>
                            {item.resolved ? (
                              <div className={styles.finalResolutionContainer}>
                                <div className={styles.divider} />
                                <span className={`${styles.resLabel} ${styles.resolved}`}>最终采纳版本</span>
                                <div className={styles.resText}>
                                  {item.resolutionText}
                                </div>
                              </div>
                            ) : (
                              <>
                                <div className={styles.inputContainer}>
                                  <div className={styles.inputLeft}>
                                    <span className={styles.resLabel}>处理方案及合并结论</span>
                                    <textarea
                                      className={styles.resInput}
                                      placeholder="在此输入最终确定的业务逻辑并确认采纳..."
                                      value={resolutions[item.id] !== undefined ? resolutions[item.id] : ''}
                                      onChange={(e) => handleResolutionChange(item.id, e.target.value)}
                                    />
                                  </div>
                                  <div className={styles.btnGroup}>
                                    <button 
                                      className={styles.submitBtn}
                                      onClick={() => handleSubmitResolution(item.id)}
                                      disabled={submittingItemId === item.id || !resolutions[item.id]?.trim()}
                                    >
                                      <img src={iconSubmit} alt="submit" />
                                      确认合并修改
                                    </button>
                                  </div>
                                </div>
                              </>
                            )}
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

export default Conflicts;
