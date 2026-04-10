import React from 'react';

import styles from './index.module.scss';

const Component = () => {
  return (
    <div className={styles.iterations}>
      <div className={styles.heading2}>
        <img src="../image/mnea2f8y-gji3czo.svg" className={styles.icon} />
        <p className={styles.text}>当前合并需求基准</p>
      </div>
      <div className={styles.container}>
        <div className={styles.badge}>
          <p className={styles.text2}>最新基线</p>
        </div>
        <div className={styles.button}>
          <img src="../image/mnea2f8y-39d0ibw.svg" className={styles.icon2} />
        </div>
        <div className={styles.button}>
          <img src="../image/mnea2f8y-uo598x4.svg" className={styles.icon2} />
        </div>
        <div className={styles.button}>
          <img src="../image/mnea2f8y-4em81md.svg" className={styles.icon2} />
        </div>
      </div>
    </div>
  );
}

export default Component;
