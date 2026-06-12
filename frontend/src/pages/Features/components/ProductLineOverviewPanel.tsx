import React, { useCallback, useEffect, useMemo, useState } from 'react';
import axios from 'axios';
import { toast } from 'react-hot-toast';
import styles from '../index.module.scss';
import { getErrorMessage } from '../../../utils/errorMessage';

export interface OverviewHighlight {
  key: string;
  title: string;
  excerpt: string;
  sectionId?: string;
}

export interface OverviewSection {
  id: string;
  title: string;
  content: string;
  order: number;
  sourceFeatureId?: string | null;
}

export interface OverviewGroup {
  group: string;
  title: string;
  sections: OverviewSection[];
}

interface OverviewData {
  highlights: OverviewHighlight[];
  groups: OverviewGroup[];
  sectionCount: number;
}

interface Props {
  productLineId: string;
  productLineName?: string;
}

const ProductLineOverviewPanel: React.FC<Props> = ({ productLineId, productLineName }) => {
  const [data, setData] = useState<OverviewData | null>(null);
  const [loading, setLoading] = useState(false);
  const [activeSectionId, setActiveSectionId] = useState<string | null>(null);

  const fetchOverview = useCallback(async () => {
    if (!productLineId) return;
    setLoading(true);
    try {
      const token = localStorage.getItem('token');
      const res = await axios.get(`/api/product-lines/${productLineId}/overview`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.data.success) {
        setData(res.data.data);
      }
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, '加载产品线总览失败'));
    } finally {
      setLoading(false);
    }
  }, [productLineId]);

  useEffect(() => {
    fetchOverview();
  }, [fetchOverview]);

  const activeSection = useMemo(() => {
    if (!data || !activeSectionId) return null;
    for (const group of data.groups) {
      const found = group.sections.find((s) => s.id === activeSectionId);
      if (found) return { group, section: found };
    }
    return null;
  }, [data, activeSectionId]);

  useEffect(() => {
    if (!data?.groups.length) {
      setActiveSectionId(null);
      return;
    }
    if (activeSectionId) return;
    const first = data.groups[0]?.sections[0];
    if (first) setActiveSectionId(first.id);
  }, [data, activeSectionId]);

  const scrollToSection = (sectionId?: string) => {
    if (!sectionId) return;
    setActiveSectionId(sectionId);
    const el = document.getElementById(`overview-section-${sectionId}`);
    el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  if (loading && !data) {
    return (
      <div className={styles.overviewPlaceholder}>
        <div className={styles.overviewCard}>
          <p className={styles.overviewDesc}>正在加载产品线总览…</p>
        </div>
      </div>
    );
  }

  if (!data || data.sectionCount === 0) {
    return (
      <div className={styles.overviewPlaceholder}>
        <div className={styles.overviewCard}>
          <p className={styles.overviewTitle}>产品线总览</p>
          <p className={styles.overviewDesc}>
            暂无总览内容。请先在功能库中维护「云租公共」模块（对应需求说明书第 1～3 章），或执行导入脚本后刷新本页。
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className={styles.overviewPlaceholder}>
      <div className={styles.overviewCard}>
        <p className={styles.overviewTitle}>{productLineName ? `${productLineName} · 总览` : '产品线总览'}</p>
        <p className={styles.overviewDesc}>
          以下内容来自需求说明书第 1～3 章（项目概述、术语与功能清单、业务流程），与平台功能树中的「云租公共」模块保持同步。
        </p>

        {data.highlights.length > 0 && (
          <div className={styles.overviewGrid}>
            {data.highlights.map((item) => (
              <button
                key={item.key}
                type="button"
                className={`${styles.overviewBlock} ${activeSectionId === item.sectionId ? styles.overviewBlockActive : ''}`}
                onClick={() => scrollToSection(item.sectionId)}
              >
                <span className={styles.overviewBlockTitle}>{item.title}</span>
                <span className={styles.overviewBlockExcerpt}>{item.excerpt}</span>
              </button>
            ))}
          </div>
        )}

        <div className={styles.overviewBody}>
          {data.groups.map((group) => (
            <section key={group.group} className={styles.overviewGroup}>
              <h3 className={styles.overviewGroupTitle}>{group.title}</h3>
              {group.sections.map((section) => (
                <article
                  key={section.id}
                  id={`overview-section-${section.id}`}
                  className={`${styles.overviewSection} ${activeSectionId === section.id ? styles.overviewSectionActive : ''}`}
                  onClick={() => setActiveSectionId(section.id)}
                >
                  <h4 className={styles.overviewSectionTitle}>{section.title}</h4>
                  <pre className={styles.overviewSectionContent}>{section.content}</pre>
                </article>
              ))}
            </section>
          ))}
        </div>

        {activeSection && (
          <p className={styles.overviewFootnote}>
            当前查看：{activeSection.group.title} / {activeSection.section.title}
          </p>
        )}
      </div>
    </div>
  );
};

export default ProductLineOverviewPanel;
