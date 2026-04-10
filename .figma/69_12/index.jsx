import React from 'react';

import styles from './index.module.scss';

const Component = () => {
  return (
    <div className={styles.container}>
      <div className={styles.modal}>
        <div className={styles.heading2}>
          <p className={styles.text}>删除节点</p>
        </div>
        <div className={styles.button}>
          <img src="../image/mmvnqeyy-s7flybj.svg" className={styles.icon} />
        </div>
      </div>
      <p className={styles.text4}>
        <span className={styles.text2}>确定删除节点&nbsp;</span>
        <span className={styles.text3}>合同管理&nbsp;</span>
        <span className={styles.text2}>吗？这会删除其所有子节点。</span>
      </p>
      <div className={styles.autoWrapper}>
        <div className={styles.button2}>
          <p className={styles.text5}>取消</p>
        </div>
        <div className={styles.button3}>
          <p className={styles.text6}>确认</p>
        </div>
      </div>
    </div>
  );
}

export default Component;
