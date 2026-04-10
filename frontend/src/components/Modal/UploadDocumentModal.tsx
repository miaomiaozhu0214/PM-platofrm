import React, { useState, useRef, useEffect } from 'react';
import axios from 'axios';
import toast from 'react-hot-toast';
import styles from './UploadDocumentModal.module.scss';

// Import icons
import iconUploadModal from '../../assets/modal/mmwwa8aa-07arccx.svg';
import iconClose from '../../assets/modal/mmwwa8aa-5gx1hik.svg';
import iconSave from '../../assets/modal/mmwwa8aa-qm0b7c7.svg';
import iconUploadArea from '../../assets/modal/mmwwa8aa-qyeemoh.svg';

interface ProductLine {
  id: string;
  name: string;
}

interface UploadDocumentModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess: () => void;
  productLines: ProductLine[];
  currentProductLineId: string;
}

const UploadDocumentModal: React.FC<UploadDocumentModalProps> = ({
  isOpen,
  onClose,
  onSuccess,
  productLines,
  currentProductLineId
}) => {
  const allowedExtensions = ['docx', 'pdf', 'md', 'html', 'htm'];
  const [productLineId, setProductLineId] = useState(currentProductLineId);
  const [projectName, setProjectName] = useState('');
  const [jiraNumbers, setJiraNumbers] = useState('');
  const [summary, setSummary] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (isOpen) {
      setProductLineId(currentProductLineId);
      setProjectName('');
      setJiraNumbers('');
      setSummary('');
      setFile(null);
    }
  }, [isOpen, currentProductLineId]);

  if (!isOpen) return null;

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

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      const droppedFile = e.dataTransfer.files[0];
      const ext = droppedFile.name.split('.').pop()?.toLowerCase();
      if (!ext || !allowedExtensions.includes(ext)) {
        toast.error('仅支持 .docx、.pdf、.md 和 .html 格式文件');
        return;
      }
      setFile(droppedFile);
    }
  };

  const handleDragOver = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
  };

  const handleSubmit = async () => {
    if (!productLineId) return toast.error('请选择所属产品线');
    if (!file) return toast.error('请上传需求文档');
    if (!projectName.trim()) return toast.error('请输入项目名称');
    if (!jiraNumbers.trim()) return toast.error('请输入JIRA号');
    if (!summary.trim()) return toast.error('请输入核心内容描述');

    setIsSubmitting(true);
    try {
      const formData = new FormData();
      formData.append('file', file);
      formData.append('productLineId', productLineId);
      formData.append('projectName', projectName);
      // Clean up jira numbers
      const jiraArray = jiraNumbers.split(/[,，\s]+/).filter(Boolean);
      formData.append('jiraNumbers', JSON.stringify(jiraArray));
      formData.append('summary', summary);

      const token = localStorage.getItem('token');
      const res = await axios.post('/api/documents', formData, {
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'multipart/form-data',
        },
      });

      if (res.data.success) {
        toast.success('文档保存成功，开始比对');
        onSuccess();
        onClose();
      }
    } catch (err: unknown) {
      if (axios.isAxiosError(err)) {
        toast.error(err.response?.data?.message || '上传失败，请重试');
      } else {
        toast.error('上传失败，请重试');
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className={styles.modalOverlay} onClick={onClose}>
      <div className={styles.modalContent} onClick={(e) => e.stopPropagation()}>
        {/* Header */}
        <div className={styles.header}>
          <div className={styles.headerContent}>
            <div className={styles.titleRow}>
              <div className={styles.titleIcon}>
                <img src={iconUploadModal} alt="Upload" />
              </div>
              <h2 className={styles.title}>上传需求文档进行比对</h2>
            </div>
            <p className={styles.subtitle}>
              上传后系统将通过 Kimi K2.5 模型与该产品线当前合并版本进行冲突比对
            </p>
          </div>
          <div className={styles.closeButton} onClick={onClose}>
            <img src={iconClose} alt="Close" />
          </div>
        </div>

        {/* Form Body */}
        <div className={styles.formBody}>
          {/* Product Line Dropdown */}
          <div className={styles.formGroup}>
            <label className={styles.label}>所属产品线 <span className={styles.required}>*</span></label>
            <select 
              className={styles.input} 
              value={productLineId}
              onChange={(e) => setProductLineId(e.target.value)}
            >
              {productLines.map(pl => (
                <option key={pl.id} value={pl.id}>{pl.name}</option>
              ))}
            </select>
          </div>

          {/* File Upload Area */}
          <div className={styles.formGroup}>
            <label className={styles.label}>文档上传 (Word/PDF/MD/HTML) <span className={styles.required}>*</span></label>
            <div 
              className={styles.uploadArea}
              onDrop={handleDrop}
              onDragOver={handleDragOver}
              onClick={() => fileInputRef.current?.click()}
            >
              <input 
                type="file" 
                ref={fileInputRef} 
                style={{ display: 'none' }} 
                accept=".docx,.pdf,.md,.html,.htm,text/markdown,text/html"
                onChange={handleFileChange}
              />
              <img src={iconUploadArea} alt="Upload" className={styles.uploadIcon} />
              <div className={styles.uploadText}>
                {file ? file.name : '点击或拖拽文件到此处上传'}
              </div>
              <div className={styles.uploadHint}>支持 .docx、.pdf、.md、.html 格式</div>
            </div>
          </div>

          {/* Project Name and JIRA Row */}
          <div className={styles.formRow}>
            <div className={styles.formGroup}>
              <label className={styles.label}>项目名称 <span className={styles.required}>*</span></label>
              <input 
                className={styles.input} 
                placeholder="例如：2024双十一大促"
                value={projectName}
                onChange={(e) => setProjectName(e.target.value)}
              />
            </div>
            <div className={styles.formGroup}>
              <label className={styles.label}>JIRA号 <span className={styles.required}>*</span></label>
              <input 
                className={styles.input} 
                placeholder="例如：EC-1001"
                value={jiraNumbers}
                onChange={(e) => setJiraNumbers(e.target.value)}
              />
            </div>
          </div>

          {/* Summary Textarea */}
          <div className={styles.formGroup}>
            <label className={styles.label}>核心内容描述 <span className={styles.required}>*</span></label>
            <textarea 
              className={styles.textarea} 
              placeholder="简述该需求的核心改动或新增功能点..."
              value={summary}
              onChange={(e) => setSummary(e.target.value)}
            />
          </div>
        </div>

        {/* Footer Actions */}
        <div className={styles.footer}>
          <button 
            className={styles.cancelButton} 
            onClick={onClose}
            disabled={isSubmitting}
          >
            取消
          </button>
          <button 
            className={styles.submitButton} 
            onClick={handleSubmit}
            disabled={isSubmitting}
          >
            <img src={iconSave} alt="Save" className={styles.saveIcon} />
            {isSubmitting ? '上传中...' : '保存并比对'}
          </button>
        </div>
      </div>
    </div>
  );
};

export default UploadDocumentModal;
