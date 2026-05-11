import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import axios from 'axios';
import styles from './index.module.scss';
import Sidebar from '../../components/Sidebar';

import iconProductLine from '../../assets/dashboard/icon-product-line.svg';
import iconDocument from '../../assets/dashboard/icon-document.svg';
import iconFeature from '../../assets/dashboard/icon-feature.svg';
import iconConflict from '../../assets/dashboard/icon-conflict.svg';
import iconRecentDoc from '../../assets/dashboard/icon-recent-doc.svg';
import iconStatusSuccess from '../../assets/dashboard/icon-status-success.svg';
import iconStatusConflict from '../../assets/dashboard/icon-status-conflict.svg';
import iconPendingConflict from '../../assets/dashboard/icon-pending-conflict.svg';
import iconNoConflict from '../../assets/dashboard/icon-no-conflict.svg';

interface DashboardStats {
  productLineCount: number;
  documentCount: number;
  featureNodeCount: number;
  pendingConflictCount: number;
}

interface RecentDocument {
  id: string;
  fileName: string;
  projectName: string;
  jiraNumbers: string[];
  status: string;
  updatedAt: string;
  productLineId: string;
  productLineName: string;
}

interface PendingConflict {
  id: string;
  docId: string;
  fileName: string;
  productLineName: string;
  unresolvedCount: number;
  firstConflictDesc: string;
}

const Dashboard: React.FC = () => {
  const navigate = useNavigate();
  const [stats, setStats] = useState<DashboardStats | null>(null);
  const [recentDocs, setRecentDocs] = useState<RecentDocument[]>([]);
  const [pendingConflicts, setPendingConflicts] = useState<PendingConflict[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const fetchDashboardData = async () => {
      try {
        const token = localStorage.getItem('token');
        if (!token) {
          navigate('/login');
          return;
        }

        const headers = { Authorization: `Bearer ${token}` };

        const [statsRes, docsRes, conflictsRes] = await Promise.all([
          axios.get('/api/dashboard/stats', { headers }),
          axios.get('/api/dashboard/recent-documents', { headers }),
          axios.get('/api/dashboard/pending-conflicts', { headers }),
        ]);

        if (statsRes.data.success) setStats(statsRes.data.data);
        if (docsRes.data.success) setRecentDocs(docsRes.data.data);
        if (conflictsRes.data.success) setPendingConflicts(conflictsRes.data.data);
      } catch (error) {
        console.error('Failed to fetch dashboard data:', error);
      } finally {
        setLoading(false);
      }
    };

    fetchDashboardData();
  }, [navigate]);

  const handleGoToConflict = (conflict: PendingConflict) => {
    navigate('/conflicts', { state: { targetOrderId: conflict.id } });
  };

  if (loading) {
    return (
      <div className={styles.frame}>
        <div className={styles.layout4}>
          <Sidebar />
          <div className={styles.dashboardContent} style={{ justifyContent: 'center', alignItems: 'center' }}>
            <p>加载中...</p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className={styles.frame}>
      <div className={styles.layout4}>
        <Sidebar />
        
        <div className={styles.dashboardContent}>
          <div className={styles.container7}>
            <p className={styles.text6}>工作台概览</p>
            <div className={styles.paragraph}>
              <p className={styles.text7}>
              欢迎来到产品知识库管理平台，由 Kimi K2.5 模型提供文档解析、冲突检测与功能库自动构建能力。
            </p>
            </div>
          </div>

          <div className={styles.container8}>
            <div className={styles.card}>
              <div className={styles.fv}>
                <img src={iconProductLine} className={styles.icon5} alt="产品线数量" />
              </div>
              <div className={styles.fv2}>
                <div className={styles.paragraph2}>
                  <p className={styles.text8}>产品线数量</p>
                </div>
                <div className={styles.paragraph3}>
                  <p className={styles.a5}>{stats?.productLineCount || 0}</p>
                </div>
              </div>
            </div>
            
            <div className={styles.card2}>
              <div className={styles.fv3}>
                <img src={iconDocument} className={styles.icon5} alt="历史文档总数" />
              </div>
              <div className={styles.fv4}>
                <div className={styles.paragraph2}>
                  <p className={styles.text8}>历史文档总数</p>
                </div>
                <div className={styles.paragraph4}>
                  <p className={styles.a5}>{stats?.documentCount || 0}</p>
                </div>
              </div>
            </div>

            <div className={styles.card3}>
              <div className={styles.fv5}>
                <img src={iconFeature} className={styles.icon5} alt="全量功能节点" />
              </div>
              <div className={styles.fv6}>
                <div className={styles.paragraph2}>
                  <p className={styles.text8}>全量功能节点</p>
                </div>
                <div className={styles.paragraph5}>
                  <p className={styles.a5}>{stats?.featureNodeCount || 0}</p>
                </div>
              </div>
            </div>

            <div className={styles.card4}>
              <div className={styles.fv7}>
                <img src={iconConflict} className={styles.icon5} alt="待处理冲突" />
              </div>
              <div className={styles.fv8}>
                <div className={styles.paragraph2}>
                  <p className={styles.text8}>待处理冲突</p>
                </div>
                <div className={styles.paragraph6}>
                  <p className={styles.a5}>{stats?.pendingConflictCount || 0}</p>
                </div>
              </div>
            </div>
          </div>

          <div className={styles.container15}>
            <div className={styles.card5}>
              <div className={styles.heading2}>
                <img src={iconRecentDoc} className={styles.icon6} alt="最近上传文档" />
                <p className={styles.text9}>最近上传文档</p>
              </div>
              <div className={styles.fv9}>
                {recentDocs.length === 0 ? (
                  <p className={styles.emptyText}>暂无上传文档</p>
                ) : (
                  recentDocs.map((doc, index) => (
                    <div key={doc.id} className={index % 2 === 0 ? styles.container10 : styles.container12}>
                      <div className={index % 2 === 0 ? styles.container9 : styles.container11}>
                        <div className={index % 2 === 0 ? styles.heading3 : styles.heading32}>
                          <p className={styles.text10}>{doc.fileName}</p>
                        </div>
                        <div className={index % 2 === 0 ? styles.paragraph7 : styles.paragraph8}>
                          {doc.jiraNumbers.length > 0 && (
                            <div className={index % 2 === 0 ? styles.text11 : styles.text14}>
                              <p className={styles.eC1001}>{doc.jiraNumbers[0]}</p>
                            </div>
                          )}
                          <p className={styles.text12}>{doc.projectName}</p>
                        </div>
                      </div>
                      
                      {doc.status === 'success' ? (
                        <div className={styles.ze}>
                          <img src={iconStatusSuccess} className={styles.icon7} alt="已入库" />
                          <p className={styles.text13}>已入库</p>
                        </div>
                      ) : doc.status === 'conflict' ? (
                        <div className={styles.ze2}>
                          <img src={iconStatusConflict} className={styles.icon7} alt="存在冲突" />
                          <p className={styles.text15}>存在冲突</p>
                        </div>
                      ) : doc.status === 'failed' ? (
                        <div className={styles.ze2}>
                          <p className={styles.text15}>处理失败</p>
                        </div>
                      ) : (
                        <div className={styles.ze} style={{ background: '#f8fafc', borderColor: '#e2e8f0' }}>
                          <p className={styles.text13} style={{ color: '#62748e' }}>处理中</p>
                        </div>
                      )}
                    </div>
                  ))
                )}
              </div>
            </div>

            <div className={styles.card6}>
              <div className={styles.heading22}>
                <img src={iconPendingConflict} className={styles.icon6} alt="待处理冲突检测" />
                <p className={styles.text9}>待处理冲突检测</p>
              </div>
              
              {pendingConflicts.length > 0 ? (
                pendingConflicts.map(conflict => (
                  <div key={conflict.id} className={styles.fv10}>
                    <div className={styles.container13}>
                      <div className={styles.heading33}>
                        <p className={styles.text16}>{conflict.fileName}</p>
                      </div>
                      <div className={styles.text18}>
                        <p className={styles.text17}>{conflict.unresolvedCount} 个冲突</p>
                      </div>
                    </div>
                    <div className={styles.paragraph9}>
                      <p className={styles.text19}>{conflict.firstConflictDesc || '存在未解决的冲突'}</p>
                    </div>
                    <div className={styles.container14}>
                      <div className={styles.button2} onClick={() => handleGoToConflict(conflict)}>
                        <p className={styles.text20}>去处理 →</p>
                      </div>
                    </div>
                  </div>
                ))
              ) : (
                <div className={styles.emptyConflicts}>
                  <img src={iconNoConflict} className={styles.icon8} alt="无冲突" />
                  <p className={styles.text15}>当前没有待处理的冲突任务</p>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

export default Dashboard;
