import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import axios from 'axios';
import styles from './index.module.scss';
import Sidebar from '../../components/Sidebar';
import { toast } from 'react-hot-toast';
import { io, Socket } from 'socket.io-client';
import '@wangeditor/editor/dist/css/style.css'
import { Editor, Toolbar } from '@wangeditor/editor-for-react'
import type { IDomEditor } from '@wangeditor/editor'

// Icons
import iconBook from '../../assets/iterations/mmvuik2d-c5e73va.svg';
import iconEditBaseline from '../../assets/iterations/mmvuik2d-og1apkw.svg';
import iconUpload from '../../assets/iterations/mmvuik2d-17bcngk.svg';
import iconList from '../../assets/iterations/mmvuik2d-fpy4809.svg';
import iconDoc from '../../assets/iterations/mmvuik2d-ced4jqj.svg';
import iconConflict from '../../assets/iterations/mmvuik2d-jtoz8hc.svg';
import iconMerged from '../../assets/iterations/mmvuik2d-ms48grs.svg';
import iconEditList from '../../assets/iterations/mmvuik2d-tnaygps.svg';
import iconDeleteList from '../../assets/iterations/mmvuik2d-a0woc4g.svg';
import iconViewList from '../../assets/iterations/mmvuik2d-hy1ivlf.svg';
import iconEmptyBaseline from '../../assets/iterations/mmvuja0m-kg2qfde.svg';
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
  status: 'waiting' | 'processing' | 'conflict' | 'success' | 'failed' | 'graph_processing' | 'graph_failed';
  createdAt: string;
  aiTasks?: AiTask[];
  compareSummary?: CompareSummary | null;
}

const Iterations: React.FC = () => {
  const navigate = useNavigate();
  
  const [productLines, setProductLines] = useState<ProductLine[]>([]);
  const [currentProductLineId, setCurrentProductLineId] = useState<string>('');
  const [currentPlData, setCurrentPlData] = useState<ProductLine | null>(null);
  
  const [documents, setDocuments] = useState<DocumentItem[]>([]);
  
  // Edit mode for baseline
  const [isFullScreenEditModalOpen, setIsFullScreenEditModalOpen] = useState(false);
  const [editContent, setEditContent] = useState('');
  
  // editor instance
  const [editor, setEditor] = useState<IDomEditor | null>(null);

  // Modal state
  const [isViewModalOpen, setIsViewModalOpen] = useState(false);
  const [isEditModalOpen, setIsEditModalOpen] = useState(false);
  const [isUploadModalOpen, setIsUploadModalOpen] = useState(false);
  const [isDeleteModalOpen, setIsDeleteModalOpen] = useState(false);
  const [isDeletingDoc, setIsDeletingDoc] = useState(false);
  const [isGeneratingBaseline, setIsGeneratingBaseline] = useState(false);
  const [selectedDoc, setSelectedDoc] = useState<DocumentItem | null>(null);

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
        setEditContent(res.data.data.currentMergedContent || '');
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
      setIsFullScreenEditModalOpen(false);
    }
  }, [currentProductLineId]);

  // 及时销毁 editor
  useEffect(() => {
    return () => {
      if (editor == null) return;
      editor.destroy();
      setEditor(null);
    };
  }, [editor]);

  useEffect(() => {
    // Check local storage or route state to see if we should auto-open upload modal
    const shouldOpenUpload = localStorage.getItem('autoOpenUpload') === 'true';
    if (shouldOpenUpload) {
      setIsUploadModalOpen(true);
      localStorage.removeItem('autoOpenUpload');
    }
    // If we also need to open edit mode
    const shouldOpenEdit = localStorage.getItem('autoOpenEdit') === 'true';
    if (shouldOpenEdit) {
      setIsFullScreenEditModalOpen(true);
      localStorage.removeItem('autoOpenEdit');
    }
  }, []);

  const handleSaveBaseline = async () => {
    try {
      const token = localStorage.getItem('token');
      // 直接提交 HTML 内容，无需额外处理换行
      const finalContent = editContent;
      
      await axios.put(`/api/product-lines/${currentProductLineId}/merged-content`, {
        content: finalContent
      }, {
        headers: { Authorization: `Bearer ${token}` }
      });
      toast.success('基线文档更新成功');
      setIsFullScreenEditModalOpen(false);
      fetchProductLineDetail(currentProductLineId);
    } catch (err: unknown) {
      if (axios.isAxiosError(err)) {
        toast.error(err.response?.data?.error || '保存失败');
      } else {
        toast.error('保存失败');
      }
    }
  };

  const handleOpenEditor = () => {
    setEditContent(currentPlData?.currentMergedContent || '');
    setIsFullScreenEditModalOpen(true);
  };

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

  const handleDownloadBaseline = async () => {
    if (!currentProductLineId) return;
    try {
      const token = localStorage.getItem('token');
      const response = await axios.get(`/api/product-lines/${currentProductLineId}/download`, {
        headers: { Authorization: `Bearer ${token}` },
        responseType: 'blob'
      });

      let filename = '基准文档.html';
      const disposition = response.headers['content-disposition'];
      if (disposition && disposition.indexOf('filename=') !== -1) {
        const filenameRegex = /filename[^;=\n]*=((['"]).*?\2|[^;\n]*)/;
        const matches = filenameRegex.exec(disposition);
        if (matches != null && matches[1]) {
          filename = matches[1].replace(/['"]/g, '');
          filename = decodeURIComponent(filename);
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
      toast.error('下载基准文档失败');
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
        { headers: { Authorization: `Bearer ${token}` } }
      );

      if (response.data.success) {
        const generatedContent = response.data.data?.content || '';
        setCurrentPlData((prev) => prev ? { ...prev, currentMergedContent: generatedContent } : prev);
        setEditContent(generatedContent);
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

  return (
    <div className={styles.layout4}>
      <Sidebar />
      
      <div className={styles.iterations7}>
        <div className={styles.container8}>
          <div className={styles.container7}>
            <div className={styles.heading1}>
              <p className={styles.text7}>迭代管理</p>
            </div>
            <div className={styles.paragraph}>
              <p className={styles.text8}>
                上传迭代需求文档并与当前合并基准版本比对，确保无逻辑冲突。
              </p>
            </div>
          </div>
          <div className={styles.button2} onClick={() => setIsUploadModalOpen(true)}>
            <img src={iconUpload} className={styles.icon5} alt="Upload" />
            <p className={styles.text9}>上传新需求文档</p>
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
          {/* Left Card: Baseline */}
          <div className={styles.card}>
            <div className={styles.iterations}>
              <div className={styles.heading2}>
                <img src={iconBook} className={styles.icon6} alt="Book" />
                <p className={styles.text13}>当前合并需求基准</p>
              </div>
              <div className={styles.container11}>
                {currentPlData?.currentMergedContent && (
                  <div className={styles.badge}>
                    <p className={styles.text14}>最新基线</p>
                  </div>
                )}
                <div className={styles.actionGroup}>
                  <button
                    type="button"
                    className={styles.actionIconButton}
                    onClick={handleGenerateBaseline}
                    title={isGeneratingBaseline ? '正在生成基线' : '生成基线'}
                    disabled={isGeneratingBaseline}
                  >
                    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" xmlns="http://www.w3.org/2000/svg">
                      <path d="M14.4265 2.42653L13.5732 1.5732C13.4982 1.49741 13.4089 1.43725 13.3105 1.39619C13.2121 1.35513 13.1065 1.33398 12.9999 1.33398C12.8932 1.33398 12.7877 1.35513 12.6893 1.39619C12.5908 1.43725 12.5015 1.49741 12.4265 1.5732L1.5732 12.4265C1.49741 12.5015 1.43725 12.5908 1.39619 12.6893C1.35513 12.7877 1.33398 12.8932 1.33398 12.9999C1.33398 13.1065 1.35513 13.2121 1.39619 13.3105C1.43725 13.4089 1.49741 13.4982 1.5732 13.5732L2.42653 14.4265C2.50108 14.5031 2.59022 14.564 2.6887 14.6056C2.78717 14.6472 2.89298 14.6686 2.99987 14.6686C3.10676 14.6686 3.21256 14.6472 3.31104 14.6056C3.40951 14.564 3.49865 14.5031 3.5732 14.4265L14.4265 3.5732C14.5031 3.49865 14.564 3.40951 14.6056 3.31104C14.6472 3.21256 14.6686 3.10676 14.6686 2.99987C14.6686 2.89298 14.6472 2.78717 14.6056 2.6887C14.564 2.59022 14.5031 2.50108 14.4265 2.42653Z" stroke="currentColor" strokeWidth="1.33333" strokeLinecap="round" strokeLinejoin="round"/>
                      <path d="M9.3335 4.66699L11.3335 6.66699" stroke="currentColor" strokeWidth="1.33333" strokeLinecap="round" strokeLinejoin="round"/>
                      <path d="M3.3335 4V6.66667" stroke="currentColor" strokeWidth="1.33333" strokeLinecap="round" strokeLinejoin="round"/>
                      <path d="M12.6665 9.33301V11.9997" stroke="currentColor" strokeWidth="1.33333" strokeLinecap="round" strokeLinejoin="round"/>
                      <path d="M6.6665 1.33301V2.66634" stroke="currentColor" strokeWidth="1.33333" strokeLinecap="round" strokeLinejoin="round"/>
                      <path d="M4.66667 5.33301H2" stroke="currentColor" strokeWidth="1.33333" strokeLinecap="round" strokeLinejoin="round"/>
                      <path d="M14.0002 10.667H11.3335" stroke="currentColor" strokeWidth="1.33333" strokeLinecap="round" strokeLinejoin="round"/>
                      <path d="M7.33333 2H6" stroke="currentColor" strokeWidth="1.33333" strokeLinecap="round" strokeLinejoin="round"/>
                    </svg>
                  </button>
                  <button
                    type="button"
                    className={styles.actionIconButton}
                    onClick={handleDownloadBaseline}
                    title="下载最新基线文档"
                    disabled={!currentPlData?.currentMergedContent || isGeneratingBaseline}
                  >
                    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" xmlns="http://www.w3.org/2000/svg">
                      <path d="M14 10V12.6667C14 13.0203 13.8595 13.3594 13.6095 13.6095C13.3594 13.8595 13.0203 14 12.6667 14H3.33333C2.97971 14 2.64057 13.8595 2.39052 13.6095C2.14048 13.3594 2 13.0203 2 12.6667V10" stroke="currentColor" strokeWidth="1.33333" strokeLinecap="round" strokeLinejoin="round"/>
                      <path d="M4.6665 6.66699L7.99984 10.0003L11.3332 6.66699" stroke="currentColor" strokeWidth="1.33333" strokeLinecap="round" strokeLinejoin="round"/>
                      <path d="M8 10V2" stroke="currentColor" strokeWidth="1.33333" strokeLinecap="round" strokeLinejoin="round"/>
                    </svg>
                  </button>
                  <button
                    type="button"
                    className={styles.actionIconButton}
                    onClick={handleOpenEditor}
                    title="编辑基线"
                    disabled={isGeneratingBaseline}
                  >
                    <img src={iconEditBaseline} alt="Edit" />
                  </button>
                </div>
              </div>
            </div>

            {currentPlData?.currentMergedContent ? (
              <div className={styles.container12}>
                {/* 使用 dangerouslySetInnerHTML 渲染富文本内容 */}
                <div 
                  className={styles.richTextContent}
                  dangerouslySetInnerHTML={{ __html: currentPlData.currentMergedContent }} 
                />
              </div>
            ) : (
              <div className={styles.emptyState}>
                <img src={iconEmptyBaseline} className={styles.icon7} alt="Empty" />
                <p className={styles.text15}>当前产品线暂无合并的基准文档记录</p>
                <p className={styles.text16}>上传文档处理成功后点击右上角生成、编辑按钮手动创建</p>
              </div>
            )}
          </div>

          {/* Right Card: Documents List */}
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
                            <span className={styles.docSub}>目标版本</span>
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
                          {(doc.status === 'processing' || doc.status === 'waiting') && (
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
                          {(doc.status === 'processing' || doc.status === 'waiting' || doc.status === 'failed' || doc.status === 'graph_processing' || doc.status === 'graph_failed') && (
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

      {/* Full Screen Editor Modal for Baseline */}
      {isFullScreenEditModalOpen && (
        <div className={styles.fullScreenModalOverlay}>
          <div className={styles.fullScreenModalContent}>
            <div className={styles.modalHeader}>
              <div className={styles.modalTitle}>
                <img src={iconEditBaseline} alt="Edit" style={{ width: 24, height: 24, marginRight: 8 }} />
                <h3>编辑合并需求基准</h3>
              </div>
              <div className={styles.modalActions}>
                <button className={styles.btnCancel} onClick={() => setIsFullScreenEditModalOpen(false)}>取消</button>
                <button className={styles.btnSave} onClick={handleSaveBaseline}>保存基准</button>
              </div>
            </div>
            <div className={styles.editorContainer}>
              <Toolbar
                editor={editor}
                defaultConfig={{}}
                mode="default"
                style={{ borderBottom: '1px solid #ccc' }}
              />
              <Editor
                defaultConfig={{ placeholder: '请输入内容...' }}
                value={editContent}
                onCreated={setEditor}
                onChange={editor => setEditContent(editor.getHtml())}
                mode="default"
                style={{ height: 'calc(100vh - 150px)', overflowY: 'hidden' }}
              />
            </div>
          </div>
        </div>
      )}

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
    </div>
  );
}

export default Iterations;
