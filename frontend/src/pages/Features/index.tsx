import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import axios from 'axios';
import { toast } from 'react-hot-toast';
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
import FieldListTable from './components/FieldListTable';
import CurrentBaselineCard from './components/CurrentBaselineCard';

interface ProductLine {
  id: string;
  name: string;
  platforms?: ProductLinePlatform[];
  platform?: ProductLinePlatform;
}

interface FeatureNode {
  id: string;
  parentId?: string;
  name: string;
  type: 'module' | 'feature';
  status: string;
  description?: string;
  images?: string[];
  contentBlocks?: FeatureContentBlock[];
  children: FeatureNode[];
  histories?: {
    id: string;
    docName: string;
    description: string;
    date: string;
    type: 'added' | 'modified' | 'deleted' | 'unchanged';
  }[];
}

type DropPosition = 'before' | 'inside' | 'after';
type FeatureContentBlockType = 'overview' | 'screenshot' | 'rule' | 'field' | 'api';
type ProductLinePlatform = 'yunlian_front' | 'yunzu_front' | 'middle_platform' | 'yunlian_back' | 'yunzu_back' | 'lianxin';
type LibraryView = 'overview' | 'historyBaseline' | ProductLinePlatform;

interface ProductLineDetail extends ProductLine {
  currentMergedContent?: string;
}

const isProductLinePlatform = (view: LibraryView): view is ProductLinePlatform =>
  view !== 'overview' && view !== 'historyBaseline';

const PLATFORM_LABELS: Record<ProductLinePlatform, string> = {
  yunlian_front: '云链前台',
  yunzu_front: '云租前台',
  middle_platform: '中台',
  yunlian_back: '云链后台',
  yunzu_back: '云租后台',
  lianxin: '链信',
};

const PLATFORM_ALIASES: Record<ProductLinePlatform, string[]> = {
  yunlian_front: ['云链前台', '云链web前台', '云链 web 前台'],
  yunzu_front: ['云租前台', '云租web前台', '云租 web 前台'],
  middle_platform: ['中台', '中台系统', '业务中台'],
  yunlian_back: ['云链后台', '云链web后台', '云链 web 后台'],
  yunzu_back: ['云租后台', '云租web后台', '云租 web 后台'],
  lianxin: ['链信'],
};

const normalizePlatformText = (value: string) => value.toLowerCase().replace(/[\s\-_>／/\\（）()]/g, '');

interface FeatureContentBlock {
  id: string;
  type: FeatureContentBlockType;
  title?: string | null;
  content: string;
  metadata?: unknown;
  sourceDocId?: string | null;
  order: number;
}

const Features: React.FC = () => {
  const navigate = useNavigate();
  
  const [productLines, setProductLines] = useState<ProductLine[]>([]);
  const [currentProductLineId, setCurrentProductLineId] = useState<string>('');
  const [currentPlData, setCurrentPlData] = useState<ProductLineDetail | null>(null);
  const [isGeneratingBaseline, setIsGeneratingBaseline] = useState(false);
  
  const [features, setFeatures] = useState<FeatureNode[]>([]);
  const [selectedFeature, setSelectedFeature] = useState<FeatureNode | null>(null);
  const [detailTab, setDetailTab] = useState<'latest' | 'history'>('latest');
  const [libraryView, setLibraryView] = useState<LibraryView>('overview');
  
  const [searchQuery, setSearchQuery] = useState('');
  const [historySearchQuery, setHistorySearchQuery] = useState('');

  // Screenshot preview (in-page lightbox)
  const [previewImageUrl, setPreviewImageUrl] = useState<string | null>(null);
  const [previewScale, setPreviewScale] = useState(1);
  const [previewOffset, setPreviewOffset] = useState({ x: 0, y: 0 });
  const [previewDragging, setPreviewDragging] = useState(false);
  const [previewDragStart, setPreviewDragStart] = useState<{ x: number; y: number; ox: number; oy: number } | null>(null);

  const previewTransform = useMemo(
    () => `translate(${previewOffset.x}px, ${previewOffset.y}px) scale(${previewScale})`,
    [previewOffset.x, previewOffset.y, previewScale],
  );

  const closePreview = () => {
    setPreviewImageUrl(null);
    setPreviewScale(1);
    setPreviewOffset({ x: 0, y: 0 });
    setPreviewDragging(false);
    setPreviewDragStart(null);
  };

  const clampScale = (value: number) => Math.max(0.2, Math.min(6, value));
  const zoomBy = (delta: number) => setPreviewScale((prev) => clampScale(prev + delta));
  const resetPreview = () => {
    setPreviewScale(1);
    setPreviewOffset({ x: 0, y: 0 });
  };

  const currentProductLine = useMemo(
    () => productLines.find((pl) => pl.id === currentProductLineId) || null,
    [productLines, currentProductLineId],
  );

  const currentPlatforms = useMemo<ProductLinePlatform[]>(() => {
    if (!currentProductLine) return [];
    if (currentProductLine.platforms?.length) return currentProductLine.platforms;
    return currentProductLine.platform ? [currentProductLine.platform] : [];
  }, [currentProductLine]);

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
  const [draggingNodeId, setDraggingNodeId] = useState<string | null>(null);
  const [dropHint, setDropHint] = useState<{ targetId: string; position: DropPosition } | null>(null);
  const [movingNodeId, setMovingNodeId] = useState<string | null>(null);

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

  const fetchProductLineDetail = async (plId: string) => {
    if (!plId) return;
    try {
      const token = localStorage.getItem('token');
      const res = await axios.get(`/api/product-lines/${plId}`, { headers: { Authorization: `Bearer ${token}` } });
      if (res.data.success) {
        setCurrentPlData(res.data.data);
      }
    } catch (err) {
      console.error(err);
    }
  };

  const handleSaveBaseline = async (content: string) => {
    if (!currentProductLineId) return false;
    try {
      const token = localStorage.getItem('token');
      await axios.put(
        `/api/product-lines/${currentProductLineId}/merged-content`,
        { content },
        { headers: { Authorization: `Bearer ${token}` } },
      );
      toast.success('基线文档更新成功');
      await fetchProductLineDetail(currentProductLineId);
      return true;
    } catch (err: unknown) {
      if (axios.isAxiosError(err)) {
        toast.error(err.response?.data?.error || '保存失败');
      } else {
        toast.error('保存失败');
      }
      return false;
    }
  };

  const handleDownloadBaseline = async () => {
    if (!currentProductLineId) return;
    try {
      const token = localStorage.getItem('token');
      const response = await axios.get(`/api/product-lines/${currentProductLineId}/download`, {
        headers: { Authorization: `Bearer ${token}` },
        responseType: 'blob',
      });

      let filename = '基线文档.html';
      const disposition = response.headers['content-disposition'];
      if (disposition && disposition.indexOf('filename=') !== -1) {
        const filenameRegex = /filename[^;=\n]*=((['"]).*?\2|[^;\n]*)/;
        const matches = filenameRegex.exec(disposition);
        if (matches != null && matches[1]) {
          filename = decodeURIComponent(matches[1].replace(/['"]/g, ''));
        }
      }

      const url = window.URL.createObjectURL(new Blob([response.data]));
      const link = document.createElement('a');
      link.href = url;
      link.setAttribute('download', filename);
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      window.URL.revokeObjectURL(url);
    } catch (err) {
      console.error(err);
      toast.error('下载基线文档失败');
    }
  };

  const handleGenerateBaseline = async () => {
    if (!currentProductLineId || isGeneratingBaseline) return;

    const loadingToastId = toast.loading('正在生成基线...');
    setIsGeneratingBaseline(true);

    try {
      const token = localStorage.getItem('token');
      const response = await axios.post(
        `/api/product-lines/${currentProductLineId}/generate-baseline`,
        {},
        { headers: { Authorization: `Bearer ${token}` } },
      );

      if (response.data.success) {
        const generatedContent = response.data.data?.content || '';
        setCurrentPlData((prev) => prev ? { ...prev, currentMergedContent: generatedContent } : prev);
        await fetchProductLineDetail(currentProductLineId);
        toast.success(response.data.message || '基线生成成功', { id: loadingToastId });
        return;
      }

      toast.error('基线生成失败', { id: loadingToastId });
    } catch (err: unknown) {
      if (axios.isAxiosError(err)) {
        toast.error(err.response?.data?.message || err.response?.data?.error || '基线生成失败', { id: loadingToastId });
      } else {
        toast.error('基线生成失败', { id: loadingToastId });
      }
    } finally {
      setIsGeneratingBaseline(false);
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
      fetchProductLineDetail(currentProductLineId);
      setSelectedFeature(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentProductLineId]);

  useEffect(() => {
    if (isProductLinePlatform(libraryView) && !currentPlatforms.includes(libraryView)) {
      setLibraryView('overview');
    }
  }, [currentPlatforms, libraryView]);

  useEffect(() => {
    if (currentProductLineId) {
      fetchFeatures();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchQuery]);

  useEffect(() => {
    setHistorySearchQuery('');
    setDetailTab('latest');
  }, [selectedFeature]);

  useEffect(() => {
    setSelectedFeature(null);
    setSearchQuery('');
  }, [libraryView]);

  useEffect(() => {
    if (!previewImageUrl) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closePreview();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [previewImageUrl]);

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

  const findNode = (nodes: FeatureNode[], targetId: string): FeatureNode | null => {
    for (const node of nodes) {
      if (node.id === targetId) return node;
      const found = findNode(node.children, targetId);
      if (found) return found;
    }
    return null;
  };

  const getSiblingNodes = (parentId: string | null): FeatureNode[] => {
    if (!parentId) return features;
    return findNode(features, parentId)?.children || [];
  };

  const getDropPosition = (e: React.DragEvent<HTMLDivElement>): DropPosition => {
    const rect = e.currentTarget.getBoundingClientRect();
    const offsetY = e.clientY - rect.top;
    const ratio = offsetY / rect.height;
    if (ratio < 0.28) return 'before';
    if (ratio > 0.72) return 'after';
    return 'inside';
  };

  const canDropOn = (dragId: string, targetId: string) => {
    if (dragId === targetId) return false;
    return !getDescendantIds(features, dragId).includes(targetId);
  };

  const moveFeatureNode = async (dragId: string, targetId: string, position: DropPosition) => {
    const dragged = findNode(features, dragId);
    const target = findNode(features, targetId);
    if (!dragged || !target || !canDropOn(dragId, targetId)) return;

    const parentId = position === 'inside' ? target.id : target.parentId || null;
    const siblings = getSiblingNodes(parentId);
    let index = position === 'inside'
      ? target.children.length
      : siblings.findIndex((node) => node.id === target.id) + (position === 'after' ? 1 : 0);

    if (dragged.parentId === (parentId || undefined)) {
      const oldIndex = siblings.findIndex((node) => node.id === dragged.id);
      if (oldIndex >= 0 && oldIndex < index) index -= 1;
    }

    setMovingNodeId(dragId);
    try {
      const token = localStorage.getItem('token');
      await axios.put(
        `/api/features/${dragId}/move`,
        { parentId, index: Math.max(0, index) },
        { headers: { Authorization: `Bearer ${token}` } },
      );
      if (parentId) {
        setExpandedNodes((prev) => new Set(prev).add(parentId));
      }
      await fetchFeatures();
    } catch (err: unknown) {
      alert((err as { response?: { data?: { message?: string; error?: string } } }).response?.data?.message ||
        (err as { response?: { data?: { error?: string } } }).response?.data?.error ||
        '移动节点失败');
    } finally {
      setMovingNodeId(null);
    }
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

  const rootMatchesPlatform = (nodeName: string, platform: ProductLinePlatform) => {
    const normalizedName = normalizePlatformText(nodeName);
    return PLATFORM_ALIASES[platform].some((alias) => {
      const normalizedAlias = normalizePlatformText(alias);
      return normalizedName.includes(normalizedAlias) || normalizedAlias.includes(normalizedName);
    });
  };

  const getPlatformVisibleFeatures = (platform: ProductLinePlatform) => {
    const matchedRoots = features.filter((node) => rootMatchesPlatform(node.name, platform));
    if (matchedRoots.length === 0) return [];

    if (searchQuery.trim()) {
      return matchedRoots;
    }

    const children = matchedRoots.flatMap((node) => node.children || []);
    return children.length > 0 ? children : matchedRoots;
  };

  const visibleFeatures = isProductLinePlatform(libraryView) ? getPlatformVisibleFeatures(libraryView) : [];

  const renderTree = (nodes: FeatureNode[], depth: number = 0) => {
    return nodes.map(node => {
      const isExpanded = expandedNodes.has(node.id);
      const isSelected = selectedFeature?.id === node.id;
      const hintPosition = dropHint?.targetId === node.id ? dropHint.position : null;
      const isDragging = draggingNodeId === node.id;
      const isMoving = movingNodeId === node.id;
      
      return (
        <div key={node.id} style={{ width: '100%' }}>
          <div 
            className={[
              styles.treeNodeItem,
              hintPosition === 'before' ? styles.dropBefore : '',
              hintPosition === 'inside' ? styles.dropInside : '',
              hintPosition === 'after' ? styles.dropAfter : '',
              isDragging ? styles.draggingNode : '',
              isMoving ? styles.movingNode : '',
            ].filter(Boolean).join(' ')}
            draggable={!searchQuery.trim() && !movingNodeId}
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
            onDragStart={(e) => {
              if (searchQuery.trim()) {
                e.preventDefault();
                alert('请先清空搜索条件，再调整功能树顺序');
                return;
              }
              e.dataTransfer.effectAllowed = 'move';
              e.dataTransfer.setData('text/plain', node.id);
              setDraggingNodeId(node.id);
            }}
            onDragOver={(e) => {
              const dragId = draggingNodeId || e.dataTransfer.getData('text/plain');
              if (!dragId || !canDropOn(dragId, node.id)) return;
              e.preventDefault();
              e.dataTransfer.dropEffect = 'move';
              setDropHint({ targetId: node.id, position: getDropPosition(e) });
            }}
            onDragLeave={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                setDropHint((prev) => (prev?.targetId === node.id ? null : prev));
              }
            }}
            onDrop={(e) => {
              e.preventDefault();
              e.stopPropagation();
              const dragId = draggingNodeId || e.dataTransfer.getData('text/plain');
              const position = dropHint?.targetId === node.id ? dropHint.position : getDropPosition(e);
              setDropHint(null);
              setDraggingNodeId(null);
              if (dragId) {
                moveFeatureNode(dragId, node.id, position);
              }
            }}
            onDragEnd={() => {
              setDraggingNodeId(null);
              setDropHint(null);
            }}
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

  const buildLatestContentSections = (feature: FeatureNode) => {
    const blocks = feature.contentBlocks || [];
    const blockMap = {
      overview: blocks.filter((block) => block.type === 'overview'),
      screenshot: blocks.filter((block) => block.type === 'screenshot'),
      rule: blocks.filter((block) => block.type === 'rule'),
      field: blocks.filter((block) => block.type === 'field'),
      api: blocks.filter((block) => block.type === 'api'),
    };

    const description = (feature.description || '').trim();
    const latestHistoryText = feature.histories?.[0]?.description?.trim() || '';
    const baseText = description || latestHistoryText;
    const lines = baseText.split(/\n+/).map((line) => line.trim()).filter(Boolean);
    const pickLines = (keywords: string[]) =>
      lines.filter((line) => keywords.some((keyword) => line.toLowerCase().includes(keyword.toLowerCase())));

    return {
      overviewBlocks: blockMap.overview,
      screenshotBlocks: blockMap.screenshot,
      ruleBlocks: blockMap.rule,
      fieldBlocks: blockMap.field,
      apiBlocks: blockMap.api,
      overview: blockMap.overview.length > 0
        ? blockMap.overview.map((block) => block.content).join('\n\n')
        : description || latestHistoryText || '当前节点暂无结构化概述，可通过文档处理或编辑节点描述补充。',
      screenshots: blockMap.screenshot.length > 0 ? blockMap.screenshot.map((block) => block.content) : feature.images || [],
      rules: blockMap.rule.length > 0 ? blockMap.rule.map((block) => block.content) : pickLines(['规则', '限制', '校验', '条件', '必须', '不允许', '支持', '权限']),
      fields: blockMap.field.length > 0 ? blockMap.field.map((block) => block.content) : pickLines(['字段', '表单', '清单', '取值', '枚举', '必填', '长度']),
      apis: blockMap.api.length > 0 ? blockMap.api.map((block) => block.content) : pickLines(['接口', 'api', 'url', 'http', 'get ', 'post ', 'put ', 'delete ']),
    };
  };

  const renderContentBlock = (title: string, children: React.ReactNode, empty: boolean = false) => (
    <div className={styles.contentBlock}>
      <div className={styles.contentBlockTitle}>{title}</div>
      {empty ? <div className={styles.emptyContent}>暂无{title}内容</div> : children}
    </div>
  );

  return (
    <div className={styles.layout4}>
      <Sidebar />
      
      <div className={styles.featureLibrary3}>
        <div className={styles.container10}>
          <div className={styles.container7}>
            <div className={styles.pageHeaderRow}>
              <div>
                <div className={styles.heading12}>
                  <p className={styles.text6}>全量功能库</p>
                </div>
                <div className={styles.paragraph}>
                  <p className={styles.text7}>
                    按产品线管理功能树，支持手动调整以修正模型解析偏差，并查看节点历史变更记录。
                  </p>
                </div>
              </div>
              <div className={styles.productLineSelectWrap}>
                <span className={styles.productLineSelectLabel}>产品线</span>
                <select
                  className={styles.productLineSelect}
                  value={currentProductLineId}
                  onChange={(e) => setCurrentProductLineId(e.target.value)}
                >
                  {productLines.map((pl) => (
                    <option key={pl.id} value={pl.id}>
                      {pl.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </div>
          <div className={styles.container9}>
            <button
              type="button"
              className={`${styles.viewTabButton} ${libraryView === 'overview' ? styles.viewTabButtonActive : ''}`}
              onClick={() => setLibraryView('overview')}
            >
              总览
            </button>
            {currentPlatforms.map((platform) => (
              <button
                key={platform}
                type="button"
                className={`${styles.viewTabButton} ${libraryView === platform ? styles.viewTabButtonActive : ''}`}
                onClick={() => setLibraryView(platform)}
              >
                {PLATFORM_LABELS[platform]}
              </button>
            ))}
            <button
              type="button"
              className={`${styles.viewTabButton} ${libraryView === 'historyBaseline' ? styles.viewTabButtonActive : ''}`}
              onClick={() => setLibraryView('historyBaseline')}
            >
              基线
            </button>
          </div>
        </div>
        {libraryView === 'overview' ? (
          <div className={styles.overviewPlaceholder}>
            <div className={styles.overviewCard}>
              <p className={styles.overviewTitle}>产品线总览</p>
              <p className={styles.overviewDesc}>
                当前区域将用于展示产品线级别的概述、背景、目标和业务流程。后续会接入产品线基本信息的数据结构与导入逻辑。
              </p>
              <div className={styles.overviewGrid}>
                <div className={styles.overviewBlock}>概述</div>
                <div className={styles.overviewBlock}>业务背景</div>
                <div className={styles.overviewBlock}>建设目标</div>
                <div className={styles.overviewBlock}>业务流程</div>
              </div>
            </div>
          </div>
        ) : libraryView === 'historyBaseline' ? (
          <div className={styles.baselinePageWrap}>
            <CurrentBaselineCard
              content={currentPlData?.currentMergedContent}
              isGenerating={isGeneratingBaseline}
              onGenerate={handleGenerateBaseline}
              onDownload={handleDownloadBaseline}
              onSave={handleSaveBaseline}
            />
          </div>
        ) : (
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
                {visibleFeatures.length > 0 ? (
                  renderTree(visibleFeatures)
                ) : (
                  <div className={styles.emptyTreeHint}>
                    当前产品线的 {PLATFORM_LABELS[libraryView]} 页签下暂无功能节点。
                  </div>
                )}
              </div>
            </div>
            
            <div className={styles.card2}>
              {selectedFeature ? (
                <div className={`${styles.featureLibrary2} ${styles.hasSelection}`}>
                  <div className={styles.headerSection}>
                    <h2 className={styles.featureTitle}>{selectedFeature.name}</h2>
                  </div>

                <div className={styles.detailTabs}>
                  <button
                    className={`${styles.detailTab} ${detailTab === 'latest' ? styles.detailTabActive : ''}`}
                    onClick={() => setDetailTab('latest')}
                  >
                    <img src={iconFile} className={styles.detailTabIcon} alt="" />
                    最新内容
                  </button>
                  <button
                    className={`${styles.detailTab} ${detailTab === 'history' ? styles.detailTabActive : ''}`}
                    onClick={() => setDetailTab('history')}
                  >
                    <img src={iconEditSmall} className={styles.detailTabIcon} alt="" />
                    历史版本与更新记录
                  </button>
                </div>

                <div className={styles.historySection}>
                  {detailTab === 'latest' ? (() => {
                    const latestSections = buildLatestContentSections(selectedFeature);
                    return (
                      <div className={styles.latestContent}>
                        {renderContentBlock('概述', <p className={styles.contentText}>{latestSections.overview}</p>)}
                        {renderContentBlock(
                          '效果图',
                          <div className={styles.imageGrid}>
                            {latestSections.screenshots.map((imageUrl) => (
                              <button
                                key={imageUrl}
                                type="button"
                                className={styles.imageCard}
                                style={{ border: 'none', padding: 0, background: 'transparent', cursor: 'zoom-in' }}
                                onClick={() => {
                                  setPreviewImageUrl(imageUrl);
                                  setPreviewScale(1);
                                  setPreviewOffset({ x: 0, y: 0 });
                                }}
                              >
                                <img src={imageUrl} alt={`${selectedFeature.name}效果图`} />
                              </button>
                            ))}
                          </div>,
                          latestSections.screenshots.length === 0,
                        )}
                        {renderContentBlock(
                          '规则说明',
                          <ul className={styles.contentList}>{latestSections.rules.map((item, index) => <li key={`${item}-${index}`}>{item}</li>)}</ul>,
                          latestSections.rules.length === 0,
                        )}
                        {renderContentBlock(
                          '字段清单',
                          <FieldListTable
                            blocks={(selectedFeature.contentBlocks || []).filter((b) => b.type === 'field')}
                            emptyText="暂无字段清单内容"
                          />,
                          ((selectedFeature.contentBlocks || []).filter((b) => b.type === 'field').length === 0 && latestSections.fields.length === 0),
                        )}
                        {renderContentBlock(
                          '接口',
                          <ul className={styles.contentList}>{latestSections.apis.map((item, index) => <li key={`${item}-${index}`}>{item}</li>)}</ul>,
                          latestSections.apis.length === 0,
                        )}
                      </div>
                    );
                  })() : (
                    <>
                      <div className={styles.historyToolbar}>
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
                            
                            // Tag text
                            let tagText = '修改';
                            if (type === 'added') tagText = '新增';
                            else if (type === 'deleted') tagText = '删除';
                            
                            return (
                              <div key={h.id} className={styles.timelineItem}>
                                <div className={styles.timelineDot}>
                                  <img src={iconAddSmall} alt="新增" />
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
                    </>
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
        )}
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

      {previewImageUrl && (
        <div
          role="dialog"
          aria-modal="true"
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(15, 23, 43, 0.72)',
            zIndex: 2000,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
          }}
          onMouseMove={(e) => {
            if (!previewDragging || !previewDragStart) return;
            setPreviewOffset({
              x: previewDragStart.ox + (e.clientX - previewDragStart.x),
              y: previewDragStart.oy + (e.clientY - previewDragStart.y),
            });
          }}
          onMouseUp={() => {
            setPreviewDragging(false);
            setPreviewDragStart(null);
          }}
          onMouseLeave={() => {
            setPreviewDragging(false);
            setPreviewDragStart(null);
          }}
          onClick={(e) => {
            if (e.target === e.currentTarget) closePreview();
          }}
        >
          <div
            style={{
              width: 'min(1200px, calc(100vw - 48px))',
              height: 'min(820px, calc(100vh - 88px))',
              background: '#0b1220',
              borderRadius: 16,
              overflow: 'hidden',
              boxShadow: '0px 20px 25px -5px rgba(0,0,0,0.35)',
              border: '1px solid rgba(148, 163, 184, 0.22)',
              display: 'flex',
              flexDirection: 'column',
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                padding: '10px 12px',
                borderBottom: '1px solid rgba(148, 163, 184, 0.18)',
                background: 'rgba(2, 6, 23, 0.55)',
              }}
            >
              <div style={{ color: '#e2e8f0', fontSize: 12 }}>
                缩放：{Math.round(previewScale * 100)}%
              </div>
              <div style={{ display: 'flex', gap: 8 }}>
                <button
                  type="button"
                  onClick={() => zoomBy(-0.2)}
                  style={{ padding: '6px 10px', borderRadius: 10, border: '1px solid rgba(148,163,184,0.25)', background: 'rgba(15, 23, 42, 0.55)', color: '#e2e8f0', cursor: 'pointer' }}
                >
                  -
                </button>
                <button
                  type="button"
                  onClick={() => zoomBy(0.2)}
                  style={{ padding: '6px 10px', borderRadius: 10, border: '1px solid rgba(148,163,184,0.25)', background: 'rgba(15, 23, 42, 0.55)', color: '#e2e8f0', cursor: 'pointer' }}
                >
                  +
                </button>
                <button
                  type="button"
                  onClick={resetPreview}
                  style={{ padding: '6px 10px', borderRadius: 10, border: '1px solid rgba(148,163,184,0.25)', background: 'rgba(15, 23, 42, 0.55)', color: '#e2e8f0', cursor: 'pointer' }}
                >
                  重置
                </button>
                <button
                  type="button"
                  onClick={closePreview}
                  style={{ padding: '6px 10px', borderRadius: 10, border: '1px solid rgba(148,163,184,0.25)', background: 'rgba(15, 23, 42, 0.55)', color: '#e2e8f0', cursor: 'pointer' }}
                >
                  关闭
                </button>
              </div>
            </div>

            <div
              style={{
                position: 'relative',
                flex: 1,
                overflow: 'hidden',
                background: '#020617',
                cursor: previewDragging ? 'grabbing' : 'grab',
                userSelect: 'none',
              }}
              onWheel={(e) => {
                e.preventDefault();
                const next = clampScale(previewScale + (e.deltaY > 0 ? -0.12 : 0.12));
                setPreviewScale(next);
              }}
              onMouseDown={(e) => {
                e.preventDefault();
                setPreviewDragging(true);
                setPreviewDragStart({ x: e.clientX, y: e.clientY, ox: previewOffset.x, oy: previewOffset.y });
              }}
              onDoubleClick={() => {
                if (Math.abs(previewScale - 1) < 0.01) setPreviewScale(2);
                else resetPreview();
              }}
            >
              <img
                src={previewImageUrl}
                alt="效果图预览"
                draggable={false}
                style={{
                  position: 'absolute',
                  left: '50%',
                  top: '50%',
                  transform: `translate(-50%, -50%) ${previewTransform}`,
                  transformOrigin: 'center center',
                  maxWidth: 'none',
                  maxHeight: 'none',
                  willChange: 'transform',
                  pointerEvents: 'none',
                }}
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default Features;