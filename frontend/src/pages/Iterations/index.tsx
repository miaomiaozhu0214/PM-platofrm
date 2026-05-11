import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import axios from 'axios';
import styles from './index.module.scss';
import Sidebar from '../../components/Sidebar';
import { toast } from 'react-hot-toast';
import { io, Socket } from 'socket.io-client';

// Icons
import iconUpload from '../../assets/iterations/mmvuik2d-17bcngk.svg';
import iconList from '../../assets/iterations/mmvuik2d-fpy4809.svg';
import iconDoc from '../../assets/iterations/mmvuik2d-ced4jqj.svg';
import iconConflict from '../../assets/iterations/mmvuik2d-jtoz8hc.svg';
import iconMerged from '../../assets/iterations/mmvuik2d-ms48grs.svg';
import iconEditList from '../../assets/iterations/mmvuik2d-tnaygps.svg';
import iconDeleteList from '../../assets/iterations/mmvuik2d-a0woc4g.svg';
import iconViewList from '../../assets/iterations/mmvuik2d-hy1ivlf.svg';
import iconEmptyList from '../../assets/iterations/mmvuja0m-czk84zb.svg';

import ViewDocumentModal from '../../components/Modal/ViewDocumentModal';
import EditDocumentModal from '../../components/Modal/EditDocumentModal';
import DeleteDocumentModal from '../../components/Modal/DeleteDocumentModal';
import UploadDocumentModal from '../../components/Modal/UploadDocumentModal';

interface ProductLine {
  id: string;
  name: string;
  currentMergedContent?: string;
}

interface AiTask {
  id: string;
  type: string;
  status: string;
  error?: string | null;
  result?: unknown;
}

interface CompareSummary {
  compareMode: 'full_baseline' | 'knowledge_chunks' | 'knowledge_chunks_weak' | 'no_evidence_skip' | null;
  confidence: 'high' | 'medium' | 'low' | null;
  requiresManualReview: boolean;
  manualReviewReason?: string | null;
}

interface DocumentItem {
  id: string;
  fileName: string;
  projectName: string;
  jiraNumbers: string[];
  summary: string;
  status: 'waiting' | 'preprocessing' | 'waiting_ai' | 'processing' | 'conflict' | 'success' | 'failed' | 'graph_processing' | 'graph_failed';
  preprocessStatus?: 'processing' | 'completed' | 'failed' | string | null;
  preprocessedMarkdown?: string | null;
  preprocessError?: string | null;
  createdAt: string;
  aiTasks?: AiTask[];
  compareSummary?: CompareSummary | null;
}

type WorkbenchStepKey = 'parse' | 'compare' | 'extract' | 'graph';

const WORKBENCH_STEPS: Array<{
  key: WorkbenchStepKey;
  title: string;
  desc: string;
  taskType?: string;
}> = [
  { key: 'parse', title: '文档解析', desc: '识别文档类型、摘要、涉及功能范围', taskType: 'parse' },
  { key: 'compare', title: '文档比对', desc: '与当前基线或知识片段比对，识别冲突和差异', taskType: 'compare' },
  { key: 'extract', title: '功能提取', desc: '从差异或合并内容中提取功能库变更', taskType: 'extract' },
  { key: 'graph', title: '图谱提取', desc: '抽取实体关系并写入知识图谱', taskType: 'graph' },
];

const Iterations: React.FC = () => {
  const navigate = useNavigate();
  
  const [productLines, setProductLines] = useState<ProductLine[]>([]);
  const [currentProductLineId, setCurrentProductLineId] = useState<string>('');
  const [currentPlData, setCurrentPlData] = useState<ProductLine | null>(null);
  
  const [documents, setDocuments] = useState<DocumentItem[]>([]);

  // Modal state
  const [isViewModalOpen, setIsViewModalOpen] = useState(false);
  const [isEditModalOpen, setIsEditModalOpen] = useState(false);
  const [isUploadModalOpen, setIsUploadModalOpen] = useState(false);
  const [isDeleteModalOpen, setIsDeleteModalOpen] = useState(false);
  const [isMarkdownModalOpen, setIsMarkdownModalOpen] = useState(false);
  const [isWorkbenchOpen, setIsWorkbenchOpen] = useState(false);
  const [isDeletingDoc, setIsDeletingDoc] = useState(false);
  const [selectedDoc, setSelectedDoc] = useState<DocumentItem | null>(null);
  const [selectedMarkdown, setSelectedMarkdown] = useState('');
  const [activeWorkbenchStep, setActiveWorkbenchStep] = useState<WorkbenchStepKey>('parse');
  const [isCursorParseRunning, setIsCursorParseRunning] = useState(false);
  const [isKimiParseRunning, setIsKimiParseRunning] = useState(false);
  const [isCursorCompareRunning, setIsCursorCompareRunning] = useState(false);
  const [isKimiCompareRunning, setIsKimiCompareRunning] = useState(false);
  const [isCursorExtractRunning, setIsCursorExtractRunning] = useState(false);
  const [isKimiExtractRunning, setIsKimiExtractRunning] = useState(false);
  const [cursorParseResult, setCursorParseResult] = useState('');
  const [kimiParseResult, setKimiParseResult] = useState('');
  const [cursorCompareResult, setCursorCompareResult] = useState('');
  const [kimiCompareResult, setKimiCompareResult] = useState('');
  const [cursorExtractResult, setCursorExtractResult] = useState('');
  const [kimiExtractResult, setKimiExtractResult] = useState('');
  const [selectedWorkbenchInputs, setSelectedWorkbenchInputs] = useState<Record<WorkbenchStepKey, string[]>>({
    parse: ['preprocessed-markdown'],
    compare: ['parse-latest'],
    extract: ['compare-latest'],
    graph: ['extract-latest'],
  });

  // WebSocket Connection
  useEffect(() => {
    if (!currentProductLineId) return;

    const token = localStorage.getItem('token');
    const socket: Socket = io({
      auth: { token },
    });

    socket.on('connect', () => {
      socket.emit('subscribe:productLine', currentProductLineId);
    });

    socket.on('documentStatusUpdate', () => {
      // Whenever a document's status changes, refetch the list to get latest states
      fetchDocuments(currentProductLineId);
      
      // If the currently edited/viewed document is the one updated, we might want to refresh details
      // But for the list view, fetching documents is enough
    });

    socket.on('aiTaskProgress', () => {
       fetchDocuments(currentProductLineId);
    });

    return () => {
      socket.disconnect();
    };
  }, [currentProductLineId]);

  const fetchProductLines = async () => {
    try {
      const token = localStorage.getItem('token');
      const res = await axios.get('/api/product-lines', { headers: { Authorization: `Bearer ${token}` } });
      if (res.data.success && res.data.data.length > 0) {
        setProductLines(res.data.data);
        if (!currentProductLineId) {
          setCurrentProductLineId(res.data.data[0].id);
        }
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

  const fetchDocuments = async (plId: string) => {
    if (!plId) return;
    try {
      const token = localStorage.getItem('token');
      const res = await axios.get('/api/documents', { 
        headers: { Authorization: `Bearer ${token}` },
        params: { productLineId: plId, pageSize: 100 }
      });
      if (res.data.success) {
        setDocuments(res.data.data.items || res.data.data);
      }
    } catch (err) {
      console.error(err);
    }
  };

  useEffect(() => {
    const userStr = localStorage.getItem('user');
    if (!userStr) {
      navigate('/login');
    } else {
      fetchProductLines();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [navigate]);

  useEffect(() => {
    if (currentProductLineId) {
      fetchProductLineDetail(currentProductLineId);
      fetchDocuments(currentProductLineId);
    }
  }, [currentProductLineId]);

  useEffect(() => {
    // Check local storage or route state to see if we should auto-open upload modal
    const shouldOpenUpload = localStorage.getItem('autoOpenUpload') === 'true';
    if (shouldOpenUpload) {
      setIsUploadModalOpen(true);
      localStorage.removeItem('autoOpenUpload');
    }
  }, []);

  const handleDeleteDocument = async () => {
    if (!selectedDoc) return;
    setIsDeletingDoc(true);
    try {
      const token = localStorage.getItem('token');
      await axios.delete(`/api/documents/${selectedDoc.id}`, { headers: { Authorization: `Bearer ${token}` } });
      toast.success('删除成功');
      fetchDocuments(currentProductLineId);
      setIsDeleteModalOpen(false);
      setSelectedDoc(null);
    } catch (err: unknown) {
      if (axios.isAxiosError(err)) {
        toast.error(err.response?.data?.message || '删除失败');
      } else {
        toast.error('删除失败');
      }
    } finally {
      setIsDeletingDoc(false);
    }
  };

  const formatDate = (dateStr: string) => {
    const d = new Date(dateStr);
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    const hh = String(d.getHours()).padStart(2, '0');
    const min = String(d.getMinutes()).padStart(2, '0');
    return `${mm}-${dd} ${hh}:${min}`;
  };

  // Convert HTML back to markdown-like for editing/displaying
  // 现已废弃，直接使用 HTML
  // const getDisplayText = (html: string) => {
  //   if (!html) return '';
  //   return html.replace(/<br\s*\/?>/gi, '\n').replace(/<\/?[^>]+(>|$)/g, '');
  // };

  const getStepProgress = (doc: DocumentItem) => {
    if (doc.preprocessStatus === 'processing' || doc.status === 'preprocessing') return '预处理中';
    if (doc.preprocessStatus === 'completed' && doc.status === 'waiting_ai') return '待执行 AI 处理';
    if (doc.preprocessStatus === 'failed') return '预处理失败';
    if (!doc.aiTasks || doc.aiTasks.length === 0) return '等待中';
    
    const stepNames: Record<string, string> = {
      'parse': '解析文档',
      'compare': '比对冲突',
      'merge': '合并基线',
      'extract': '提取结果'
    };
    
    // Find the current active or failed task
    const latestTask = doc.aiTasks[doc.aiTasks.length - 1];
    const stepName = stepNames[latestTask.type] || '处理';
    
    if (latestTask.status === 'failed') {
      return `${stepName}失败`;
    }
    
    if (latestTask.status === 'success') {
      const stepOrder = ['parse', 'compare', 'merge', 'extract'];
      const currentIndex = stepOrder.indexOf(latestTask.type);
      if (currentIndex >= 0 && currentIndex < stepOrder.length - 1) {
        return `等待${stepNames[stepOrder[currentIndex + 1]]}`;
      }
      return '完成中';
    }
    
    return `${stepName}中`;
  };

  const handleViewMarkdown = (doc: DocumentItem) => {
    setSelectedDoc(doc);
    setSelectedMarkdown(doc.preprocessedMarkdown || '');
    setIsMarkdownModalOpen(true);
  };

  const handleStartAiProcessing = async (doc: DocumentItem) => {
    try {
      const token = localStorage.getItem('token');
      await axios.post(`/api/documents/${doc.id}/start-ai-processing`, {}, {
        headers: { Authorization: `Bearer ${token}` }
      });
      toast.success('已开始 AI 处理');
      fetchDocuments(currentProductLineId);
    } catch (err: unknown) {
      if (axios.isAxiosError(err)) {
        toast.error(err.response?.data?.message || err.response?.data?.error || '启动 AI 处理失败');
      } else {
        toast.error('启动 AI 处理失败');
      }
    }
  };

  const handleOpenWorkbench = (doc: DocumentItem, step: WorkbenchStepKey = 'parse') => {
    if (doc.preprocessStatus !== 'completed' || !doc.preprocessedMarkdown?.trim()) {
      const message = doc.preprocessStatus === 'failed'
        ? '文档预处理失败，需重新预处理或重新上传后才能进入处理步骤'
        : '文档预处理完成后才能进入历史文档处理工作台';
      toast.error(message);
      return;
    }
    setSelectedDoc(doc);
    setActiveWorkbenchStep(step);
    setCursorParseResult('');
    setKimiParseResult('');
    setCursorCompareResult('');
    setKimiCompareResult('');
    setCursorExtractResult('');
    setKimiExtractResult('');
    setIsWorkbenchOpen(true);
  };

  const getLatestTask = (doc: DocumentItem | null, taskType?: string) => {
    if (!doc || !taskType) return null;
    return [...(doc.aiTasks || [])].reverse().find(task => task.type === taskType) || null;
  };

  const getWorkbenchStepStatus = (doc: DocumentItem | null, step: typeof WORKBENCH_STEPS[number]) => {
    if (!doc) return 'pending';
    const task = getLatestTask(doc, step.taskType);
    if (!task) return 'pending';
    if (task.status === 'success') return 'success';
    if (task.status === 'failed') return 'failed';
    if (task.status === 'running' || task.status === 'retrying') return 'running';
    return 'pending';
  };

  const getStatusText = (status: string) => {
    if (status === 'success') return '已完成';
    if (status === 'running') return '执行中';
    if (status === 'failed') return '失败';
    return '未执行';
  };

  const getStatusClassName = (status: string) => {
    if (status === 'success') return styles.stepStatusSuccess;
    if (status === 'running') return styles.stepStatusRunning;
    if (status === 'failed') return styles.stepStatusFailed;
    return styles.stepStatusPending;
  };

  const stringifyResult = (value: unknown) => {
    if (value === undefined || value === null || value === '') return '';
    if (typeof value === 'string') {
      try {
        return JSON.stringify(JSON.parse(value), null, 2);
      } catch {
        return value;
      }
    }
    return JSON.stringify(value, null, 2);
  };

  const getWorkbenchArtifacts = (doc: DocumentItem | null) => {
    if (!doc) return [];
    const artifacts = [];

    if (doc.preprocessedMarkdown) {
      artifacts.push({
        id: 'preprocessed-markdown',
        label: '标准 Markdown',
        source: doc.fileName.toLowerCase().endsWith('.md') ? '原始 Markdown' : '系统预处理',
        preview: doc.preprocessedMarkdown.slice(0, 180),
        fullContent: doc.preprocessedMarkdown,
      });
    }

    if (currentPlData?.currentMergedContent) {
      artifacts.push({
        id: 'current-baseline',
        label: '当前基线',
        source: '基线',
        preview: currentPlData.currentMergedContent.replace(/<[^>]+>/g, '').slice(0, 180),
        fullContent: currentPlData.currentMergedContent,
      });
    }

    (doc.aiTasks || []).forEach((task, index) => {
      const resultText = stringifyResult(task.result) || task.error || '';
      let provider = '';
      try {
        const parsed = typeof task.result === 'string' ? JSON.parse(task.result) : task.result;
        provider = typeof parsed?.provider === 'string' ? parsed.provider : '';
      } catch {
        provider = '';
      }
      const providerLabel = provider === 'cursor'
        ? 'Cursor SDK'
        : provider === 'kimi'
          ? 'Kimi'
          : '';
      artifacts.push({
        id: `${task.type}-${task.id}`,
        label: providerLabel ? `${providerLabel} ${task.type} 结果` : `${task.type} 第 ${index + 1} 次执行`,
        source: `AI ${task.status}`,
        preview: resultText ? resultText.slice(0, 180) : '当前接口未返回该步骤完整结果',
        fullContent: resultText || '当前文档列表接口只返回任务状态，完整结果将在后续后端执行记录能力中补齐。',
      });
    });

    return artifacts;
  };

  const getDefaultArtifactIdForStep = (stepKey: WorkbenchStepKey) => {
    if (stepKey === 'parse') return 'preprocessed-markdown';
    if (stepKey === 'compare') return 'parse-latest';
    if (stepKey === 'extract') return 'compare-latest';
    return 'extract-latest';
  };

  const buildParseInputsPayload = (selectedInputs: ReturnType<typeof getWorkbenchArtifacts>) => (
    selectedInputs
      .map(input => ({
        id: input.id,
        label: input.label,
        source: input.source,
        content: input.fullContent,
      }))
      .filter(input => input.content?.trim())
  );

  const appendWorkbenchTaskToSelectedDoc = (task: AiTask | undefined) => {
    if (!task) return;
    setSelectedDoc(prev => {
      if (!prev) return prev;
      return {
        ...prev,
        aiTasks: [...(prev.aiTasks || []), task],
      };
    });
  };

  const handleRunParseWithCursor = async (doc: DocumentItem, selectedInputs: ReturnType<typeof getWorkbenchArtifacts>) => {
    const usableInputs = buildParseInputsPayload(selectedInputs);
    if (usableInputs.length === 0) {
      toast.error('请先选择至少一个有内容的输入产物');
      return;
    }

    setIsCursorParseRunning(true);
    setCursorParseResult('');
    const loadingToastId = toast.loading('正在通过 Cursor SDK 执行文档解析...');
    try {
      const token = localStorage.getItem('token');
      const res = await axios.post(
        `/api/documents/${doc.id}/workbench/parse-with-cursor`,
        { inputs: usableInputs },
        { headers: { Authorization: `Bearer ${token}` } },
      );
      const result = res.data?.data?.result || '';
      setCursorParseResult(result || 'Cursor SDK 未返回文本结果');
      appendWorkbenchTaskToSelectedDoc(res.data?.data?.task);
      fetchDocuments(currentProductLineId);
      toast.success('Cursor SDK 文档解析完成', { id: loadingToastId });
    } catch (err: unknown) {
      if (axios.isAxiosError(err)) {
        toast.error(err.response?.data?.message || err.response?.data?.error || 'Cursor SDK 文档解析失败', { id: loadingToastId });
      } else {
        toast.error('Cursor SDK 文档解析失败', { id: loadingToastId });
      }
    } finally {
      setIsCursorParseRunning(false);
    }
  };

  const handleRunParseWithKimi = async (doc: DocumentItem, selectedInputs: ReturnType<typeof getWorkbenchArtifacts>) => {
    const usableInputs = buildParseInputsPayload(selectedInputs);
    if (usableInputs.length === 0) {
      toast.error('请先选择至少一个有内容的输入产物');
      return;
    }

    setIsKimiParseRunning(true);
    setKimiParseResult('');
    const loadingToastId = toast.loading('正在通过原有 Kimi 路径执行文档解析...');
    try {
      const token = localStorage.getItem('token');
      const res = await axios.post(
        `/api/documents/${doc.id}/workbench/parse-with-kimi`,
        { inputs: usableInputs },
        { headers: { Authorization: `Bearer ${token}` } },
      );
      const result = res.data?.data?.result || '';
      setKimiParseResult(result || 'Kimi 未返回文本结果');
      appendWorkbenchTaskToSelectedDoc(res.data?.data?.task);
      fetchDocuments(currentProductLineId);
      toast.success('Kimi 文档解析完成', { id: loadingToastId });
    } catch (err: unknown) {
      if (axios.isAxiosError(err)) {
        toast.error(err.response?.data?.message || err.response?.data?.error || 'Kimi 文档解析失败', { id: loadingToastId });
      } else {
        toast.error('Kimi 文档解析失败', { id: loadingToastId });
      }
    } finally {
      setIsKimiParseRunning(false);
    }
  };

  const handleRunCompareWithCursor = async (doc: DocumentItem, selectedInputs: ReturnType<typeof getWorkbenchArtifacts>) => {
    const usableInputs = buildParseInputsPayload(selectedInputs);
    if (usableInputs.length === 0) {
      toast.error('请先选择至少一个有内容的输入产物');
      return;
    }

    setIsCursorCompareRunning(true);
    setCursorCompareResult('');
    const loadingToastId = toast.loading('正在通过 Cursor SDK 执行文档比对...');
    try {
      const token = localStorage.getItem('token');
      const res = await axios.post(
        `/api/documents/${doc.id}/workbench/compare-with-cursor`,
        { inputs: usableInputs },
        { headers: { Authorization: `Bearer ${token}` } },
      );
      const result = res.data?.data?.result || '';
      setCursorCompareResult(result || 'Cursor SDK 未返回文本结果');
      appendWorkbenchTaskToSelectedDoc(res.data?.data?.task);
      fetchDocuments(currentProductLineId);
      toast.success('Cursor SDK 文档比对完成', { id: loadingToastId });
    } catch (err: unknown) {
      if (axios.isAxiosError(err)) {
        toast.error(err.response?.data?.message || err.response?.data?.error || 'Cursor SDK 文档比对失败', { id: loadingToastId });
      } else {
        toast.error('Cursor SDK 文档比对失败', { id: loadingToastId });
      }
    } finally {
      setIsCursorCompareRunning(false);
    }
  };

  const handleRunCompareWithKimi = async (doc: DocumentItem, selectedInputs: ReturnType<typeof getWorkbenchArtifacts>) => {
    const usableInputs = buildParseInputsPayload(selectedInputs);
    if (usableInputs.length === 0) {
      toast.error('请先选择至少一个有内容的输入产物');
      return;
    }

    setIsKimiCompareRunning(true);
    setKimiCompareResult('');
    const loadingToastId = toast.loading('正在通过原有 Kimi 路径执行文档比对...');
    try {
      const token = localStorage.getItem('token');
      const res = await axios.post(
        `/api/documents/${doc.id}/workbench/compare-with-kimi`,
        { inputs: usableInputs },
        { headers: { Authorization: `Bearer ${token}` } },
      );
      const result = res.data?.data?.result || '';
      setKimiCompareResult(result || 'Kimi 未返回文本结果');
      appendWorkbenchTaskToSelectedDoc(res.data?.data?.task);
      fetchDocuments(currentProductLineId);
      toast.success('Kimi 文档比对完成', { id: loadingToastId });
    } catch (err: unknown) {
      if (axios.isAxiosError(err)) {
        toast.error(err.response?.data?.message || err.response?.data?.error || 'Kimi 文档比对失败', { id: loadingToastId });
      } else {
        toast.error('Kimi 文档比对失败', { id: loadingToastId });
      }
    } finally {
      setIsKimiCompareRunning(false);
    }
  };

  const handleRunExtractWithCursor = async (doc: DocumentItem, selectedInputs: ReturnType<typeof getWorkbenchArtifacts>) => {
    const usableInputs = buildParseInputsPayload(selectedInputs);
    if (usableInputs.length === 0) {
      toast.error('请先选择至少一个有内容的输入产物');
      return;
    }

    setIsCursorExtractRunning(true);
    setCursorExtractResult('');
    const loadingToastId = toast.loading('正在通过 Cursor SDK 执行功能提取...');
    try {
      const token = localStorage.getItem('token');
      const res = await axios.post(
        `/api/documents/${doc.id}/workbench/extract-with-cursor`,
        { inputs: usableInputs },
        { headers: { Authorization: `Bearer ${token}` } },
      );
      const result = res.data?.data?.result || '';
      setCursorExtractResult(result || 'Cursor SDK 未返回文本结果');
      appendWorkbenchTaskToSelectedDoc(res.data?.data?.task);
      fetchDocuments(currentProductLineId);
      toast.success('Cursor SDK 功能提取完成', { id: loadingToastId });
    } catch (err: unknown) {
      if (axios.isAxiosError(err)) {
        toast.error(err.response?.data?.message || err.response?.data?.error || 'Cursor SDK 功能提取失败', { id: loadingToastId });
      } else {
        toast.error('Cursor SDK 功能提取失败', { id: loadingToastId });
      }
    } finally {
      setIsCursorExtractRunning(false);
    }
  };

  const handleRunExtractWithKimi = async (doc: DocumentItem, selectedInputs: ReturnType<typeof getWorkbenchArtifacts>) => {
    const usableInputs = buildParseInputsPayload(selectedInputs);
    if (usableInputs.length === 0) {
      toast.error('请先选择至少一个有内容的输入产物');
      return;
    }

    setIsKimiExtractRunning(true);
    setKimiExtractResult('');
    const loadingToastId = toast.loading('正在通过原有 Kimi 路径执行功能提取...');
    try {
      const token = localStorage.getItem('token');
      const res = await axios.post(
        `/api/documents/${doc.id}/workbench/extract-with-kimi`,
        { inputs: usableInputs },
        { headers: { Authorization: `Bearer ${token}` } },
      );
      const result = res.data?.data?.result || '';
      setKimiExtractResult(result || 'Kimi 未返回文本结果');
      appendWorkbenchTaskToSelectedDoc(res.data?.data?.task);
      fetchDocuments(currentProductLineId);
      toast.success('Kimi 功能提取完成', { id: loadingToastId });
    } catch (err: unknown) {
      if (axios.isAxiosError(err)) {
        toast.error(err.response?.data?.message || err.response?.data?.error || 'Kimi 功能提取失败', { id: loadingToastId });
      } else {
        toast.error('Kimi 功能提取失败', { id: loadingToastId });
      }
    } finally {
      setIsKimiExtractRunning(false);
    }
  };

  const getAvailableInputsForStep = (doc: DocumentItem | null, stepKey: WorkbenchStepKey) => {
    const artifacts = getWorkbenchArtifacts(doc);
    const parseResult = stringifyResult(getLatestTask(doc, 'parse')?.result);
    const compareResult = stringifyResult(getLatestTask(doc, 'compare')?.result);
    const extractResult = stringifyResult(getLatestTask(doc, 'extract')?.result);
    const virtualInputs = [
      { id: 'parse-latest', label: '最近一次文档解析结果', source: '步骤产物', preview: parseResult ? parseResult.slice(0, 180) : '暂无已保存的解析结果', fullContent: parseResult },
      { id: 'compare-latest', label: '最近一次文档比对结果', source: '步骤产物', preview: compareResult ? compareResult.slice(0, 180) : '暂无已保存的比对结果', fullContent: compareResult },
      { id: 'extract-latest', label: '最近一次功能提取结果', source: '步骤产物', preview: extractResult ? extractResult.slice(0, 180) : '暂无已保存的提取结果', fullContent: extractResult },
    ];
    if (stepKey === 'parse') return artifacts.filter(item => item.id === 'preprocessed-markdown');
    if (stepKey === 'compare') return [...artifacts, virtualInputs[0]];
    if (stepKey === 'extract') return [...artifacts, virtualInputs[0], virtualInputs[1]];
    return [...artifacts, ...virtualInputs];
  };

  const handleRetryStep = async (docId: string, step: string) => {
    try {
      const token = localStorage.getItem('token');
      await axios.post(`/api/documents/${docId}/steps/${step}/retry`, {}, { 
        headers: { Authorization: `Bearer ${token}` } 
      });
      toast.success('已触发重试');
      fetchDocuments(currentProductLineId);
    } catch (err: unknown) {
      if (axios.isAxiosError(err)) {
        toast.error(err.response?.data?.message || '重试失败');
      } else {
        toast.error('重试失败');
      }
    }
  };

  return (
    <div className={styles.layout4}>
      <Sidebar />
      
      <div className={styles.iterations7}>
        <div className={styles.container8}>
          <div className={styles.container7}>
            <div className={styles.heading1}>
              <p className={styles.text7}>历史文档处理</p>
            </div>
            <div className={styles.paragraph}>
              <p className={styles.text8}>
                处理历史需求文档并与当前基线比对，识别冲突和差异，沉淀可复用功能知识。
              </p>
            </div>
          </div>
          <div className={styles.button2} onClick={() => setIsUploadModalOpen(true)}>
            <img src={iconUpload} className={styles.icon5} alt="Upload" />
            <p className={styles.text9}>上传历史文档</p>
          </div>
        </div>

        <div className={styles.container10}>
          {productLines.map(pl => (
            <div 
              key={pl.id}
              className={styles.button3} 
              onClick={() => setCurrentProductLineId(pl.id)}
            >
              <p className={currentProductLineId === pl.id ? styles.text10 : styles.text11}>
                {pl.name}
              </p>
              {currentProductLineId === pl.id && <div className={styles.container9} />}
            </div>
          ))}
        </div>

        <div className={styles.container18}>
          <div className={styles.card2}>
            <div className={styles.heading22}>
              <img src={iconList} className={styles.icon2} alt="List" />
              <p className={styles.text17}>文档上传记录</p>
            </div>
            
            <div className={styles.iterations6}>
              <div className={styles.table}>
                <div className={styles.tableRow}>
                  <p>文档名称</p>
                  <p>项目与JIRA</p>
                  <p>核心内容</p>
                  <p>状态</p>
                  <p>操作时间</p>
                  <p className={styles.text22}>操作</p>
                </div>
                
                <div className={styles.tableBody}>
                  {documents.length > 0 ? documents.map(doc => (
                    <div key={doc.id} className={styles.tableRowData}>
                      <div className={styles.col}>
                        <div className={styles.colDoc}>
                          <div className={styles.iconBox}>
                            <img src={iconDoc} alt="Doc" />
                          </div>
                          <div className={styles.docInfo}>
                            <span className={styles.docName} title={doc.fileName}>{doc.fileName}</span>
                            <span className={styles.docSub}>历史文档</span>
                          </div>
                        </div>
                      </div>
                      <div className={styles.col}>
                        <div className={styles.colProj}>
                          <span className={styles.projName}>{doc.projectName || '-'}</span>
                          <span className={styles.jira}>{doc.jiraNumbers?.join(', ') || '-'}</span>
                        </div>
                      </div>
                      <div className={styles.col}>
                        <span className={styles.colContent} title={doc.summary || ''}>{doc.summary || '-'}</span>
                      </div>
                      <div className={styles.col}>
                        <div className={styles.colStatus}>
                          {doc.status === 'conflict' && (
                            <div className={styles.badgeConflict}>
                              <img src={iconConflict} alt="Conflict" />
                              <span>有冲突</span>
                            </div>
                          )}
                          {doc.status === 'success' && (
                            <div className={styles.badgeMerged}>
                              <img src={iconMerged} alt="Merged" />
                              <span>已合并</span>
                            </div>
                          )}
                          {doc.status === 'waiting_ai' && (
                            <div className={styles.badgeProcessing} title="预处理完成，等待手动触发 AI 处理">
                              <span>待执行 AI 处理</span>
                            </div>
                          )}
                          {(doc.status === 'processing' || doc.status === 'waiting' || doc.status === 'preprocessing') && (
                            <div className={styles.badgeProcessing} title={getStepProgress(doc)}>
                              <span>{getStepProgress(doc)}</span>
                            </div>
                          )}
                          {doc.status === 'failed' && (
                            <div className={styles.badgeConflict} title={getStepProgress(doc)}>
                              <span>{getStepProgress(doc)}</span>
                            </div>
                          )}
                        </div>
                      </div>
                      <div className={styles.col}>
                        <span className={styles.colTime}>{formatDate(doc.createdAt)}</span>
                      </div>
                      <div className={styles.col}>
                        <div className={styles.colActions}>
                          <div className={styles.actionBtn} title="处理工作台" onClick={() => handleOpenWorkbench(doc)}>
                            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#4f39f6" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M4 5h16"/><path d="M4 12h10"/><path d="M4 19h16"/><path d="M18 9l3 3-3 3"/></svg>
                          </div>
                          {doc.preprocessedMarkdown && (
                            <div className={styles.actionBtn} title="查看 Markdown" onClick={() => handleViewMarkdown(doc)}>
                              <img src={iconViewList} alt="View Markdown" />
                            </div>
                          )}
                          {doc.status === 'waiting_ai' && (
                            <div className={styles.actionBtn} title="开始 AI 处理" onClick={() => handleStartAiProcessing(doc)}>
                              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#2563eb" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M5 3l14 9-14 9V3z"/></svg>
                            </div>
                          )}
                          {doc.status === 'conflict' && (
                            <>
                              <div className={styles.actionBtn} onClick={() => {
                                setSelectedDoc(doc);
                                setIsEditModalOpen(true);
                              }}>
                                <img src={iconEditList} alt="Edit" />
                              </div>
                              <div className={styles.actionBtn} onClick={() => {
                                setSelectedDoc(doc);
                                setIsDeleteModalOpen(true);
                              }}>
                                <img src={iconDeleteList} alt="Delete" />
                              </div>
                            </>
                          )}
                          {doc.status === 'success' && (
                            <div className={styles.actionBtn} onClick={() => {
                              setSelectedDoc(doc);
                              setIsViewModalOpen(true);
                            }}>
                              <img src={iconViewList} alt="View" />
                            </div>
                          )}
                          {(doc.status === 'processing' || doc.status === 'waiting' || doc.status === 'preprocessing' || doc.status === 'waiting_ai' || doc.status === 'failed' || doc.status === 'graph_processing' || doc.status === 'graph_failed') && (
                            <>
                              {(doc.status === 'failed' || doc.status === 'graph_failed') && doc.aiTasks && doc.aiTasks.length > 0 && (
                                <div className={styles.actionBtn} title="重试失败步骤" onClick={() => handleRetryStep(doc.id, doc.aiTasks![doc.aiTasks!.length - 1].type)}>
                                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#62748e" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M21.5 2v6h-6M21.34 15.57a10 10 0 1 1-.22-10.27l-5.12 5.12"/></svg>
                                </div>
                              )}
                              <div className={styles.actionBtn} onClick={() => {
                                setSelectedDoc(doc);
                                setIsEditModalOpen(true);
                              }}>
                                <img src={iconEditList} alt="Edit" />
                              </div>
                              {/* 不允许在 graph 阶段删除文档，因为前置内容已经合并入基线 */}
                              {doc.status !== 'graph_processing' && doc.status !== 'graph_failed' && (
                                <div className={styles.actionBtn} onClick={() => {
                                  setSelectedDoc(doc);
                                  setIsDeleteModalOpen(true);
                                }}>
                                  <img src={iconDeleteList} alt="Delete" />
                                </div>
                              )}
                            </>
                          )}
                        </div>
                      </div>
                    </div>
                  )) : (
                    <div className={styles.emptyList} style={{ gridColumn: '1 / -1', height: '400px' }}>
                      <div className={styles.iconBox}>
                        <img src={iconEmptyList} alt="Empty" />
                      </div>
                      <p>暂无上传记录</p>
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      <ViewDocumentModal 
        isOpen={isViewModalOpen}
        onClose={() => {
          setIsViewModalOpen(false);
          setSelectedDoc(null);
        }}
        document={selectedDoc}
        productLineName={currentPlData?.name}
      />
      
      <EditDocumentModal 
        isOpen={isEditModalOpen}
        onClose={() => {
          setIsEditModalOpen(false);
          setSelectedDoc(null);
        }}
        onSuccess={() => {
          fetchDocuments(currentProductLineId);
        }}
        document={selectedDoc}
        productLineName={currentPlData?.name}
      />

      <UploadDocumentModal 
        isOpen={isUploadModalOpen}
        onClose={() => setIsUploadModalOpen(false)}
        onSuccess={() => fetchDocuments(currentProductLineId)}
        productLines={productLines}
        currentProductLineId={currentProductLineId}
      />
      <DeleteDocumentModal
        isOpen={isDeleteModalOpen}
        onClose={() => {
          if (isDeletingDoc) return;
          setIsDeleteModalOpen(false);
          setSelectedDoc(null);
        }}
        onConfirm={handleDeleteDocument}
        isDeleting={isDeletingDoc}
      />
      {isMarkdownModalOpen && selectedDoc && (
        <div className={styles.fullScreenModalOverlay}>
          <div className={styles.fullScreenModalContent}>
            <div className={styles.modalHeader}>
              <div className={styles.modalTitle}>
                <img src={iconViewList} alt="Markdown" style={{ width: 24, height: 24, marginRight: 8 }} />
                <h3>查看预处理 Markdown</h3>
              </div>
              <div className={styles.modalActions}>
                <button
                  className={styles.btnCancel}
                  onClick={() => {
                    setIsMarkdownModalOpen(false);
                    setSelectedMarkdown('');
                    setSelectedDoc(null);
                  }}
                >
                  关闭
                </button>
              </div>
            </div>
            <pre style={{ margin: 0, padding: 24, height: 'calc(100vh - 150px)', overflow: 'auto', whiteSpace: 'pre-wrap', wordBreak: 'break-word', background: '#f8fafc', color: '#0f172a', fontSize: 13, lineHeight: 1.7 }}>
              {selectedMarkdown || '暂无 Markdown 内容'}
            </pre>
          </div>
        </div>
      )}
      {isWorkbenchOpen && selectedDoc && (
        <div className={styles.workbenchOverlay} onClick={() => setIsWorkbenchOpen(false)}>
          <div className={styles.workbenchPanel} onClick={e => e.stopPropagation()}>
            <div className={styles.workbenchHeader}>
              <div>
                <p className={styles.workbenchEyebrow}>历史文档处理工作台</p>
                <h3>{selectedDoc.fileName}</h3>
                <p className={styles.workbenchSub}>
                  当前阶段呈现处理步骤、输入来源和可观测结果；可独立执行关键处理动作。
                </p>
              </div>
              <button
                type="button"
                className={styles.workbenchClose}
                onClick={() => setIsWorkbenchOpen(false)}
              >
                关闭
              </button>
            </div>

            <div className={styles.workbenchBody}>
              <div className={styles.workbenchSteps}>
                <div className={styles.workbenchDocCard}>
                  <div className={styles.workbenchDocTitle}>文档上下文</div>
                  <div className={styles.workbenchDocMeta}>项目：{selectedDoc.projectName || '-'}</div>
                  <div className={styles.workbenchDocMeta}>JIRA：{selectedDoc.jiraNumbers?.join(', ') || '-'}</div>
                  <div className={styles.workbenchDocMeta}>状态：{getStepProgress(selectedDoc)}</div>
                </div>

                {WORKBENCH_STEPS.map((step, index) => {
                  const status = getWorkbenchStepStatus(selectedDoc, step);
                  return (
                    <button
                      key={step.key}
                      type="button"
                      className={`${styles.workbenchStepCard} ${activeWorkbenchStep === step.key ? styles.workbenchStepActive : ''}`}
                      onClick={() => setActiveWorkbenchStep(step.key)}
                    >
                      <span className={styles.stepIndex}>{index + 1}</span>
                      <span className={styles.stepMain}>
                        <strong>{step.title}</strong>
                        <small>{step.desc}</small>
                      </span>
                      <span className={`${styles.stepStatus} ${getStatusClassName(status)}`}>{getStatusText(status)}</span>
                    </button>
                  );
                })}
              </div>

              <div className={styles.workbenchDetail}>
                {(() => {
                  const activeStep = WORKBENCH_STEPS.find(step => step.key === activeWorkbenchStep) || WORKBENCH_STEPS[0];
                  const status = getWorkbenchStepStatus(selectedDoc, activeStep);
                  const inputs = getAvailableInputsForStep(selectedDoc, activeStep.key);
                  const selectedInputIds = selectedWorkbenchInputs[activeStep.key]?.length
                    ? selectedWorkbenchInputs[activeStep.key]
                    : [getDefaultArtifactIdForStep(activeStep.key)];
                  const selectedInputs = inputs.filter(item => selectedInputIds.includes(item.id));
                  const task = getLatestTask(selectedDoc, activeStep.taskType);
                  const taskResult = stringifyResult(task?.result) || task?.error || '';
                  const directArtifact = activeStep.key === 'parse'
                    ? (cursorParseResult || kimiParseResult || taskResult)
                    : activeStep.key === 'compare'
                      ? (cursorCompareResult || kimiCompareResult || taskResult)
                      : activeStep.key === 'extract'
                        ? (cursorExtractResult || kimiExtractResult || taskResult)
                        : taskResult;
                  const combinedPreview = selectedInputs.length > 0
                    ? selectedInputs.map((input, index) => `${index + 1}. ${input.label}（${input.source}）\n${input.preview || '暂无预览'}`).join('\n\n')
                    : '该步骤暂未找到可选择的输入产物。';
                  const selectedInputCharCount = selectedInputs.reduce((sum, input) => sum + (input.fullContent?.length || 0), 0);
                  const selectedInputSourceText = selectedInputs.length > 0
                    ? selectedInputs.map(input => `${input.label}（${input.source}）`).join('、')
                    : '无';

                  return (
                    <>
                      <div className={styles.workbenchSectionHeader}>
                        <div>
                          <p className={styles.workbenchEyebrow}>当前步骤</p>
                          <h4>{activeStep.title}</h4>
                          <p>{activeStep.desc}</p>
                        </div>
                        <span className={`${styles.stepStatus} ${getStatusClassName(status)}`}>{getStatusText(status)}</span>
                      </div>

                      <div className={styles.workbenchGrid}>
                        <div className={styles.workbenchBlock}>
                          <div className={styles.blockTitle}>输入来源选择</div>
                          <select
                            multiple
                            value={selectedInputIds}
                            onChange={event => {
                              const values = Array.from(event.target.selectedOptions).map(option => option.value);
                              setSelectedWorkbenchInputs(prev => ({
                                ...prev,
                                [activeStep.key]: values.length > 0 ? values : [getDefaultArtifactIdForStep(activeStep.key)],
                              }));
                            }}
                          >
                            {inputs.map(input => (
                              <option key={input.id} value={input.id}>
                                {input.label}
                              </option>
                            ))}
                          </select>
                          <div className={styles.inputPreview}>
                            <strong>已组合 {selectedInputs.length} 个输入产物</strong>
                            <span>实际发送字符数：{selectedInputCharCount.toLocaleString()}</span>
                            <span>输入来源：{selectedInputSourceText}</span>
                            <p>{combinedPreview}</p>
                          </div>
                        </div>

                        <div className={styles.workbenchBlock}>
                          <div className={styles.blockTitle}>执行动作</div>
                          {activeStep.key === 'parse' && (
                            <div className={styles.parseActionGroup}>
                              <button
                                type="button"
                                className={styles.primaryRunButton}
                                onClick={() => handleRunParseWithCursor(selectedDoc, selectedInputs)}
                                disabled={isCursorParseRunning || isKimiParseRunning}
                              >
                                {isCursorParseRunning ? 'Cursor SDK 解析中...' : '用 Cursor SDK 执行文档解析'}
                              </button>
                              <button
                                type="button"
                                className={styles.secondaryRunButton}
                                onClick={() => handleRunParseWithKimi(selectedDoc, selectedInputs)}
                                disabled={isCursorParseRunning || isKimiParseRunning}
                              >
                                {isKimiParseRunning ? 'Kimi 解析中...' : '用原有 Kimi 路径解析'}
                              </button>
                            </div>
                          )}
                          {activeStep.key === 'compare' && (
                            <div className={styles.parseActionGroup}>
                              <button
                                type="button"
                                className={styles.primaryRunButton}
                                onClick={() => handleRunCompareWithCursor(selectedDoc, selectedInputs)}
                                disabled={isCursorCompareRunning || isKimiCompareRunning}
                              >
                                {isCursorCompareRunning ? 'Cursor SDK 比对中...' : '用 Cursor SDK 执行文档比对'}
                              </button>
                              <button
                                type="button"
                                className={styles.secondaryRunButton}
                                onClick={() => handleRunCompareWithKimi(selectedDoc, selectedInputs)}
                                disabled={isCursorCompareRunning || isKimiCompareRunning}
                              >
                                {isKimiCompareRunning ? 'Kimi 比对中...' : '用原有 Kimi 路径比对'}
                              </button>
                            </div>
                          )}
                          {activeStep.key === 'extract' && (
                            <div className={styles.parseActionGroup}>
                              <button
                                type="button"
                                className={styles.primaryRunButton}
                                onClick={() => handleRunExtractWithCursor(selectedDoc, selectedInputs)}
                                disabled={isCursorExtractRunning || isKimiExtractRunning}
                              >
                                {isCursorExtractRunning ? 'Cursor SDK 提取中...' : '用 Cursor SDK 执行功能提取'}
                              </button>
                              <button
                                type="button"
                                className={styles.secondaryRunButton}
                                onClick={() => handleRunExtractWithKimi(selectedDoc, selectedInputs)}
                                disabled={isCursorExtractRunning || isKimiExtractRunning}
                              >
                                {isKimiExtractRunning ? 'Kimi 提取中...' : '用原有 Kimi 路径提取'}
                              </button>
                            </div>
                          )}
                          {activeStep !== undefined && !['parse', 'compare', 'extract'].includes(activeStep.key) && selectedDoc.status === 'waiting_ai' && (
                            <button type="button" className={styles.primaryRunButton} onClick={() => handleStartAiProcessing(selectedDoc)}>
                              开始原有 AI 流水线
                            </button>
                          )}
                          {!['parse', 'compare', 'extract'].includes(activeStep.key) && selectedDoc.status !== 'waiting_ai' && (
                            <button type="button" className={styles.secondaryRunButton} disabled>
                              独立执行接口待接入
                            </button>
                          )}
                          <p className={styles.actionHint}>
                            {activeStep.key === 'parse'
                              ? '两条解析链路都只做工作台试验，返回结果暂不写入正式流水线。'
                              : activeStep.key === 'compare'
                                ? '两条比对链路都会保存为版本比对步骤产物，可继续作为后续步骤输入。'
                                : activeStep.key === 'extract'
                                  ? '两条提取链路都会保存为功能提取步骤产物，可继续作为后续步骤输入。'
                                  : '当前阶段不改后端逻辑；后续会把这里替换为“只执行当前步骤”的接口。'}
                          </p>
                        </div>
                      </div>

                      {activeStep.key === 'parse' ? (
                        <div className={styles.workbenchBlock}>
                          <div className={styles.blockTitle}>解析链路对比</div>
                          <div className={styles.parseResultGrid}>
                            <div>
                              <div className={styles.resultTitle}>原有 Kimi 路径</div>
                              <pre className={styles.resultPreview}>
                                {kimiParseResult || '尚未执行 Kimi 解析。'}
                              </pre>
                            </div>
                            <div>
                              <div className={styles.resultTitle}>Cursor SDK 路径</div>
                              <pre className={styles.resultPreview}>
                                {cursorParseResult || '尚未执行 Cursor SDK 解析。'}
                              </pre>
                            </div>
                          </div>
                        </div>
                      ) : activeStep.key === 'compare' ? (
                        <div className={styles.workbenchBlock}>
                          <div className={styles.blockTitle}>版本比对链路对比</div>
                          <div className={styles.parseResultGrid}>
                            <div>
                              <div className={styles.resultTitle}>原有 Kimi 路径</div>
                              <pre className={styles.resultPreview}>
                                {kimiCompareResult || '尚未执行 Kimi 版本比对。'}
                              </pre>
                            </div>
                            <div>
                              <div className={styles.resultTitle}>Cursor SDK 路径</div>
                              <pre className={styles.resultPreview}>
                                {cursorCompareResult || '尚未执行 Cursor SDK 版本比对。'}
                              </pre>
                            </div>
                          </div>
                        </div>
                      ) : activeStep.key === 'extract' ? (
                        <div className={styles.workbenchBlock}>
                          <div className={styles.blockTitle}>功能提取链路对比</div>
                          <div className={styles.parseResultGrid}>
                            <div>
                              <div className={styles.resultTitle}>原有 Kimi 路径</div>
                              <pre className={styles.resultPreview}>
                                {kimiExtractResult || '尚未执行 Kimi 功能提取。'}
                              </pre>
                            </div>
                            <div>
                              <div className={styles.resultTitle}>Cursor SDK 路径</div>
                              <pre className={styles.resultPreview}>
                                {cursorExtractResult || '尚未执行 Cursor SDK 功能提取。'}
                              </pre>
                            </div>
                          </div>
                        </div>
                      ) : (
                        <div className={styles.workbenchBlock}>
                          <div className={styles.blockTitle}>本步骤可观测结果</div>
                          <pre className={styles.resultPreview}>
                            {directArtifact || '暂无可直接展示的结果。当前步骤如果已经执行但未展示完整结果，说明后端列表接口还没有返回该步骤产物。'}
                          </pre>
                        </div>
                      )}

                    </>
                  );
                })()}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default Iterations;
