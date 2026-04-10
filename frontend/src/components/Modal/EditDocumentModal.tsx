import React, { useState, useRef, useEffect } from 'react';
import styles from './EditDocumentModal.module.scss';
import axios from 'axios';
import toast from 'react-hot-toast';

// Icons
import iconEditDoc from '../../assets/modal/mmwwa8aa-07arccx.svg';
import iconClose from '../../assets/modal/mmwwa8aa-5gx1hik.svg';
import iconUpload from '../../assets/modal/mmwwa8aa-qyeemoh.svg';
import iconSave from '../../assets/modal/mmwwa8aa-qm0b7c7.svg';

interface DocumentItem {
  id: string;
  fileName: string;
  projectName: string;
  jiraNumbers: string[];
  summary: string;
  productLineName?: string;
}

interface EditDocumentModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess: () => void;
  document: DocumentItem | null;
  productLineName?: string;
}

const EditDocumentModal: React.FC<EditDocumentModalProps> = ({ 
  isOpen, 
  onClose,
  onSuccess,
  document,
  productLineName
}) => {
  const allowedExtensions = ['docx', 'pdf', 'md', 'html', 'htm'];
  const [projectName, setProjectName] = useState('');
  const [jiraNumbers, setJiraNumbers] = useState('');
  const [summary, setSummary] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (document && isOpen) {
      setProjectName(document.projectName || '');
      setJiraNumbers(document.jiraNumbers?.join(', ') || '');
      setSummary(document.summary || '');
      setFile(null); // Reset file selection on open
    }
  }, [document, isOpen]);

  if (!isOpen || !document) return null;

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files.length > 0) {
      const selectedFile = e.target.files[0];
      const ext = selectedFile.name.split('.').pop()?.toLowerCase();
      if (!ext || !allowedExtensions.includes(ext)) {
        toast.error('仅支持 .docx、.pdf、.md 和 .html 格式文件');
        return;
      }
      setFile(selectedFile);
    }
  };

  const handleSave = async () => {
    if (!projectName.trim()) return toast.error('请输入项目名称');
    if (!jiraNumbers.trim()) return toast.error('请输入JIRA号');
    if (!summary.trim()) return toast.error('请输入核心内容描述');

    setIsSubmitting(true);
    try {
      const token = localStorage.getItem('token');
      const formData = new FormData();
      
      if (file) {
        formData.append('file', file);
      }
      formData.append('projectName', projectName.trim());
      // Handle comma or space separated jira numbers
      const jiras = jiraNumbers.split(/[,，\s]+/).filter(Boolean);
      jiras.forEach(j => formData.append('jiraNumbers[]', j));
      formData.append('summary', summary.trim());

      await axios.put(`/api/documents/${document.id}`, formData, {
        headers: { 
          Authorization: `Bearer ${token}`,
          'Content-Type': 'multipart/form-data'
        }
      });
      
      toast.success('更新并开始比对');
      onSuccess();
      onClose();
    } catch (err: unknown) {
      if (axios.isAxiosError(err)) {
        toast.error(err.response?.data?.message || '更新失败');
      } else {
        toast.error('更新失败');
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className={styles.container23} onClick={onClose}>
      <div className={styles.container22} onClick={e => e.stopPropagation()}>
        <div className={styles.docFormModal}>
          <div className={styles.container14}>
            <div className={styles.heading22}>
              <img src={iconEditDoc} className={styles.icon7} alt="Edit" />
              <p className={styles.text19}>编辑迭代文档</p>
            </div>
            <div className={styles.paragraph2}>
              <p className={styles.text20}>
                上传后系统将通过 Kimi K2.5 模型与该产品线当前合并版本进行冲突比对
              </p>
            </div>
          </div>
          <div className={styles.button6} onClick={onClose}>
            <img src={iconClose} className={styles.icon8} alt="Close" />
          </div>
        </div>
        
        <div className={styles.form}>
          <div className={styles.container15}>
            <div className={styles.label}>
              <p className={styles.text23}>
                <span className={styles.text21}>所属产品线&nbsp;</span>
                <span className={styles.text22}>*</span>
              </p>
            </div>
            <div className={styles.dropdown}>
              {productLineName || document.productLineName || '-'}
            </div>
          </div>
          
          <div className={styles.container17}>
            <div className={styles.label2}>
              <p className={styles.text25}>
                <span className={styles.text21}>文档上传 (Word/PDF/MD/HTML)&nbsp;</span>
                <span className={styles.text24}>(不修改则无需重新上传)</span>
              </p>
            </div>
            <div 
              className={styles.container16} 
              onClick={() => fileInputRef.current?.click()}
            >
              <input 
                type="file" 
                ref={fileInputRef}
                onChange={handleFileChange}
                accept=".docx,.pdf,.md,.html,.htm,text/markdown,text/html"
              />
              <img src={iconUpload} className={styles.icon9} alt="Upload" />
              <div className={styles.paragraph3}>
                <p className={styles.text21}>
                  当前文档: {file ? file.name : document.fileName} (点击可重新上传)
                </p>
              </div>
              <div className={styles.paragraph4}>
                <p className={styles.text26}>支持 .docx、.pdf、.md、.html 格式</p>
              </div>
            </div>
          </div>
          
          <div className={styles.container21}>
            <div className={styles.autoWrapper}>
              <div className={styles.container18}>
                <div className={styles.label3}>
                  <p className={styles.text23}>
                    <span className={styles.text21}>项目名称&nbsp;</span>
                    <span className={styles.text22}>*</span>
                  </p>
                </div>
                <input 
                  value={projectName}
                  onChange={(e) => setProjectName(e.target.value)}
                  placeholder="请输入项目名称"
                />
              </div>
              <div className={styles.container19}>
                <div className={styles.label4}>
                  <p className={styles.text23}>
                    <span className={styles.text21}>JIRA号&nbsp;</span>
                    <span className={styles.text22}>*</span>
                  </p>
                </div>
                <input 
                  value={jiraNumbers}
                  onChange={(e) => setJiraNumbers(e.target.value)}
                  placeholder="如 EC-1002"
                />
              </div>
            </div>
            <div className={styles.container20}>
              <div className={styles.label5}>
                <p className={styles.text23}>
                  <span className={styles.text21}>核心内容描述&nbsp;</span>
                  <span className={styles.text22}>*</span>
                </p>
              </div>
              <textarea 
                value={summary}
                onChange={(e) => setSummary(e.target.value)}
                placeholder="简述该需求的核心改动或新增功能点..."
              />
            </div>
          </div>
        </div>
        
        <div className={styles.docFormModal2}>
          <div className={styles.button7} onClick={onClose}>
            <p className={styles.text29}>取消</p>
          </div>
          <div 
            className={`${styles.button8} ${isSubmitting ? styles.disabled : ''}`} 
            onClick={!isSubmitting ? handleSave : undefined}
          >
            <img src={iconSave} className={styles.icon5} alt="Save" />
            <p className={styles.text8}>{isSubmitting ? '保存中...' : '保存并比对'}</p>
          </div>
        </div>
      </div>
    </div>
  );
};

export default EditDocumentModal;
