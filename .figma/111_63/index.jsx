import React from 'react';

import styles from './index.module.scss';

const Component = () => {
  return (
    <div className={styles.docFormModal}>
      <div className={styles.button}>
        <p className={styles.text}>取消</p>
      </div>
      <div className={styles.button2}>
        <img src="../image/mmx4bo56-m0rqmpt.svg" className={styles.icon} />
        <p className={styles.text2}>保存并比对</p>
      </div>
    </div>
  );
}

export default Component;
