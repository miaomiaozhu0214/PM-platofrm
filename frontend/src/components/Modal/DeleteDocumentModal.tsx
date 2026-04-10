import React from 'react';
import styles from './DeleteDocumentModal.module.scss';

// Use the close icon from the figma assets
import iconClose from '../../assets/modal/icon-close.svg';

interface DeleteDocumentModalProps {
  isOpen: boolean;
  onClose: () => void;
  onConfirm: () => void;
  isDeleting?: boolean;
}

const DeleteDocumentModal: React.FC<DeleteDocumentModalProps> = ({
  isOpen,
  onClose,
  onConfirm,
  isDeleting = false
}) => {
  if (!isOpen) return null;

  return (
    <div className={styles.overlay} onClick={onClose}>
      <div className={styles.container} onClick={(e) => e.stopPropagation()}>
        <div className={styles.modal}>
          <div className={styles.heading2}>
            <p className={styles.text}>删除文档</p>
          </div>
          <div className={styles.button} onClick={onClose}>
            <img src={iconClose} className={styles.icon} alt="Close" />
          </div>
        </div>
        <p className={styles.text2}>确定删除当前文档吗？</p>
        <div className={styles.autoWrapper}>
          <div className={styles.button2} onClick={onClose}>
            <p className={styles.text3}>取消</p>
          </div>
          <div 
            className={`${styles.button3} ${isDeleting ? styles.disabled : ''}`} 
            onClick={!isDeleting ? onConfirm : undefined}
          >
            <p className={styles.text4}>{isDeleting ? '删除中...' : '确认'}</p>
          </div>
        </div>
      </div>
    </div>
  );
};

export default DeleteDocumentModal;
