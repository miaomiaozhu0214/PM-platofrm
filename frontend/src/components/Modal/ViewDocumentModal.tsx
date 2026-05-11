import React from 'react';
import styles from './ViewDocumentModal.module.scss';
import axios from 'axios';
import toast from 'react-hot-toast';

// Icons
import iconDocView from '../../assets/modal/mmwuyn5m-h7hgoug.svg';
import iconClose from '../../assets/modal/mmwuyn5m-g0nc5fa.svg';
import iconDownload from '../../assets/modal/mmwuyn5m-qm33ywd.svg';

interface DocumentItem {
  id: string;
  fileName: string;
  projectName: string;
  jiraNumbers: string[];
  summary: string;
  productLineName?: string;
  status?: string;
}

interface ViewDocumentModalProps {
  isOpen: boolean;
  onClose: () => void;
  document: DocumentItem | null;
  productLineName?: string;
}

const ViewDocumentModal: React.FC<ViewDocumentModalProps> = ({ 
  isOpen, 
  onClose, 
  document,
  productLineName
}) => {
  if (!isOpen || !document) return null;

  const handleDownload = async () => {
    try {
      const token = localStorage.getItem('token');
      // Request file blob
      const response = await axios.get(`/api/documents/${document.id}/download`, {
        headers: { Authorization: `Bearer ${token}` },
        responseType: 'blob'
      });

      // Create download link
      const url = window.URL.createObjectURL(new Blob([response.data]));
      const link = window.document.createElement('a');
      link.href = url;
      link.setAttribute('download', document.fileName);
      window.document.body.appendChild(link);
      link.click();
      
      // Cleanup
      link.parentNode?.removeChild(link);
      window.URL.revokeObjectURL(url);
      
      toast.success('开始下载文档');
    } catch (err) {
      console.error('Download error:', err);
      toast.error('下载失败，未找到该文档内容');
    }
  };

  return (
    <div className={styles.container28} onClick={onClose}>
      <div className={styles.container27} onClick={e => e.stopPropagation()}>
        <div className={styles.docViewModal}>
          <div className={styles.heading23}>
            <img src={iconDocView} className={styles.icon8} alt="Document" />
            <p className={styles.text24}>查看历史文档</p>
          </div>
          <div className={styles.button7} onClick={onClose}>
            <img src={iconClose} className={styles.icon9} alt="Close" />
          </div>
        </div>
        
        <div className={styles.docViewModal2}>
          <div className={styles.container23}>
            <div className={styles.autoWrapper2}>
              <div className={styles.container16}>
                <div className={styles.label}>
                  <p className={styles.text25}>文档名称</p>
                </div>
                <div className={styles.container15}>
                  <p className={styles.text26}>{document.fileName}</p>
                </div>
              </div>
              <div className={styles.container18}>
                <div className={styles.label}>
                  <p className={styles.text25}>项目名称</p>
                </div>
                <div className={styles.container17}>
                  <p className={styles.text27}>{document.projectName || '-'}</p>
                </div>
              </div>
            </div>
            
            <div className={styles.autoWrapper3}>
              <div className={styles.container20}>
                <div className={styles.label}>
                  <p className={styles.text25}>所属产品线</p>
                </div>
                <div className={styles.container19}>
                  <p className={styles.text27}>{productLineName || document.productLineName || '-'}</p>
                </div>
              </div>
              <div className={styles.container22}>
                <div className={styles.label}>
                  <p className={styles.text25}>关联JIRA</p>
                </div>
                <div className={styles.container21}>
                  <p className={styles.text27}>{document.jiraNumbers?.join(', ') || '-'}</p>
                </div>
              </div>
            </div>
          </div>
          
          <div className={styles.container25}>
            <div className={styles.label}>
              <p className={styles.text25}>核心内容与更新描述</p>
            </div>
            <div className={styles.container24}>
              <p className={styles.text28}>{document.summary || '-'}</p>
            </div>
          </div>
          
          <div className={styles.container26}>
            <div className={styles.button8} onClick={handleDownload}>
              <img src={iconDownload} className={styles.icon5} alt="Download" />
              <p className={styles.text8}>下载原文档</p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

export default ViewDocumentModal;
