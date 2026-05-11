import { useEffect, useState } from 'react';
import { Editor, Toolbar } from '@wangeditor/editor-for-react';
import type { IDomEditor } from '@wangeditor/editor';
import '@wangeditor/editor/dist/css/style.css';
import styles from '../index.module.scss';

interface CurrentBaselineCardProps {
  content?: string | null;
  isGenerating: boolean;
  onGenerate: () => void;
  onDownload: () => void;
  onSave: (content: string) => boolean | Promise<boolean>;
}

const CurrentBaselineCard = ({
  content,
  isGenerating,
  onGenerate,
  onDownload,
  onSave,
}: CurrentBaselineCardProps) => {
  const [isEditorOpen, setIsEditorOpen] = useState(false);
  const [editContent, setEditContent] = useState('');
  const [editor, setEditor] = useState<IDomEditor | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  useEffect(() => {
    return () => {
      editor?.destroy();
      setEditor(null);
    };
  }, [editor]);

  const openEditor = () => {
    setEditContent(content || '');
    setIsEditorOpen(true);
  };

  const closeEditor = () => {
    setIsEditorOpen(false);
  };

  const handleSave = async () => {
    if (isSaving) return;
    setIsSaving(true);
    try {
      const saved = await onSave(editContent);
      if (saved) {
        closeEditor();
      }
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <>
      <div className={styles.baselinePanel}>
        <div className={styles.baselineHeader}>
          <div className={styles.baselineTitleBlock}>
            <div className={styles.baselineIcon}>
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20" />
                <path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z" />
              </svg>
            </div>
            <div>
              <p className={styles.baselineTitle}>当前基线</p>
              <p className={styles.baselineSubtitle}>维护当前产品线沉淀后的基线内容，用于历史文档比对与知识沉淀。</p>
            </div>
          </div>
          <div className={styles.baselineActions}>
            {content && <span className={styles.baselineBadge}>当前基线</span>}
            <button
              type="button"
              className={styles.baselineIconButton}
              onClick={onGenerate}
              title={isGenerating ? '正在生成基线' : '生成基线'}
              disabled={isGenerating}
            >
              <svg width="16" height="16" viewBox="0 0 16 16" fill="none" xmlns="http://www.w3.org/2000/svg">
                <path d="M14.4265 2.42653L13.5732 1.5732C13.4982 1.49741 13.4089 1.43725 13.3105 1.39619C13.2121 1.35513 13.1065 1.33398 12.9999 1.33398C12.8932 1.33398 12.7877 1.35513 12.6893 1.39619C12.5908 1.43725 12.5015 1.49741 12.4265 1.5732L1.5732 12.4265C1.49741 12.5015 1.43725 12.5908 1.39619 12.6893C1.35513 12.7877 1.33398 12.8932 1.33398 12.9999C1.33398 13.1065 1.35513 13.2121 1.39619 13.3105C1.43725 13.4089 1.49741 13.4982 1.5732 13.5732L2.42653 14.4265C2.50108 14.5031 2.59022 14.564 2.6887 14.6056C2.78717 14.6472 2.89298 14.6686 2.99987 14.6686C3.10676 14.6686 3.21256 14.6472 3.31104 14.6056C3.40951 14.564 3.49865 14.5031 3.5732 14.4265L14.4265 3.5732C14.5031 3.49865 14.564 3.40951 14.6056 3.31104C14.6472 3.21256 14.6686 3.10676 14.6686 2.99987C14.6686 2.89298 14.6472 2.78717 14.6056 2.6887C14.564 2.59022 14.5031 2.50108 14.4265 2.42653Z" stroke="currentColor" strokeWidth="1.33333" strokeLinecap="round" strokeLinejoin="round" />
                <path d="M9.3335 4.66699L11.3335 6.66699" stroke="currentColor" strokeWidth="1.33333" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </button>
            <button
              type="button"
              className={styles.baselineIconButton}
              onClick={onDownload}
              title="下载当前基线文档"
              disabled={!content || isGenerating}
            >
              <svg width="16" height="16" viewBox="0 0 16 16" fill="none" xmlns="http://www.w3.org/2000/svg">
                <path d="M14 10V12.6667C14 13.0203 13.8595 13.3594 13.6095 13.6095C13.3594 13.8595 13.0203 14 12.6667 14H3.33333C2.97971 14 2.64057 13.8595 2.39052 13.6095C2.14048 13.3594 2 13.0203 2 12.6667V10" stroke="currentColor" strokeWidth="1.33333" strokeLinecap="round" strokeLinejoin="round" />
                <path d="M4.6665 6.66699L7.99984 10.0003L11.3332 6.66699" stroke="currentColor" strokeWidth="1.33333" strokeLinecap="round" strokeLinejoin="round" />
                <path d="M8 10V2" stroke="currentColor" strokeWidth="1.33333" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </button>
            <button
              type="button"
              className={styles.baselineIconButton}
              onClick={openEditor}
              title="编辑基线"
              disabled={isGenerating}
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M12 20h9" />
                <path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4Z" />
              </svg>
            </button>
          </div>
        </div>

        {content ? (
          <div className={styles.baselineContent} dangerouslySetInnerHTML={{ __html: content }} />
        ) : (
          <div className={styles.baselineEmptyState}>
            <div className={styles.baselineEmptyIcon}>文</div>
            <p>当前产品线暂无基线文档</p>
            <span>可点击右上角生成或编辑基线。</span>
          </div>
        )}
      </div>

      {isEditorOpen && (
        <div className={styles.fullScreenModalOverlay}>
          <div className={styles.fullScreenModalContent}>
            <div className={styles.modalHeader}>
              <div className={styles.modalTitle}>
                <h3>编辑基线</h3>
              </div>
              <div className={styles.modalActions}>
                <button className={styles.btnCancel} onClick={closeEditor} disabled={isSaving}>取消</button>
                <button className={styles.btnSave} onClick={handleSave} disabled={isSaving}>
                  {isSaving ? '保存中...' : '保存基线'}
                </button>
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
                onChange={(editorInstance) => setEditContent(editorInstance.getHtml())}
                mode="default"
                style={{ height: 'calc(100vh - 150px)', overflowY: 'hidden' }}
              />
            </div>
          </div>
        </div>
      )}
    </>
  );
};

export default CurrentBaselineCard;