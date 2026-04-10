import React from 'react';

import styles from './index.module.scss';

const Component = () => {
  return (
    <div className={styles.frame}>
      <div className={styles.layout4}>
        <div className={styles.sidebar}>
          <div className={styles.layout}>
            <div className={styles.container}>
              <img src="../image/mmvuja0m-a4e0vq6.svg" className={styles.icon} />
            </div>
            <p className={styles.text}>产品知识库管理平台</p>
          </div>
          <div className={styles.layout2}>
            <div className={styles.link}>
              <img src="../image/mmvuja0m-9tsby3q.svg" className={styles.icon2} />
              <p className={styles.text2}>仪表盘</p>
            </div>
            <div className={styles.link2}>
              <img src="../image/mmvuja0m-4i8te7b.svg" className={styles.icon2} />
              <p className={styles.text2}>产品线管理</p>
            </div>
            <div className={styles.link2}>
              <img src="../image/mmvuja0m-t4ajhkr.svg" className={styles.icon2} />
              <p className={styles.text2}>全量功能库</p>
            </div>
            <div className={styles.link3}>
              <div className={styles.container2} />
              <img src="../image/mmvuja0m-0fbkj40.svg" className={styles.icon3} />
              <p className={styles.text3}>迭代管理</p>
            </div>
            <div className={styles.link4}>
              <img src="../image/mmvuja0m-evyq0xg.svg" className={styles.icon2} />
              <p className={styles.text2}>冲突检测</p>
            </div>
            <div className={styles.link4}>
              <img src="../image/mmvuja0m-xkkxewg.svg" className={styles.icon2} />
              <p className={styles.text2}>用户管理</p>
            </div>
          </div>
          <div className={styles.layout3}>
            <div className={styles.container6}>
              <div className={styles.container5}>
                <div className={styles.container3}>
                  <p className={styles.a}>A</p>
                </div>
                <div className={styles.container4}>
                  <div className={styles.text4}>
                    <p className={styles.admin}>admin</p>
                  </div>
                  <div className={styles.text6}>
                    <p className={styles.text5}>管理员</p>
                  </div>
                </div>
              </div>
              <div className={styles.button}>
                <img src="../image/mmvuja0m-nt0j930.svg" className={styles.icon4} />
              </div>
            </div>
          </div>
        </div>
        <div className={styles.iterations3}>
          <div className={styles.container8}>
            <div className={styles.container7}>
              <div className={styles.heading1}>
                <p className={styles.text7}>迭代管理</p>
              </div>
              <div className={styles.paragraph}>
                <p className={styles.text8}>
                  上传迭代需求文档并与当前合并基准版本比对，确保无逻辑冲突。
                </p>
              </div>
            </div>
            <div className={styles.button2}>
              <img src="../image/mmvuja0m-9t3bpd5.svg" className={styles.icon5} />
              <p className={styles.text9}>上传新需求文档</p>
            </div>
          </div>
          <div className={styles.container10}>
            <p className={styles.text10}>电商交易核心</p>
            <p className={styles.text10}>会员成长系统</p>
            <div className={styles.button3}>
              <p className={styles.text11}>营销活动引擎</p>
              <div className={styles.container9} />
            </div>
            <p className={styles.text12}>供应链协同</p>
            <p className={styles.text10}>客服售后工单</p>
          </div>
          <div className={styles.container15}>
            <div className={styles.card}>
              <div className={styles.iterations}>
                <div className={styles.heading2}>
                  <img
                    src="../image/mmvuja0m-8r9mtpx.svg"
                    className={styles.icon6}
                  />
                  <p className={styles.text13}>当前合并需求基准</p>
                </div>
                <div className={styles.container11}>
                  <div className={styles.badge}>
                    <p className={styles.text14}>最新基线</p>
                  </div>
                  <div className={styles.button4}>
                    <img
                      src="../image/mmvuja0m-hzwdlpm.svg"
                      className={styles.icon4}
                    />
                  </div>
                </div>
              </div>
              <div className={styles.container12}>
                <img src="../image/mmvuja0m-kg2qfde.svg" className={styles.icon7} />
                <div className={styles.paragraph2}>
                  <p className={styles.text15}>当前产品线暂无合并的基准文档记录</p>
                </div>
                <div className={styles.paragraph3}>
                  <p className={styles.text16}>
                    上传文档处理成功后自动生成，或点击右上角编辑按钮手动创建
                  </p>
                </div>
              </div>
            </div>
            <div className={styles.card2}>
              <div className={styles.heading22}>
                <img src="../image/mmvuja0m-sx019ix.svg" className={styles.icon2} />
                <p className={styles.text17}>文档上传记录</p>
              </div>
              <div className={styles.iterations2}>
                <div className={styles.table}>
                  <div className={styles.tableRow}>
                    <p className={styles.text18}>文档名称</p>
                    <p className={styles.text19}>项目与JIRA</p>
                    <p className={styles.text20}>核心内容</p>
                    <p className={styles.text21}>状态</p>
                    <p className={styles.text22}>操作时间</p>
                    <p className={styles.text23}>操作</p>
                  </div>
                </div>
                <div className={styles.container14}>
                  <div className={styles.container13}>
                    <img
                      src="../image/mmvuja0m-czk84zb.svg"
                      className={styles.icon8}
                    />
                  </div>
                  <div className={styles.paragraph4}>
                    <p className={styles.text8}>暂无上传记录</p>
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
