import React from 'react';

import styles from './index.module.scss';

const Component = () => {
  return (
    <div className={styles.container}>
      <div className={styles.modal}>
        <div className={styles.heading2}>
          <p className={styles.text}>删除产品线</p>
        </div>
        <div className={styles.button}>
          <img src="../image/mmvcaczv-1j2h8p6.svg" className={styles.icon} />
        </div>
      </div>
      <p className={styles.text5}>
        <span className={styles.text2}>确定删除产品线</span>
        <span className={styles.text3}>&nbsp;</span>
        <span className={styles.text4}>链数</span>
        <span className={styles.text2}>
          &nbsp;吗？ 删除后无法恢复，且关联数据将不可见。
        </span>
      </p>
      <div className={styles.autoWrapper}>
        <div className={styles.button2}>
          <p className={styles.text6}>取消</p>
        </div>
        <div className={styles.button3}>
          <p className={styles.text7}>确认</p>
        </div>
      </div>
    </div>
  );
}

export default Component;
