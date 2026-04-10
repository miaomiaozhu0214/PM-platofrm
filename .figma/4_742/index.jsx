import React from 'react';

import styles from './index.module.scss';

const Component = () => {
  return (
    <div className={styles.frame}>
      <div className={styles.eb4}>
        <div className={styles.sidebar}>
          <div className={styles.eb}>
            <div className={styles.container}>
              <img src="../image/mmyq9smn-9g3ul27.svg" className={styles.icon} />
            </div>
            <div className={styles.heading1}>
              <p className={styles.figmaMake}>Figma Make</p>
            </div>
          </div>
          <div className={styles.eb2}>
            <div className={styles.link}>
              <img src="../image/mmyq9smn-48z1l9o.svg" className={styles.icon2} />
              <p className={styles.text}>仪表盘</p>
            </div>
            <div className={styles.link2}>
              <img src="../image/mmyq9smn-wpfb8hy.svg" className={styles.icon2} />
              <p className={styles.text}>产品线管理</p>
            </div>
            <div className={styles.link2}>
              <img src="../image/mmyq9smn-hr3wqot.svg" className={styles.icon2} />
              <p className={styles.text}>全量功能库</p>
            </div>
            <div className={styles.link3}>
              <img src="../image/mmyq9smn-4qbtv4t.svg" className={styles.icon2} />
              <p className={styles.text}>迭代管理</p>
            </div>
            <div className={styles.link4}>
              <div className={styles.container2} />
              <img src="../image/mmyq9smn-h1ke5nf.svg" className={styles.icon3} />
              <p className={styles.text2}>冲突检测</p>
            </div>
            <div className={styles.link3}>
              <img src="../image/mmyq9smn-ptv9ipf.svg" className={styles.icon2} />
              <p className={styles.text}>用户管理</p>
            </div>
          </div>
          <div className={styles.eb3}>
            <div className={styles.container6}>
              <div className={styles.container5}>
                <div className={styles.container3}>
                  <p className={styles.a}>A</p>
                </div>
                <div className={styles.container4}>
                  <div className={styles.text3}>
                    <p className={styles.admin}>admin</p>
                  </div>
                  <div className={styles.text5}>
                    <p className={styles.text4}>管理员</p>
                  </div>
                </div>
              </div>
              <div className={styles.button}>
                <img src="../image/mmyq9smn-kxvj5rz.svg" className={styles.icon4} />
              </div>
            </div>
          </div>
        </div>
        <div className={styles.mx3}>
          <div className={styles.container7}>
            <div className={styles.heading12}>
              <img src="../image/mmyq9smn-pi94mpd.svg" className={styles.icon5} />
              <p className={styles.text6}>冲突检测与处理</p>
            </div>
            <div className={styles.paragraph}>
              <p className={styles.text7}>
                Kimi K2.5
                模型深度比对历史基线文档，为您标记出逻辑相悖、功能重复或存在隐患的内容，确保系统迭代的平滑性与一致性。
              </p>
            </div>
          </div>
          <div className={styles.container22}>
            <div className={styles.card}>
              <div className={styles.heading3}>
                <p className={styles.text8}>检测任务列表</p>
              </div>
              <div className={styles.mx}>
                <div className={styles.fl}>
                  <div className={styles.container8}>
                    <div className={styles.heading4}>
                      <p className={styles.text9}>双十一大促需求v2.docx</p>
                    </div>
                    <div className={styles.text11}>
                      <p className={styles.text10}>1 待处理</p>
                    </div>
                  </div>
                  <div className={styles.paragraph2}>
                    <p className={styles.text12}>项目: 2024双十一大促</p>
                  </div>
                  <div className={styles.container9}>
                    <div className={styles.text13}>
                      <p className={styles.eC1002}>EC-1002</p>
                    </div>
                    <img
                      src="../image/mmyq9smn-wit0jnz.svg"
                      className={styles.icon6}
                    />
                  </div>
                </div>
              </div>
            </div>
            <div className={styles.card2}>
              <div className={styles.container11}>
                <div className={styles.container10}>
                  <div className={styles.heading2}>
                    <p className={styles.text14}>双十一大促需求v2.docx</p>
                  </div>
                  <div className={styles.paragraph3}>
                    <p className={styles.text15}>所属产品线：</p>
                    <div className={styles.text17}>
                      <p className={styles.text16}>电商交易核心</p>
                    </div>
                    <div className={styles.text18}>
                      <p className={styles.a2}>|</p>
                    </div>
                    <p className={styles.text19}>项目：</p>
                    <div className={styles.text20}>
                      <p className={styles.text16}>2024双十一大促</p>
                    </div>
                  </div>
                </div>
                <div className={styles.ze}>
                  <p className={styles.text21}>待人工审核</p>
                </div>
              </div>
              <div className={styles.mx2}>
                <div className={styles.container21}>
                  <div className={styles.heading42}>
                    <div className={styles.text22}>
                      <p className={styles.a1}>1</p>
                    </div>
                    <p className={styles.text8}>库存扣减逻辑存在冲突</p>
                  </div>
                  <div className={styles.container20}>
                    <div className={styles.container17}>
                      <div className={styles.container13}>
                        <div className={styles.text24}>
                          <p className={styles.text23}>基线版本内容</p>
                        </div>
                        <div className={styles.container12}>
                          <p className={styles.text25}>
                            下单时预扣减库存，支付超时释放
                          </p>
                        </div>
                      </div>
                      <div className={styles.container14} />
                      <div className={styles.container16}>
                        <div className={styles.text27}>
                          <p className={styles.text26}>新提交版本内容</p>
                        </div>
                        <div className={styles.container15}>
                          <p className={styles.text28}>
                            加入购物车时锁定库存，15分钟释放
                          </p>
                        </div>
                      </div>
                    </div>
                    <div className={styles.container19}>
                      <div className={styles.container18}>
                        <div className={styles.label}>
                          <p className={styles.text16}>处理方案及合并结论</p>
                        </div>
                        <div className={styles.textArea}>
                          <p className={styles.text29}>
                            在此输入最终确定的业务逻辑并确认采纳...
                          </p>
                        </div>
                      </div>
                      <div className={styles.button2}>
                        <img
                          src="../image/mmyq9smn-vwhf4je.svg"
                          className={styles.icon7}
                        />
                        <p className={styles.text30}>确认合并修改</p>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

export default Component;
