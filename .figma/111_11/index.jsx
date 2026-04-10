import React from 'react';

import styles from './index.module.scss';

const Component = () => {
  return (
    <div className={styles.container}>
      <div className={styles.heading2}>
        <img src="../image/mmx4ducq-oa8lf6u.svg" className={styles.icon} />
        <p className={styles.text}>上传需求文档进行比对</p>
      </div>
      <div className={styles.paragraph}>
        <p className={styles.text2}>
          上传后系统将通过 Kimi K2.5 模型与该产品线当前合并版本进行冲突比对
        </p>
      </div>
    </div>
  );
}

export default Component;
