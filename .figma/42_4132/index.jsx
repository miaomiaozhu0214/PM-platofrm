import React from 'react';

import styles from './index.module.scss';

const Component = () => {
  return (
    <div className={styles.frame}>
      <div className={styles.layout4}>
        <div className={styles.sidebar}>
          <div className={styles.layout}>
            <div className={styles.container}>
              <img src="../image/mmvrzpz9-jq8h1ki.svg" className={styles.icon} />
            </div>
            <div className={styles.heading1}>
              <p className={styles.figmaMake}>Figma Make</p>
            </div>
          </div>
          <div className={styles.layout2}>
            <div className={styles.link}>
              <img src="../image/mmvrzpz9-8ytb5ex.svg" className={styles.icon2} />
              <p className={styles.text}>仪表盘</p>
            </div>
            <div className={styles.link2}>
              <img src="../image/mmvrzpz9-wo6h250.svg" className={styles.icon2} />
              <p className={styles.text}>产品线管理</p>
            </div>
            <div className={styles.link2}>
              <img src="../image/mmvrzpz9-zz3mv7l.svg" className={styles.icon2} />
              <p className={styles.text}>全量功能库</p>
            </div>
            <div className={styles.link3}>
              <div className={styles.container2} />
              <img src="../image/mmvrzpz9-ud5kzdq.svg" className={styles.icon3} />
              <p className={styles.text2}>迭代管理</p>
            </div>
            <div className={styles.link4}>
              <img src="../image/mmvrzpz9-nortykd.svg" className={styles.icon2} />
              <p className={styles.text}>冲突检测</p>
            </div>
            <div className={styles.link4}>
              <img src="../image/mmvrzpz9-lbkjs87.svg" className={styles.icon2} />
              <p className={styles.text}>用户管理</p>
            </div>
          </div>
          <div className={styles.layout3}>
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
                <img src="../image/mmvrzpz9-h883n1v.svg" className={styles.icon4} />
              </div>
            </div>
          </div>
        </div>
        <div className={styles.iterations7}>
          <div className={styles.container8}>
            <div className={styles.container7}>
              <div className={styles.heading12}>
                <p className={styles.text6}>迭代管理</p>
              </div>
              <div className={styles.paragraph}>
                <p className={styles.text7}>
                  上传迭代需求文档并与当前合并基准版本比对，确保无逻辑冲突。
                </p>
              </div>
            </div>
            <div className={styles.button2}>
              <img src="../image/mmvrzpz9-i5mubj4.svg" className={styles.icon5} />
              <p className={styles.text8}>上传新需求文档</p>
            </div>
          </div>
          <div className={styles.container10}>
            <div className={styles.button3}>
              <p className={styles.text9}>电商交易核心</p>
              <div className={styles.container9} />
            </div>
            <p className={styles.text10}>会员成长系统</p>
            <p className={styles.text10}>营销活动引擎</p>
            <p className={styles.text11}>供应链协同</p>
            <p className={styles.text10}>客服售后工单</p>
          </div>
          <div className={styles.container18}>
            <div className={styles.card}>
              <div className={styles.iterations}>
                <div className={styles.heading2}>
                  <img
                    src="../image/mmvrzpz9-ebsa40l.svg"
                    className={styles.icon6}
                  />
                  <p className={styles.text12}>当前合并需求基准</p>
                </div>
                <div className={styles.container11}>
                  <div className={styles.badge}>
                    <p className={styles.text13}>最新基线</p>
                  </div>
                  <div className={styles.button4}>
                    <img
                      src="../image/mmvrzpz9-ep08mbw.svg"
                      className={styles.icon4}
                    />
                  </div>
                </div>
              </div>
              <div className={styles.container12}>
                <p className={styles.text14}>
                  # 电商交易核心需求文档 (当前基准版本)
                  <br />
                  <br />
                  ## 1. 核心订单链路
                  <br />
                  用户下单时系统首先进行风险检查，通过后开始执行锁定库存。锁定库存时间为15分钟，超时未支付则自动释放。
                  <br />
                  <br />
                  ## 2. 支付逻辑
                  <br />
                  支持微信、支付宝及余额混合支付...
                  <br />
                  <br />
                  呵呵呵
                  <br />
                  <br />
                  ## 冲突合并记录
                  <br />
                  解决了与历史逻辑的冲突。最终合并内容：
                  <br />
                  加入购物车时锁定库存，15分钟释放
                </p>
              </div>
            </div>
            <div className={styles.card2}>
              <div className={styles.heading22}>
                <img src="../image/mmvrzpz9-qmu06ku.svg" className={styles.icon2} />
                <p className={styles.text15}>文档上传记录</p>
              </div>
              <div className={styles.iterations6}>
                <div className={styles.table}>
                  <div className={styles.tableRow}>
                    <p className={styles.text16}>文档名称</p>
                    <div className={styles.autoWrapper}>
                      <p className={styles.text17}>项目与JIRA</p>
                      <p className={styles.text18}>核心内容</p>
                    </div>
                    <p className={styles.text19}>状态</p>
                    <p className={styles.text20}>操作时间</p>
                    <p className={styles.text21}>操作</p>
                  </div>
                  <div className={styles.tableBody}>
                    <div className={styles.tableRow2}>
                      <div className={styles.container15}>
                        <div className={styles.container13}>
                          <img
                            src="../image/mmvrzpz9-2571guy.svg"
                            className={styles.icon4}
                          />
                        </div>
                        <div className={styles.container14}>
                          <div className={styles.paragraph2}>
                            <p className={styles.text22}>双十一大促需求v2.docx</p>
                          </div>
                          <div className={styles.paragraph3}>
                            <p className={styles.text23}>目标版本</p>
                          </div>
                        </div>
                      </div>
                      <div className={styles.autoWrapper2}>
                        <div className={styles.container16}>
                          <div className={styles.text25}>
                            <p className={styles.text24}>2024双十一大促</p>
                          </div>
                          <div className={styles.text26}>
                            <p className={styles.eC1002}>EC-1002</p>
                          </div>
                        </div>
                        <div className={styles.iterations2}>
                          <p className={styles.text7}>调整购物车库存锁定策略</p>
                        </div>
                      </div>
                      <div className={styles.iterations3}>
                        <div className={styles.badge2}>
                          <img
                            src="../image/mmvrzpz9-0klx2ve.svg"
                            className={styles.icon7}
                          />
                          <p className={styles.text27}>已合并</p>
                        </div>
                      </div>
                      <p className={styles.a03171458}>03-17 14:58</p>
                      <div className={styles.container17}>
                        <div className={styles.button5}>
                          <img
                            src="../image/mmvrzpz9-nvgz0vm.svg"
                            className={styles.icon4}
                          />
                        </div>
                        <div className={styles.button5}>
                          <img
                            src="../image/mmvrzpz9-mu82kyk.svg"
                            className={styles.icon4}
                          />
                        </div>
                      </div>
                    </div>
                    <div className={styles.tableRow3}>
                      <div className={styles.container15}>
                        <div className={styles.container13}>
                          <img
                            src="../image/mmvrzpz9-jl0i0ra.svg"
                            className={styles.icon4}
                          />
                        </div>
                        <div className={styles.container14}>
                          <div className={styles.paragraph2}>
                            <p className={styles.text22}>双十一大促需求v1.docx</p>
                          </div>
                          <div className={styles.paragraph3}>
                            <p className={styles.text23}>目标版本</p>
                          </div>
                        </div>
                      </div>
                      <div className={styles.autoWrapper3}>
                        <div className={styles.container16}>
                          <div className={styles.text25}>
                            <p className={styles.text24}>2024双十一大促</p>
                          </div>
                          <div className={styles.text26}>
                            <p className={styles.eC1002}>EC-1001</p>
                          </div>
                        </div>
                        <div className={styles.iterations4}>
                          <p className={styles.text7}>
                            秒杀链路优化，库存扣减逻辑重构
                          </p>
                        </div>
                      </div>
                      <div className={styles.iterations5}>
                        <div className={styles.badge2}>
                          <img
                            src="../image/mmvrzpz9-blra3yl.svg"
                            className={styles.icon7}
                          />
                          <p className={styles.text27}>已合并</p>
                        </div>
                      </div>
                      <p className={styles.a03161558}>03-16 15:58</p>
                      <div className={styles.container17}>
                        <div className={styles.button5}>
                          <img
                            src="../image/mmvrzpz9-cx2cnle.svg"
                            className={styles.icon4}
                          />
                        </div>
                        <div className={styles.button5}>
                          <img
                            src="../image/mmvrzpz9-7894va3.svg"
                            className={styles.icon4}
                          />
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
    </div>
  );
}

export default Component;
