import React from 'react';

import styles from './index.module.scss';

const Component = () => {
  return (
    <div className={styles.frame}>
      <div className={styles.autoWrapper}>
        <div className={styles.container} />
        <div className={styles.container2} />
      </div>
      <div className={styles.cx}>
        <div className={styles.container4}>
          <div className={styles.container3}>
            <img src="../image/mmuczpvy-inbq5ua.svg" className={styles.icon} />
          </div>
        </div>
        <div className={styles.container5}>
          <div className={styles.heading1}>
            <p className={styles.text}>智能迭代管理平台</p>
          </div>
          <div className={styles.paragraph}>
            <p className={styles.text2}>登录您的账号以继续</p>
          </div>
        </div>
        <div className={styles.form}>
          <div className={styles.container7}>
            <div className={styles.label}>
              <p className={styles.text3}>用户名</p>
            </div>
            <div className={styles.textInput}>
              <p className={styles.text4}>admin 或 user</p>
              <div className={styles.container6}>
                <img src="../image/mmuczpvy-rybcko0.svg" className={styles.icon2} />
              </div>
            </div>
          </div>
          <div className={styles.container8}>
            <div className={styles.label2}>
              <p className={styles.text3}>密码</p>
            </div>
            <div className={styles.textInput}>
              <p className={styles.text4}>••••••••</p>
              <div className={styles.container6}>
                <img src="../image/mmuczpvy-za80ktx.svg" className={styles.icon2} />
              </div>
            </div>
          </div>
          <div className={styles.button}>
            <p className={styles.text5}>登录系统</p>
            <img src="../image/mmuczpvy-tl0vcby.svg" className={styles.icon3} />
          </div>
        </div>
      </div>
      <div className={styles.container9} />
    </div>
  );
}

export default Component;
