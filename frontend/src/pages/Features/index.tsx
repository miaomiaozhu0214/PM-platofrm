import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import axios from 'axios';
import styles from './index.module.scss';
import Sidebar from '../../components/Sidebar';

// Import Feature icons
import iconSearch from '../../assets/productLines/mmudts5q-618nph3.svg';
import iconCaretDown from '../../assets/features/iconCaretDown.png';
import iconFolder from '../../assets/features/iconFolder.svg';
import iconFile from '../../assets/features/iconFile.svg';
import iconAddSmall from '../../assets/features/iconAddSmall.svg';
import iconEditSmall from '../../assets/features/iconEditSmall.svg';
import iconDeleteSmall from '../../assets/features/iconDeleteSmall.svg';
import iconEmptyState from '../../assets/features/iconEmptyState.svg';

import iconClose from '../../assets/productLines/icon-close.svg';

interface ProductLine {
  id: string;
  name: string;
}

interface FeatureNode {
  id: string;
  parentId?: string;
  name: string;
  type: 'module' | 'feature';
  status: string;
  children: FeatureNode[];
  histories?: {
    id: string;
    docName: string;
    description: string;
    date: string;
    type: 'added' | 'modified' | 'deleted' | 'unchanged';
  }[];
}

const Features: React.FC = () => {
  const navigate = useNavigate();
  
  const [productLines, setProductLines] = useState<ProductLine[]>([]);
  const [currentProductLineId, setCurrentProductLineId] = useState<string>('');
  
  const [features, setFeatures] = useState<FeatureNode[]>([]);
  const [selectedFeature, setSelectedFeature] = useState<FeatureNode | null>(null);
  
  const [searchQuery, setSearchQuery] = useState('');
  const [historySearchQuery, setHistorySearchQuery] = useState('');

  // Delete Modal State
  const [isDeleteModalOpen, setIsDeleteModalOpen] = useState(false);
  const [featureToDelete, setFeatureToDelete] = useState<FeatureNode | null>(null);

  // Modal State
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [modalMode, setModalMode] = useState<'create' | 'edit'>('create');
  const [modalFeatureId, setModalFeatureId] = useState<string>('');
  const [newFeatureName, setNewFeatureName] = useState('');
  const [newFeatureType, setNewFeatureType] = useState<'module' | 'feature'>('module');
  const [newParentId, setNewParentId] = useState<string | null>(null);
  
  // Tree expanded state
  const [expandedNodes, setExpandedNodes] = useState<Set<string>>(new Set());

  const fetchProductLines = async () => {
    try {
      const token = localStorage.getItem('token');
      const res = await axios.get('/api/product-lines', { headers: { Authorization: `Bearer ${token}` } });
      if (res.data.success && res.data.data.length > 0) {
        setProductLines(res.data.data);
        setCurrentProductLineId(res.data.data[0].id);
      }
    } catch (err) {
      console.error(err);
    }
  };

  const fetchFeatures = async () => {
    try {
      const token = localStorage.getItem('token');
      const res = await axios.get('/api/features', { 
        headers: { Authorization: `Bearer ${token}` },
        params: { productLineId: currentProductLineId, search: searchQuery }
      });
      if (res.data.success) {
        setFeatures(res.data.data);
      }
    } catch (err) {
      console.error(err);
    }
  };

  useEffect(() => {
    const userStr = localStorage.getItem('user');
    if (userStr) {
      fetchProductLines();
    } else {
      navigate('/login');
    }
  }, [navigate]);

  useEffect(() => {
    if (currentProductLineId) {
      fetchFeatures();
      setSelectedFeature(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentProductLineId]);

  useEffect(() => {
    if (currentProductLineId) {
      fetchFeatures();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchQuery]);

  useEffect(() => {
    setHistorySearchQuery('');
  }, [selectedFeature]);

  const toggleExpand = (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    setExpandedNodes(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const openCreateModal = (parent?: { id: string; name: string }, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    setModalMode('create');
    setNewParentId(parent ? parent.id : null);
    setNewFeatureName('');
    setNewFeatureType('module');
    setIsModalOpen(true);
  };

  const openEditModal = (feature: FeatureNode, e: React.MouseEvent) => {
    e.stopPropagation();
    setModalMode('edit');
    setModalFeatureId(feature.id);
    setNewParentId(feature.parentId || null);
    setNewFeatureName(feature.name);
    setNewFeatureType(feature.type);
    setIsModalOpen(true);
  };

  const handleDelete = (feature: FeatureNode, e: React.MouseEvent) => {
    e.stopPropagation();
    setFeatureToDelete(feature);
    setIsDeleteModalOpen(true);
  };

  const confirmDelete = async () => {
    if (!featureToDelete) return;
    try {
      const token = localStorage.getItem('token');
      const res = await axios.delete(`/api/features/${featureToDelete.id}`, { headers: { Authorization: `Bearer ${token}` } });
      if (res.data.success) {
        if (selectedFeature?.id === featureToDelete.id) setSelectedFeature(null);
        fetchFeatures();
      }
      setIsDeleteModalOpen(false);
      setFeatureToDelete(null);
    } catch (err: unknown) {
      alert((err as { response?: { data?: { message?: string } } }).response?.data?.message || '删除失败');
    }
  };

  const getDescendantIds = (nodes: FeatureNode[], targetId: string): string[] => {
    let ids: string[] = [];
    for (const node of nodes) {
      if (node.id === targetId) {
        const collectIds = (n: FeatureNode) => {
          ids.push(n.id);
          n.children.forEach(collectIds);
        };
        collectIds(node);
        return ids;
      }
      const found = getDescendantIds(node.children, targetId);
      if (found.length > 0) return found;
    }
    return ids;
  };

  const renderParentOptions = (nodes: FeatureNode[], depth: number = 0, disabledIds: string[] = []): React.ReactNode[] => {
    let options: React.ReactNode[] = [];
    for (const node of nodes) {
      const isDisabled = disabledIds.includes(node.id);
      options.push(
        <option key={node.id} value={node.id} disabled={isDisabled}>
          {'\u00A0'.repeat(depth * 4)}{node.name}
        </option>
      );
      if (node.children.length > 0) {
        options = options.concat(renderParentOptions(node.children, depth + 1, disabledIds));
      }
    }
    return options;
  };

  const handleSaveModal = async () => {
    if (!newFeatureName.trim()) {
      alert('请输入节点名称');
      return;
    }
    try {
      const token = localStorage.getItem('token');
      if (modalMode === 'create') {
        const payload: Record<string, string> = {
          productLineId: currentProductLineId,
          name: newFeatureName,
          type: newFeatureType,
        };
        if (newParentId) payload.parentId = newParentId;
        await axios.post('/api/features', payload, { headers: { Authorization: `Bearer ${token}` } });
      } else {
        const editPayload: any = { 
          name: newFeatureName,
          type: newFeatureType
        };
        editPayload.parentId = newParentId === "" ? null : newParentId;
        console.log('Sending PUT request with payload:', editPayload);
        const res = await axios.put(`/api/features/${modalFeatureId}`, editPayload, { headers: { Authorization: `Bearer ${token}` } });
        console.log('PUT response:', res.data);
      }
      setIsModalOpen(false);
      fetchFeatures();
    } catch (err: unknown) {
      alert((err as { response?: { data?: { message?: string } } }).response?.data?.message || '保存失败');
    }
  };

  const renderTree = (nodes: FeatureNode[], depth: number = 0) => {
    return nodes.map(node => {
      const isExpanded = expandedNodes.has(node.id);
      const isSelected = selectedFeature?.id === node.id;
      
      return (
        <div key={node.id} style={{ width: '100%' }}>
          <div 
            className={styles.treeNodeItem} 
            style={{ 
              display: 'flex', 
              alignItems: 'center', 
              padding: '8px', 
              borderRadius: '10px', 
              cursor: 'pointer',
              background: isSelected ? '#f8fafc' : 'transparent',
              border: '1px solid transparent',
              paddingLeft: `${8 + depth * 24}px`
            }}
            onClick={() => setSelectedFeature(node)}
          >
            <div className={styles.container11} onClick={(e) => toggleExpand(node.id, e)} style={{ width: 16, height: 16, display: 'flex', alignItems: 'center', justifyContent: 'center', marginRight: 8, visibility: node.children.length ? 'visible' : 'hidden' }}>
              <img 
                src={iconCaretDown} 
                className={styles.icon7} 
                alt="Caret" 
                style={{ transform: isExpanded ? 'rotate(90deg)' : 'rotate(0deg)', transition: 'transform 0.2s', position: 'static' }}
              />
            </div>
            <img src={node.type === 'module' ? iconFolder : iconFile} className={styles.icon8} alt="Icon" />
            <div className={styles.text14}>
              <p className={styles.nodeName} title={node.name}>{node.name}</p>
              {(() => {
                if (depth === 0) return null; // Hide dot for root nodes
                const latestHistory = node.histories && node.histories.length > 0 ? node.histories[0] : null;
                const status = latestHistory ? latestHistory.type : node.status;
                
                if (status === 'added') return <div style={{ flexShrink: 0, marginLeft: 8, borderRadius: '50%', background: '#00bc7d', width: 6, height: 6 }} />;
                if (status === 'modified') return <div style={{ flexShrink: 0, marginLeft: 8, borderRadius: '50%', background: '#ff8a00', width: 6, height: 6 }} />;
                if (status === 'deleted') return <div style={{ flexShrink: 0, marginLeft: 8, borderRadius: '50%', background: '#ff2056', width: 6, height: 6 }} />;
                return null;
              })()}
            </div>
            
            <div className={styles.actionButtons} style={{ marginLeft: 'auto', display: 'flex', gap: 4 }}>
              {(node.type === 'module' || node.type === 'feature') && (
                <div className={styles.actionBtn} onClick={(e) => openCreateModal({ id: node.id, name: node.name }, e)}>
                  <img src={iconAddSmall} alt="Add" />
                </div>
              )}
              <div className={styles.actionBtn} onClick={(e) => openEditModal(node, e)}>
                <img src={iconEditSmall} alt="Edit" />
              </div>
              <div className={styles.actionBtnDelete} onClick={(e) => handleDelete(node, e)}>
                <img src={iconDeleteSmall} alt="Delete" />
              </div>
            </div>
          </div>
          {isExpanded && node.children.length > 0 && (
            <div className={styles.container15} style={{ display: 'flex', flexDirection: 'column' }}>
              {renderTree(node.children, depth + 1)}
            </div>
          )}
        </div>
      );
    });
  };

  return (
    <div className={styles.layout4}>
      <Sidebar />
      
      <div className={styles.featureLibrary3}>
        <div className={styles.container10}>
          <div className={styles.container7}>
            <div className={styles.heading12}>
              <p className={styles.text6}>全量功能库</p>
            </div>
            <div className={styles.paragraph}>
              <p className={styles.text7}>
                按产品线管理功能树，支持手动调整以修正模型解析偏差，并查看节点历史变更记录。
              </p>
            </div>
          </div>
          <div className={styles.container9}>
            {productLines.map(pl => (
              <div 
                key={pl.id}
                className={styles.button2} 
                onClick={() => setCurrentProductLineId(pl.id)}
              >
                <p className={currentProductLineId === pl.id ? styles.text8 : styles.text9}>{pl.name}</p>
                {currentProductLineId === pl.id && <div className={styles.container8} />}
              </div>
            ))}
          </div>
        </div>
        <div className={styles.container17}>
          <div className={styles.card}>
            <div className={styles.featureLibrary}>
              <div className={styles.textInput}>
                <input 
                  type="text" 
                  className={styles.text11} 
                  style={{border: 'none', background: 'transparent', outline: 'none', width: '100%'}}
                  placeholder="搜索功能节点..." 
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                />
                <img src={iconSearch} className={styles.icon5} alt="Search" />
              </div>
              <div className={styles.button3} style={{ cursor: 'pointer' }} onClick={() => openCreateModal()}>
                <img src={iconAddSmall} className={styles.icon6} alt="Add" style={{ filter: 'brightness(0) saturate(100%) invert(26%) sepia(89%) saturate(1933%) hue-rotate(227deg) brightness(101%) contrast(106%)' }} />
                <p className={styles.text12}>添加根模块</p>
              </div>
            </div>
            <div className={styles.treeNode4}>
              {renderTree(features)}
            </div>
          </div>
          
          <div className={styles.card2}>
            {selectedFeature ? (
              <div className={`${styles.featureLibrary2} ${styles.hasSelection}`}>
                <div className={styles.headerSection}>
                  <div className={styles.badgesRow}>
                    <div className={styles.typeBadge}>
                      {selectedFeature.type === 'module' ? '业务模块' : '具体功能'}
                    </div>
                    {(() => {
                      const latestHistory = selectedFeature.histories && selectedFeature.histories.length > 0 ? selectedFeature.histories[0] : null;
                      const status = latestHistory ? latestHistory.type : selectedFeature.status;
                      
                      let statusClass = styles.noChange;
                      let statusText = '无变更';
                      
                      if (status === 'added') {
                        statusClass = styles.added;
                        statusText = '最近新增';
                      } else if (status === 'modified') {
                        statusClass = styles.modified;
                        statusText = '最近修改';
                      } else if (status === 'deleted') {
                        statusClass = styles.deleted;
                        statusText = '最近删除';
                      }
                      
                      return (
                        <div className={`${styles.statusBadge} ${statusClass}`}>
                          <div className={styles.dot} />
                          {statusText}
                        </div>
                      );
                    })()}
                  </div>
                  <h2 className={styles.featureTitle}>{selectedFeature.name}</h2>
                </div>

                <div className={styles.historySection}>
                  <div className={styles.sectionTitle} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 24 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <img src={iconEditSmall} alt="History" style={{ filter: 'brightness(0) saturate(100%) invert(8%) sepia(10%) saturate(1996%) hue-rotate(182deg) brightness(97%) contrast(93%)' }} /> {/* Dark icon color */}
                      历史版本与更新记录
                    </div>
                    <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
                      <input
                        type="text"
                        placeholder="搜索记录..."
                        value={historySearchQuery}
                        onChange={(e) => setHistorySearchQuery(e.target.value)}
                        style={{
                          padding: '6px 12px 6px 30px',
                          borderRadius: '8px',
                          border: '1px solid #e2e8f0',
                          fontSize: '12px',
                          outline: 'none',
                          width: '180px',
                          background: '#fff',
                          color: '#314158'
                        }}
                      />
                      <img src={iconSearch} style={{ position: 'absolute', left: 8, width: 14, height: 14, opacity: 0.5 }} alt="Search" />
                    </div>
                  </div>

                  {(!selectedFeature.histories || selectedFeature.histories.length === 0) ? (
                    <div className={styles.emptyHistory}>
                      <div className={styles.emptyPill}>
                        <img src={iconEmptyState} alt="Empty" style={{ width: 16, height: 16 }} />
                        暂无历史变更记录
                      </div>
                    </div>
                  ) : (
                    <div className={styles.historyList}>
                      {selectedFeature.histories
                        .filter(h => {
                          if (!historySearchQuery) return true;
                          const q = historySearchQuery.toLowerCase();
                          const type = h.type || 'modified';
                          let tagText = '修改';
                          if (type === 'added') tagText = '新增';
                          else if (type === 'deleted') tagText = '删除';
                          
                          return h.docName.toLowerCase().includes(q) || 
                                 h.description.toLowerCase().includes(q) ||
                                 tagText.includes(q);
                        })
                        .map((h) => {
                         const type = h.type || 'modified';
                         
                         // Icon selection
                         let icon = iconEditSmall;
                         if (type === 'added') icon = iconAddSmall;
                         else if (type === 'deleted') icon = iconDeleteSmall;
                         
                         // Tag text
                         let tagText = '修改';
                         if (type === 'added') tagText = '新增';
                         else if (type === 'deleted') tagText = '删除';
                         
                         return (
                          <div key={h.id} className={styles.timelineItem}>
                            <div className={styles.timelineDot}>
                              <img src={icon} alt="Icon" />
                            </div>
                            <div className={styles.timelineCard}>
                              <div className={styles.cardHeader}>
                                <div className={`${styles.tag} ${styles[type]}`}>
                                  {tagText}
                                </div>
                                <div className={styles.date}>{new Date(h.date).toLocaleString()}</div>
                              </div>
                              <div className={styles.docLink}>关联文档: {h.docName}</div>
                              <div className={styles.description}>{h.description}</div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            ) : (
              <div className={styles.featureLibrary2}>
                <div className={styles.container16}>
                  <img src={iconEmptyState} className={styles.icon11} alt="Empty" />
                </div>
                <div className={styles.heading3}>
                  <p className={styles.text19}>在左侧选择一个功能节点</p>
                </div>
                <div className={styles.paragraph2}>
                  <p className={styles.text20}>
                    点击功能节点以查看详细的历史版本记录、关联需求文档以及具体更新内容描述。
                  </p>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
      
      {isModalOpen && (
        <div className={styles.modalOverlay} style={{ position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, background: '#0f172b66', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000 }}>
          <div className={styles.container25} style={{ background: '#fff', borderRadius: 16, width: 446, overflow: 'hidden', boxShadow: '0px 20px 25px -5px #0000001a', display: 'flex', flexDirection: 'column' }}>
            <div className={styles.featureFormModal} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '20px 20px', borderBottom: '1px solid #f1f5f9', background: '#f8fafc80' }}>
              <div className={styles.heading22}>
                <p className={styles.text24} style={{ fontSize: 18, fontWeight: 600, color: '#0f172b' }}>
                  {modalMode === 'create' ? '添加新节点' : '编辑节点'}
                </p>
              </div>
              <div className={styles.button6} onClick={() => setIsModalOpen(false)} style={{ cursor: 'pointer' }}>
                <img src={iconClose} className={styles.icon4} alt="Close" style={{ width: 16, height: 16 }} />
              </div>
            </div>
            
            <div className={styles.featureFormModal2} style={{ padding: '20px', display: 'flex', flexDirection: 'column', gap: '16px' }}>
              <div className={styles.container21}>
                <div className={styles.label} style={{ marginBottom: 6 }}>
                  <p className={styles.text13} style={{ fontSize: 14, color: '#314158', fontWeight: 500 }}>父节点</p>
                </div>
                <div className={styles.textInput2} style={{ border: '1px solid #e2e8f0', borderRadius: 10, background: '#f8fafc', height: 38, display: 'flex', alignItems: 'center' }}>
                  <select 
                    value={newParentId || ''} 
                    onChange={e => setNewParentId(e.target.value || null)}
                    style={{ border: 'none', background: 'transparent', outline: 'none', width: '100%', padding: '0 15px', fontSize: 14, color: '#0f172b' }}
                  >
                    <option value="">无 (设为根节点)</option>
                    {renderParentOptions(features, 0, modalMode === 'edit' ? getDescendantIds(features, modalFeatureId) : [])}
                  </select>
                </div>
              </div>
              
              <div className={styles.container22}>
                <div className={styles.label2} style={{ marginBottom: 6 }}>
                  <p className={styles.text27} style={{ fontSize: 14, fontWeight: 500 }}>
                    <span className={styles.text13} style={{ color: '#0f172b' }}>节点名称&nbsp;</span>
                    <span className={styles.text26} style={{ color: '#ff2056' }}>*</span>
                  </p>
                </div>
                <div className={styles.textInput3} style={{ border: '1px solid #e2e8f0', borderRadius: 10, background: '#f8fafc', height: 38, display: 'flex', alignItems: 'center' }}>
                  <input 
                    value={newFeatureName}
                    onChange={e => setNewFeatureName(e.target.value)}
                    style={{ border: 'none', background: 'transparent', outline: 'none', width: '100%', padding: '0 15px', fontSize: 14 }}
                    placeholder={modalMode === 'create' ? "例如：支付模块" : ""}
                  />
                </div>
              </div>
              
              <div className={styles.container24}>
                <div className={styles.label3} style={{ marginBottom: 6 }}>
                  <p className={styles.text13} style={{ fontSize: 14, color: '#314158', fontWeight: 500 }}>节点类型</p>
                </div>
                <div className={styles.container23} style={{ display: 'flex', gap: 16 }}>
                  <label className={styles.label4} style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
                    <input 
                      type="radio" 
                      name="featureType" 
                      checked={newFeatureType === 'module'} 
                      onChange={() => setNewFeatureType('module')}
                    />
                    <span className={styles.text29} style={{ fontSize: 14, color: '#0f172b', fontWeight: 500 }}>业务模块</span>
                  </label>
                  <label className={styles.label4} style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
                    <input 
                      type="radio" 
                      name="featureType" 
                      checked={newFeatureType === 'feature'} 
                      onChange={() => setNewFeatureType('feature')}
                    />
                    <span className={styles.text29} style={{ fontSize: 14, color: '#0f172b', fontWeight: 500 }}>具体功能</span>
                  </label>
                </div>
              </div>
            </div>
            
            <div className={styles.featureFormModal3} style={{ display: 'flex', justifyContent: 'flex-end', gap: 12, padding: '15px 16px', background: '#f8fafc80', borderTop: '1px solid #f1f5f9' }}>
              <div className={styles.button7} onClick={() => setIsModalOpen(false)} style={{ cursor: 'pointer', border: '1px solid #e2e8f0', borderRadius: 10, background: '#fff', padding: '8px 16px' }}>
                <p className={styles.text30} style={{ fontSize: 14, color: '#45556c', fontWeight: 500 }}>取消</p>
              </div>
              <div className={styles.button8} onClick={handleSaveModal} style={{ cursor: 'pointer', borderRadius: 10, background: '#4f39f6', padding: '8px 16px', boxShadow: '0px 1px 3px 0px #0000001a' }}>
                <p className={styles.text31} style={{ fontSize: 14, color: '#fff', fontWeight: 500 }}>保存</p>
              </div>
            </div>
          </div>
        </div>
      )}
      {isDeleteModalOpen && (
        <div className={styles.modalOverlay} style={{ position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, background: '#0f172b66', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000 }}>
          <div className={styles.deleteModalContainer}>
            <div className={styles.deleteHeader}>
              <div className={styles.deleteTitle}>
                <p className={styles.text}>删除节点</p>
              </div>
              <div className={styles.deleteCloseBtn} onClick={() => setIsDeleteModalOpen(false)}>
                <img src={iconClose} className={styles.icon} alt="Close" />
              </div>
            </div>
            <div className={styles.deleteMessage}>
              <span className={styles.textNormal}>确定删除节点 </span>
              <span className={styles.textBold}>{featureToDelete?.name} </span>
              <span className={styles.textNormal}>吗？这会删除其所有子节点。</span>
            </div>
            <div className={styles.deleteActions}>
              <div className={styles.deleteCancelBtn} onClick={() => setIsDeleteModalOpen(false)}>
                <p className={styles.text}>取消</p>
              </div>
              <div className={styles.deleteConfirmBtn} onClick={confirmDelete}>
                <p className={styles.text}>确认</p>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default Features;