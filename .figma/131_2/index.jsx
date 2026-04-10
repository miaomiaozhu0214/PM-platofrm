import React from 'react';

import styles from './index.module.scss';

const Component = () => {
  return (
    <div className={styles.container}>
      <div className={styles.modal}>
        <div className={styles.heading2}>
          <p className={styles.text}>删除文档</p>
        </div>
        <div className={styles.button}>
          <img src="../image/mn2hwdes-2yty6or.svg" className={styles.icon} />
        </div>
      </div>
      <p className={styles.text2}>确定删除当前文档吗？</p>
      <div className={styles.autoWrapper}>
        <div className={styles.button2}>
          <p className={styles.text3}>取消</p>
        </div>
        <div className={styles.button3}>
          <p className={styles.text4}>确认</p>
        </div>
      </div>
    </div>
  );
}

export default Component;
