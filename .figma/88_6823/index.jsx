import React from 'react';

import styles from './index.module.scss';

const Component = () => {
  return (
    <div className={styles.frame}>
      <div className={styles.docFormModal3}>
        <div className={styles.sidebar}>
          <div className={styles.layout}>
            <div className={styles.container}>
              <img src="../image/mmwwa8aa-tl3picd.svg" className={styles.icon} />
            </div>
            <div className={styles.heading1}>
              <p className={styles.figmaMake}>Figma Make</p>
            </div>
          </div>
          <div className={styles.layout2}>
            <div className={styles.link}>
              <img src="../image/mmwwa8aa-zuro0tj.svg" className={styles.icon2} />
              <p className={styles.text}>仪表盘</p>
            </div>
            <div className={styles.link2}>
              <img src="../image/mmwwa8aa-wschv47.svg" className={styles.icon2} />
              <p className={styles.text}>产品线管理</p>
            </div>
            <div className={styles.link2}>
              <img src="../image/mmwwa8aa-q3aqefs.svg" className={styles.icon2} />
              <p className={styles.text}>全量功能库</p>
            </div>
            <div className={styles.link3}>
              <div className={styles.container2} />
              <img src="../image/mmwwa8aa-vynjeyz.svg" className={styles.icon3} />
              <p className={styles.text2}>迭代管理</p>
            </div>
            <div className={styles.link4}>
              <img src="../image/mmwwa8aa-v04lh16.svg" className={styles.icon2} />
              <p className={styles.text}>冲突检测</p>
            </div>
            <div className={styles.link4}>
              <img src="../image/mmwwa8aa-pb6kiru.svg" className={styles.icon2} />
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
                <img src="../image/mmwwa8aa-tft1tx0.svg" className={styles.icon4} />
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
              <img src="../image/mmwwa8aa-qm0b7c7.svg" className={styles.icon5} />
              <p className={styles.text8}>上传新需求文档</p>
            </div>
          </div>
          <div className={styles.container10}>
            <div className={styles.button3}>
              <p className={styles.text9}>电商交易核心</p>
              <div className={styles.container9} />
            </div>
            <p className={styles.text10}>会员成长系统</p>
          </div>
          <div className={styles.container13}>
            <div className={styles.card}>
              <div className={styles.heading2}>
                <img src="../image/mmwwa8aa-l8r7r6x.svg" className={styles.icon2} />
                <p className={styles.text11}>当前合并需求基准</p>
              </div>
              <div className={styles.container11}>
                <p className={styles.text12}>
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
                </p>
              </div>
            </div>
            <div className={styles.card2}>
              <div className={styles.iterations} />
              <div className={styles.iterations6}>
                <div className={styles.table}>
                  <div className={styles.tableBody}>
                    <div className={styles.tableRow}>
                      <div className={styles.iterations2}>
                        <p className={styles.text7}>调整购物车库存锁定策略</p>
                      </div>
                      <div className={styles.iterations3}>
                        <div className={styles.badge}>
                          <img
                            src="../image/mmwwa8aa-j8t981i.svg"
                            className={styles.icon6}
                          />
                          <p className={styles.text13}>有冲突</p>
                        </div>
                      </div>
                      <p className={styles.a03181527}>03-18 15:27</p>
                      <div className={styles.container12}>
                        <div className={styles.button4}>
                          <img
                            src="../image/mmwwa8aa-s9bfn7m.svg"
                            className={styles.icon4}
                          />
                        </div>
                        <div className={styles.button4}>
                          <img
                            src="../image/mmwwa8aa-ll622d4.svg"
                            className={styles.icon4}
                          />
                        </div>
                      </div>
                    </div>
                    <div className={styles.tableRow2}>
                      <div className={styles.iterations4}>
                        <p className={styles.text7}>
                          秒杀链路优化，库存扣减逻辑重构
                        </p>
                      </div>
                      <div className={styles.iterations5}>
                        <div className={styles.badge2}>
                          <img
                            src="../image/mmwwa8aa-a8yb8gp.svg"
                            className={styles.icon6}
                          />
                          <p className={styles.text14}>已合并</p>
                        </div>
                      </div>
                      <p className={styles.a03171627}>03-17 16:27</p>
                      <div className={styles.button5}>
                        <img
                          src="../image/mmwwa8aa-idi34b3.svg"
                          className={styles.icon4}
                        />
                      </div>
                    </div>
                  </div>
                  <div className={styles.tableRow3}>
                    <p className={styles.text15}>核心内容</p>
                    <p className={styles.text16}>状态</p>
                    <p className={styles.text17}>操作时间</p>
                    <p className={styles.text18}>操作</p>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
        <div className={styles.container23}>
          <div className={styles.container22}>
            <div className={styles.docFormModal}>
              <div className={styles.container14}>
                <div className={styles.heading22}>
                  <img
                    src="../image/mmwwa8aa-07arccx.svg"
                    className={styles.icon7}
                  />
                  <p className={styles.text19}>编辑迭代文档</p>
                </div>
                <div className={styles.paragraph2}>
                  <p className={styles.text20}>
                    上传后系统将通过 Kimi K2.5
                    模型与该产品线当前合并版本进行冲突比对
                  </p>
                </div>
              </div>
              <div className={styles.button6}>
                <img src="../image/mmwwa8aa-5gx1hik.svg" className={styles.icon8} />
              </div>
            </div>
            <div className={styles.form}>
              <div className={styles.container15}>
                <div className={styles.label}>
                  <p className={styles.text23}>
                    <span className={styles.text21}>所属产品线&nbsp;</span>
                    <span className={styles.text22}>*</span>
                  </p>
                </div>
                <div className={styles.dropdown} />
              </div>
              <div className={styles.container17}>
                <div className={styles.label2}>
                  <p className={styles.text25}>
                    <span className={styles.text21}>文档上传 (Word/PDF)&nbsp;</span>
                    <span className={styles.text24}>(不修改则无需重新上传)</span>
                  </p>
                </div>
                <div className={styles.container16}>
                  <img
                    src="../image/mmwwa8aa-qyeemoh.svg"
                    className={styles.icon9}
                  />
                  <div className={styles.paragraph3}>
                    <p className={styles.text21}>
                      当前文档: 双十一大促需求v2.docx (点击可重新上传)
                    </p>
                  </div>
                  <div className={styles.paragraph4}>
                    <p className={styles.text26}>支持 .docx, .pdf 格式</p>
                  </div>
                </div>
              </div>
              <div className={styles.container21}>
                <div className={styles.autoWrapper}>
                  <div className={styles.container18}>
                    <div className={styles.label3}>
                      <p className={styles.text23}>
                        <span className={styles.text21}>项目名称&nbsp;</span>
                        <span className={styles.text22}>*</span>
                      </p>
                    </div>
                    <div className={styles.textInput}>
                      <p className={styles.text27}>2024双十一大促</p>
                    </div>
                  </div>
                  <div className={styles.container19}>
                    <div className={styles.label4}>
                      <p className={styles.text23}>
                        <span className={styles.text21}>JIRA号&nbsp;</span>
                        <span className={styles.text22}>*</span>
                      </p>
                    </div>
                    <div className={styles.textInput2}>
                      <p className={styles.eC1002}>EC-1002</p>
                    </div>
                  </div>
                </div>
                <div className={styles.container20}>
                  <div className={styles.label5}>
                    <p className={styles.text23}>
                      <span className={styles.text21}>核心内容描述&nbsp;</span>
                      <span className={styles.text22}>*</span>
                    </p>
                  </div>
                  <div className={styles.textArea}>
                    <p className={styles.text28}>
                      简述该需求的核心改动或新增功能点...
                    </p>
                  </div>
                </div>
              </div>
            </div>
            <div className={styles.docFormModal2}>
              <div className={styles.button7}>
                <p className={styles.text29}>取消</p>
              </div>
              <div className={styles.button8}>
                <img src="../image/mmwwa8aa-qm0b7c7.svg" className={styles.icon5} />
                <p className={styles.text8}>保存并比对</p>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

export default Component;
