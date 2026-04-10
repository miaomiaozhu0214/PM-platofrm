// ============================================================
// 链数一期需求文档 - Neo4j 知识图谱
// 文档版本: V1.8  撰写人: 李威明
// ============================================================
// 使用说明：在 Neo4j Browser 中粘贴执行，或使用 cypher-shell 导入
// 建议先执行 MATCH (n) DETACH DELETE n; 清空数据库
// ============================================================


// ============================================================
// 第一部分：清空并创建约束/索引
// ============================================================
// MATCH (n) DETACH DELETE n;

CREATE CONSTRAINT IF NOT EXISTS FOR (n:项目) REQUIRE n.id IS UNIQUE;
CREATE CONSTRAINT IF NOT EXISTS FOR (n:角色) REQUIRE n.id IS UNIQUE;
CREATE CONSTRAINT IF NOT EXISTS FOR (n:功能模块) REQUIRE n.id IS UNIQUE;
CREATE CONSTRAINT IF NOT EXISTS FOR (n:业务流程) REQUIRE n.id IS UNIQUE;
CREATE CONSTRAINT IF NOT EXISTS FOR (n:业务实体) REQUIRE n.id IS UNIQUE;
CREATE CONSTRAINT IF NOT EXISTS FOR (n:规则) REQUIRE n.id IS UNIQUE;
CREATE CONSTRAINT IF NOT EXISTS FOR (n:系统平台) REQUIRE n.id IS UNIQUE;
CREATE CONSTRAINT IF NOT EXISTS FOR (n:企业类型) REQUIRE n.id IS UNIQUE;
CREATE CONSTRAINT IF NOT EXISTS FOR (n:单据) REQUIRE n.id IS UNIQUE;
CREATE CONSTRAINT IF NOT EXISTS FOR (n:息费类型) REQUIRE n.id IS UNIQUE;


// ============================================================
// 第二部分：项目节点
// ============================================================

CREATE (p:项目 {
  id: "proj_001",
  name: "链数一期",
  version: "V1.8",
  author: "李威明",
  company: "中企云链（北京）金融信息服务有限公司",
  type: "新产品",
  tags: "数据确真、融资申请、还款清分",
  status: "需求阶段"
});


// ============================================================
// 第三部分：系统平台节点
// ============================================================

CREATE (s1:系统平台 { id: "sys_001", name: "云链Web前台", type: "前台" });
CREATE (s2:系统平台 { id: "sys_002", name: "云链Web后台", type: "后台" });
CREATE (s3:系统平台 { id: "sys_003", name: "云信产品", type: "现有产品", desc: "公司主力产品，链数的补充参考" });
CREATE (s4:系统平台 { id: "sys_004", name: "云数产品", type: "现有产品", desc: "链数脱胎于云数付款计划阶段模式" });
CREATE (s5:系统平台 { id: "sys_005", name: "云保全", type: "外部服务", desc: "文件签章云存证服务" });
CREATE (s6:系统平台 { id: "sys_006", name: "用户中心", type: "基础服务", desc: "统一用户权限与认证服务" });
CREATE (s7:系统平台 { id: "sys_007", name: "云租平台", type: "基础服务", desc: "企业类型与角色配置平台" });


// ============================================================
// 第四部分：角色节点
// ============================================================

CREATE (r1:角色 { id: "role_001", name: "核心企业用户", desc: "供应链上资信较好的大型央国企，拥有充盈授信额度" });
CREATE (r2:角色 { id: "role_002", name: "供应商用户", desc: "直接为核心企业提供产品、原材料或服务的企业" });
CREATE (r3:角色 { id: "role_003", name: "运营人员", desc: "数字金融部相关人员，负责后台配置和资料审核" });
CREATE (r4:角色 { id: "role_004", name: "审单人员", desc: "保理部门工作人员，负责对融资申请进行审核" });
CREATE (r5:角色 { id: "role_005", name: "资金方", desc: "提供资金支持和融资服务的金融机构或投资者" });
CREATE (r6:角色 { id: "role_006", name: "云链后台用户", desc: "后台运营配置人员" });


// ============================================================
// 第五部分：企业类型节点
// ============================================================

CREATE (et1:企业类型 { id: "et_001", name: "链数供应商", trigger: "完成链数产品开通" });
CREATE (et2:企业类型 { id: "et_002", name: "链数核心企业", trigger: "后台完成确真规则配置" });
CREATE (et3:企业类型 { id: "et_003", name: "链数资金方", trigger: "后台完成金融产品配置" });
CREATE (et4:企业类型 { id: "et_004", name: "链数运营方", trigger: "确真规则配置中关联运营方企业" });


// ============================================================
// 第六部分：业务流程节点
// ============================================================

CREATE (bf1:业务流程 { id: "flow_001", name: "注册开通配置阶段", order: 1, desc: "三方协议签署、用户注册、产品开通、平台配置" });
CREATE (bf2:业务流程 { id: "flow_002", name: "数据确真阶段", order: 2, desc: "链数数据导入/录入、核心企业确真、付款承诺函签署" });
CREATE (bf3:业务流程 { id: "flow_003", name: "融资申请阶段", order: 3, desc: "供应商建档、提交融资申请、运营预审、审单审核、资方放款" });
CREATE (bf4:业务流程 { id: "flow_004", name: "融资缴费流程", order: 4, desc: "运营创建缴费单、供应商线下缴费、上传凭证、后台审核" });
CREATE (bf5:业务流程 { id: "flow_005", name: "还款清分阶段", order: 5, desc: "生成还款明细表、核心企业打款至清分账户（本期半线下）" });


// ============================================================
// 第七部分：业务实体/核心概念节点
// ============================================================

CREATE (be1:业务实体 { id: "be_001", name: "链数数据", desc: "核心企业与供应商交易形成应收账款对应的数据" });
CREATE (be2:业务实体 { id: "be_002", name: "额度发起企业", desc: "在资方有较好资信水平的核心企业，银行授予高额授信额度" });
CREATE (be3:业务实体 { id: "be_003", name: "确真额度", desc: "经数据确真后可用于融资的额度" });
CREATE (be4:业务实体 { id: "be_004", name: "投资额度", desc: "资方授予额度发起企业的融资额度" });
CREATE (be5:业务实体 { id: "be_005", name: "供应商白名单", desc: "核心企业维护的可参与链数业务的供应商列表" });
CREATE (be6:业务实体 { id: "be_006", name: "付款承诺函", desc: "核心企业签署、明确付款义务的法律文件" });
CREATE (be7:业务实体 { id: "be_007", name: "确真规则", desc: "核心企业进行数据确真的规则和模板配置" });
CREATE (be8:业务实体 { id: "be_008", name: "金融产品", desc: "资方通道维度的金融产品配置" });
CREATE (be9:业务实体 { id: "be_009", name: "融资方案", desc: "具体融资参数的配置方案，包含息费、账户等信息" });
CREATE (be10:业务实体 { id: "be_010", name: "清分账户", desc: "核心企业打款目标账户，用于后续清分至各方" });
CREATE (be11:业务实体 { id: "be_011", name: "应收账款", desc: "供应商对核心企业的应收账款，是链数数据的核心内容" });


// ============================================================
// 第八部分：单据节点
// ============================================================

CREATE (doc1:单据 { id: "doc_001", name: "链数数据", prefix: "LS", pattern: "LS+YYYYMMDD+00000N" });
CREATE (doc2:单据 { id: "doc_002", name: "待确真数据", prefix: "DT", pattern: "DT+YYYYMMDD+00000N" });
CREATE (doc3:单据 { id: "doc_003", name: "融资单", prefix: "LSBL", pattern: "LSBL+YYYYMMDD+00000N" });
CREATE (doc4:单据 { id: "doc_004", name: "建档申请", prefix: "LSJD", pattern: "LSJD+YYYYMMDD+0000N" });
CREATE (doc5:单据 { id: "doc_005", name: "缴费单", prefix: "JFD", pattern: "JFD-YYYYMMDD-00000N" });
CREATE (doc6:单据 { id: "doc_006", name: "金融产品方案", prefix: "LSJRCP", pattern: "LSJRCP+YYYYMMDD+00N" });
CREATE (doc7:单据 { id: "doc_007", name: "保理合同", prefix: "LSBL-", pattern: "LSBL-YYYYMMDD-0000N" });
CREATE (doc8:单据 { id: "doc_008", name: "最终还款明细表", prefix: "HKMX", pattern: "HKMX+链数数据编号" });


// ============================================================
// 第九部分：功能模块节点（后台运营）
// ============================================================

CREATE (fm1:功能模块 { id: "fm_001", name: "企业用户列表", terminal: "云链Web后台", location: "链数", permission: "云链后台用户", category: "后台运营" });
CREATE (fm2:功能模块 { id: "fm_002", name: "确真规则配置", terminal: "云链Web后台", location: "链数", permission: "云链后台用户", category: "后台运营" });
CREATE (fm3:功能模块 { id: "fm_003", name: "金融产品配置", terminal: "云链Web后台", location: "链数", permission: "云链后台用户", category: "后台运营" });
CREATE (fm4:功能模块 { id: "fm_004", name: "确真额度配置", terminal: "云链Web后台", location: "链数", permission: "云链后台用户", category: "后台运营" });
CREATE (fm5:功能模块 { id: "fm_005", name: "融资方案配置", terminal: "云链Web后台", location: "链数", permission: "云链后台用户", category: "后台运营" });
CREATE (fm6:功能模块 { id: "fm_006", name: "业务数据查看", terminal: "云链Web后台", location: "链数", permission: "云链后台用户", category: "后台运营" });
CREATE (fm7:功能模块 { id: "fm_007", name: "建档申请记录", terminal: "云链Web后台", location: "链数", permission: "云链后台用户", category: "后台运营" });
CREATE (fm8:功能模块 { id: "fm_008", name: "融资申请记录", terminal: "云链Web后台", location: "链数", permission: "云链后台用户", category: "后台运营" });
CREATE (fm9:功能模块 { id: "fm_009", name: "链数缴费记录", terminal: "云链Web后台", location: "链数", permission: "云链后台用户", category: "后台运营" });
CREATE (fm10:功能模块 { id: "fm_010", name: "还款进度（后台）", terminal: "云链Web后台", location: "链数", permission: "云链后台用户", category: "后台运营" });

// 核心企业功能模块
CREATE (fm11:功能模块 { id: "fm_011", name: "链数额度", terminal: "云链Web前台", location: "产品服务-链数-采购数据", permission: "核心企业用户", category: "核心企业" });
CREATE (fm12:功能模块 { id: "fm_012", name: "供应商白名单（核心企业）", terminal: "云链Web前台", location: "产品服务-链数-采购数据", permission: "核心企业用户", category: "核心企业" });
CREATE (fm13:功能模块 { id: "fm_013", name: "业务数据管理（核心企业）", terminal: "云链Web前台", location: "产品服务-链数-采购数据", permission: "核心企业用户", category: "核心企业" });
CREATE (fm14:功能模块 { id: "fm_014", name: "融资进展", terminal: "云链Web前台", location: "产品服务-链数-采购数据", permission: "核心企业用户", category: "核心企业" });
CREATE (fm15:功能模块 { id: "fm_015", name: "付款管理", terminal: "云链Web前台", location: "产品服务-链数-采购数据", permission: "核心企业用户", category: "核心企业" });

// 供应商功能模块
CREATE (fm16:功能模块 { id: "fm_016", name: "业务数据管理（供应商）", terminal: "云链Web前台", location: "产品服务-链数-销售数据", permission: "供应商用户", category: "供应商" });
CREATE (fm17:功能模块 { id: "fm_017", name: "融资申请", terminal: "云链Web前台", location: "产品服务-链数-销售数据", permission: "供应商用户", category: "供应商" });
CREATE (fm18:功能模块 { id: "fm_018", name: "建档进度", terminal: "云链Web前台", location: "产品服务-链数-销售数据", permission: "供应商用户", category: "供应商" });
CREATE (fm19:功能模块 { id: "fm_019", name: "缴费管理（供应商）", terminal: "云链Web前台", location: "产品服务-链数-销售数据", permission: "供应商用户", category: "供应商" });

// 前台运营功能模块
CREATE (fm20:功能模块 { id: "fm_020", name: "供应商白名单（运营）", terminal: "云链Web前台", location: "产品服务-链数运营", permission: "前台运营用户", category: "前台运营" });
CREATE (fm21:功能模块 { id: "fm_021", name: "业务数据管理（运营）", terminal: "云链Web前台", location: "产品服务-链数运营", permission: "前台运营用户", category: "前台运营" });
CREATE (fm22:功能模块 { id: "fm_022", name: "建档申请管理（运营）", terminal: "云链Web前台", location: "产品服务-链数运营", permission: "前台运营用户", category: "前台运营" });
CREATE (fm23:功能模块 { id: "fm_023", name: "融资申请管理（运营）", terminal: "云链Web前台", location: "产品服务-链数运营", permission: "前台运营用户", category: "前台运营" });
CREATE (fm24:功能模块 { id: "fm_024", name: "缴费管理（运营）", terminal: "云链Web前台", location: "产品服务-链数运营", permission: "前台运营用户", category: "前台运营" });
CREATE (fm25:功能模块 { id: "fm_025", name: "还款进度（运营）", terminal: "云链Web前台", location: "产品服务-链数运营", permission: "前台运营用户", category: "前台运营" });

// 审单人员功能模块
CREATE (fm26:功能模块 { id: "fm_026", name: "链数融资审核", terminal: "云链Web前台", location: "产品服务-保理审单", permission: "前台审单人员", category: "前台审单" });

// 资金方功能模块
CREATE (fm27:功能模块 { id: "fm_027", name: "建档申请管理（资金方）", terminal: "云链Web前台", location: "产品服务-链数", permission: "前台资金方", category: "前台资金方" });
CREATE (fm28:功能模块 { id: "fm_028", name: "融资申请管理（资金方）", terminal: "云链Web前台", location: "产品服务-链数", permission: "前台资金方", category: "前台资金方" });
CREATE (fm29:功能模块 { id: "fm_029", name: "还款管理", terminal: "云链Web前台", location: "产品服务-链数", permission: "前台资金方", category: "前台资金方" });


// ============================================================
// 第十部分：息费类型节点
// ============================================================

CREATE (fee1:息费类型 { id: "fee_001", name: "融资利息", collector: "资方", calc_methods: "年化、非年化" });
CREATE (fee2:息费类型 { id: "fee_002", name: "银行手续费", collector: "资方", calc_methods: "年化、非年化" });
CREATE (fee3:息费类型 { id: "fee_003", name: "保荐费", collector: "平台", calc_methods: "年化、非年化" });
CREATE (fee4:息费类型 { id: "fee_004", name: "平台手续费", collector: "平台", calc_methods: "年化、非年化", payment: "线下缴费" });
CREATE (fee5:息费类型 { id: "fee_005", name: "杂费", collector: "平台", calc_methods: "固定金额", payment: "线下缴费" });


// ============================================================
// 第十一部分：规则节点
// ============================================================

CREATE (rule1:规则 { id: "rule_001", name: "计划付款日计算规则", formula: "确真日期 + 申请期限（天），遇节假日提前至前一个工作日" });
CREATE (rule2:规则 { id: "rule_002", name: "融资申请截止日规则", formula: "min{计划付款日-7天, 确真日期+申请有效期}" });
CREATE (rule3:规则 { id: "rule_003", name: "融资到期日规则", formula: "计划付款日+1天，遇节假日顺延至后一个工作日" });
CREATE (rule4:规则 { id: "rule_004", name: "Ukey校验规则", desc: "统一使用用户中心Ukey校验，无审核岗/证书校验失败时toast提示" });
CREATE (rule5:规则 { id: "rule_005", name: "模糊搜索规则", desc: "超出4个字符执行，少于4个字符不执行" });
CREATE (rule6:规则 { id: "rule_006", name: "数据导入规则", desc: "首先校验模板字段是否一致，单次导入不可超500行" });
CREATE (rule7:规则 { id: "rule_007", name: "年化息费计算", formula: "息费 = 基数 × 息费率 × (期限/年计算天数)" });
CREATE (rule8:规则 { id: "rule_008", name: "非年化息费计算", formula: "息费 = 基数 × 息费率" });
CREATE (rule9:规则 { id: "rule_009", name: "固定金额息费计算", formula: "息费 = 固定值（与期限、金额无关）" });


// ============================================================
// 第十二部分：关系建立
// ============================================================

// --- 项目与系统平台 ---
MATCH (p:项目 {id:"proj_001"}), (s1:系统平台 {id:"sys_001"}) CREATE (p)-[:部署于]->(s1);
MATCH (p:项目 {id:"proj_001"}), (s2:系统平台 {id:"sys_002"}) CREATE (p)-[:部署于]->(s2);
MATCH (p:项目 {id:"proj_001"}), (s3:系统平台 {id:"sys_003"}) CREATE (p)-[:参考借鉴]->(s3);
MATCH (p:项目 {id:"proj_001"}), (s4:系统平台 {id:"sys_004"}) CREATE (p)-[:演变自]->(s4);
MATCH (p:项目 {id:"proj_001"}), (s5:系统平台 {id:"sys_005"}) CREATE (p)-[:集成]->(s5);
MATCH (p:项目 {id:"proj_001"}), (s6:系统平台 {id:"sys_006"}) CREATE (p)-[:依赖]->(s6);
MATCH (p:项目 {id:"proj_001"}), (s7:系统平台 {id:"sys_007"}) CREATE (p)-[:依赖]->(s7);

// --- 角色与企业类型 ---
MATCH (r1:角色 {id:"role_001"}), (et2:企业类型 {id:"et_002"}) CREATE (r1)-[:属于]->(et2);
MATCH (r2:角色 {id:"role_002"}), (et1:企业类型 {id:"et_001"}) CREATE (r2)-[:属于]->(et1);
MATCH (r3:角色 {id:"role_003"}), (et4:企业类型 {id:"et_004"}) CREATE (r3)-[:属于]->(et4);
MATCH (r5:角色 {id:"role_005"}), (et3:企业类型 {id:"et_003"}) CREATE (r5)-[:属于]->(et3);

// --- 业务流程顺序关系 ---
MATCH (f1:业务流程 {id:"flow_001"}), (f2:业务流程 {id:"flow_002"}) CREATE (f1)-[:下一步]->(f2);
MATCH (f2:业务流程 {id:"flow_002"}), (f3:业务流程 {id:"flow_003"}) CREATE (f2)-[:下一步]->(f3);
MATCH (f3:业务流程 {id:"flow_003"}), (f4:业务流程 {id:"flow_004"}) CREATE (f3)-[:并行]->(f4);
MATCH (f3:业务流程 {id:"flow_003"}), (f5:业务流程 {id:"flow_005"}) CREATE (f3)-[:下一步]->(f5);

// --- 角色参与业务流程 ---
MATCH (r1:角色 {id:"role_001"}), (f1:业务流程 {id:"flow_001"}) CREATE (r1)-[:参与 {action:"签署三方协议、完成注册配置"}]->(f1);
MATCH (r2:角色 {id:"role_002"}), (f1:业务流程 {id:"flow_001"}) CREATE (r2)-[:参与 {action:"注册开通链数服务"}]->(f1);
MATCH (r5:角色 {id:"role_005"}), (f1:业务流程 {id:"flow_001"}) CREATE (r5)-[:参与 {action:"签署三方协议"}]->(f1);

MATCH (r1:角色 {id:"role_001"}), (f2:业务流程 {id:"flow_002"}) CREATE (r1)-[:参与 {action:"数据确真、签署付款承诺函"}]->(f2);
MATCH (r2:角色 {id:"role_002"}), (f2:业务流程 {id:"flow_002"}) CREATE (r2)-[:参与 {action:"导入/录入链数数据"}]->(f2);
MATCH (r3:角色 {id:"role_003"}), (f2:业务流程 {id:"flow_002"}) CREATE (r3)-[:参与 {action:"代为导入数据"}]->(f2);

MATCH (r2:角色 {id:"role_002"}), (f3:业务流程 {id:"flow_003"}) CREATE (r2)-[:参与 {action:"提交建档申请、融资申请"}]->(f3);
MATCH (r3:角色 {id:"role_003"}), (f3:业务流程 {id:"flow_003"}) CREATE (r3)-[:参与 {action:"预审融资申请、创建缴费单"}]->(f3);
MATCH (r4:角色 {id:"role_004"}), (f3:业务流程 {id:"flow_003"}) CREATE (r4)-[:参与 {action:"审核融资申请"}]->(f3);
MATCH (r5:角色 {id:"role_005"}), (f3:业务流程 {id:"flow_003"}) CREATE (r5)-[:参与 {action:"查看审核、登记放款"}]->(f3);

MATCH (r2:角色 {id:"role_002"}), (f4:业务流程 {id:"flow_004"}) CREATE (r2)-[:参与 {action:"线下缴费、上传凭证"}]->(f4);
MATCH (r3:角色 {id:"role_003"}), (f4:业务流程 {id:"flow_004"}) CREATE (r3)-[:参与 {action:"创建缴费单、审核缴费"}]->(f4);

MATCH (r1:角色 {id:"role_001"}), (f5:业务流程 {id:"flow_005"}) CREATE (r1)-[:参与 {action:"根据还款明细表打款"}]->(f5);

// --- 角色与功能模块（使用权限） ---
MATCH (r6:角色 {id:"role_006"}), (fm1:功能模块 {id:"fm_001"}) CREATE (r6)-[:使用]->(fm1);
MATCH (r6:角色 {id:"role_006"}), (fm2:功能模块 {id:"fm_002"}) CREATE (r6)-[:使用]->(fm2);
MATCH (r6:角色 {id:"role_006"}), (fm3:功能模块 {id:"fm_003"}) CREATE (r6)-[:使用]->(fm3);
MATCH (r6:角色 {id:"role_006"}), (fm4:功能模块 {id:"fm_004"}) CREATE (r6)-[:使用]->(fm4);
MATCH (r6:角色 {id:"role_006"}), (fm5:功能模块 {id:"fm_005"}) CREATE (r6)-[:使用]->(fm5);
MATCH (r6:角色 {id:"role_006"}), (fm6:功能模块 {id:"fm_006"}) CREATE (r6)-[:使用]->(fm6);
MATCH (r6:角色 {id:"role_006"}), (fm7:功能模块 {id:"fm_007"}) CREATE (r6)-[:使用]->(fm7);
MATCH (r6:角色 {id:"role_006"}), (fm8:功能模块 {id:"fm_008"}) CREATE (r6)-[:使用]->(fm8);
MATCH (r6:角色 {id:"role_006"}), (fm9:功能模块 {id:"fm_009"}) CREATE (r6)-[:使用]->(fm9);
MATCH (r6:角色 {id:"role_006"}), (fm10:功能模块 {id:"fm_010"}) CREATE (r6)-[:使用]->(fm10);

MATCH (r1:角色 {id:"role_001"}), (fm11:功能模块 {id:"fm_011"}) CREATE (r1)-[:使用]->(fm11);
MATCH (r1:角色 {id:"role_001"}), (fm12:功能模块 {id:"fm_012"}) CREATE (r1)-[:使用]->(fm12);
MATCH (r1:角色 {id:"role_001"}), (fm13:功能模块 {id:"fm_013"}) CREATE (r1)-[:使用]->(fm13);
MATCH (r1:角色 {id:"role_001"}), (fm14:功能模块 {id:"fm_014"}) CREATE (r1)-[:使用]->(fm14);
MATCH (r1:角色 {id:"role_001"}), (fm15:功能模块 {id:"fm_015"}) CREATE (r1)-[:使用]->(fm15);

MATCH (r2:角色 {id:"role_002"}), (fm16:功能模块 {id:"fm_016"}) CREATE (r2)-[:使用]->(fm16);
MATCH (r2:角色 {id:"role_002"}), (fm17:功能模块 {id:"fm_017"}) CREATE (r2)-[:使用]->(fm17);
MATCH (r2:角色 {id:"role_002"}), (fm18:功能模块 {id:"fm_018"}) CREATE (r2)-[:使用]->(fm18);
MATCH (r2:角色 {id:"role_002"}), (fm19:功能模块 {id:"fm_019"}) CREATE (r2)-[:使用]->(fm19);

MATCH (r3:角色 {id:"role_003"}), (fm20:功能模块 {id:"fm_020"}) CREATE (r3)-[:使用]->(fm20);
MATCH (r3:角色 {id:"role_003"}), (fm21:功能模块 {id:"fm_021"}) CREATE (r3)-[:使用]->(fm21);
MATCH (r3:角色 {id:"role_003"}), (fm22:功能模块 {id:"fm_022"}) CREATE (r3)-[:使用]->(fm22);
MATCH (r3:角色 {id:"role_003"}), (fm23:功能模块 {id:"fm_023"}) CREATE (r3)-[:使用]->(fm23);
MATCH (r3:角色 {id:"role_003"}), (fm24:功能模块 {id:"fm_024"}) CREATE (r3)-[:使用]->(fm24);
MATCH (r3:角色 {id:"role_003"}), (fm25:功能模块 {id:"fm_025"}) CREATE (r3)-[:使用]->(fm25);

MATCH (r4:角色 {id:"role_004"}), (fm26:功能模块 {id:"fm_026"}) CREATE (r4)-[:使用]->(fm26);

MATCH (r5:角色 {id:"role_005"}), (fm27:功能模块 {id:"fm_027"}) CREATE (r5)-[:使用]->(fm27);
MATCH (r5:角色 {id:"role_005"}), (fm28:功能模块 {id:"fm_028"}) CREATE (r5)-[:使用]->(fm28);
MATCH (r5:角色 {id:"role_005"}), (fm29:功能模块 {id:"fm_029"}) CREATE (r5)-[:使用]->(fm29);

// --- 功能模块与业务实体的操作关系 ---
MATCH (fm2:功能模块 {id:"fm_002"}), (be7:业务实体 {id:"be_007"}) CREATE (fm2)-[:配置]->(be7);
MATCH (fm3:功能模块 {id:"fm_003"}), (be8:业务实体 {id:"be_008"}) CREATE (fm3)-[:配置]->(be8);
MATCH (fm4:功能模块 {id:"fm_004"}), (be3:业务实体 {id:"be_003"}) CREATE (fm4)-[:配置]->(be3);
MATCH (fm5:功能模块 {id:"fm_005"}), (be9:业务实体 {id:"be_009"}) CREATE (fm5)-[:配置]->(be9);
MATCH (fm11:功能模块 {id:"fm_011"}), (be4:业务实体 {id:"be_004"}) CREATE (fm11)-[:查看]->(be4);
MATCH (fm12:功能模块 {id:"fm_012"}), (be5:业务实体 {id:"be_005"}) CREATE (fm12)-[:管理]->(be5);
MATCH (fm13:功能模块 {id:"fm_013"}), (be1:业务实体 {id:"be_001"}) CREATE (fm13)-[:管理]->(be1);
MATCH (fm16:功能模块 {id:"fm_016"}), (be1:业务实体 {id:"be_001"}) CREATE (fm16)-[:管理]->(be1);
MATCH (fm17:功能模块 {id:"fm_017"}), (doc3:单据 {id:"doc_003"}) CREATE (fm17)-[:创建]->(doc3);
MATCH (fm18:功能模块 {id:"fm_018"}), (doc4:单据 {id:"doc_004"}) CREATE (fm18)-[:查看]->(doc4);

// --- 业务实体之间的关系 ---
MATCH (be1:业务实体 {id:"be_001"}), (be11:业务实体 {id:"be_011"}) CREATE (be1)-[:基于]->(be11);
MATCH (be3:业务实体 {id:"be_003"}), (be7:业务实体 {id:"be_007"}) CREATE (be3)-[:受控于]->(be7);
MATCH (be3:业务实体 {id:"be_003"}), (be4:业务实体 {id:"be_004"}) CREATE (be3)-[:关联]->(be4);
MATCH (be9:业务实体 {id:"be_009"}), (be8:业务实体 {id:"be_008"}) CREATE (be9)-[:属于]->(be8);
MATCH (be5:业务实体 {id:"be_005"}), (r2:角色 {id:"role_002"}) CREATE (be5)-[:包含]->(r2);

// --- 单据之间的生命周期关系 ---
MATCH (d1:单据 {id:"doc_001"}), (d3:单据 {id:"doc_003"}) CREATE (d1)-[:生成]->(d3);
MATCH (d4:单据 {id:"doc_004"}), (d3:单据 {id:"doc_003"}) CREATE (d4)-[:前置于]->(d3);
MATCH (d3:单据 {id:"doc_003"}), (d5:单据 {id:"doc_005"}) CREATE (d3)-[:关联]->(d5);
MATCH (d3:单据 {id:"doc_003"}), (d7:单据 {id:"doc_007"}) CREATE (d3)-[:关联]->(d7);
MATCH (d1:单据 {id:"doc_001"}), (d8:单据 {id:"doc_008"}) CREATE (d1)-[:生成]->(d8);
MATCH (d6:单据 {id:"doc_006"}), (d3:单据 {id:"doc_003"}) CREATE (d6)-[:配置]->(d3);

// --- 息费类型与规则 ---
MATCH (fee1:息费类型 {id:"fee_001"}), (rule7:规则 {id:"rule_007"}) CREATE (fee1)-[:支持]->(rule7);
MATCH (fee1:息费类型 {id:"fee_001"}), (rule8:规则 {id:"rule_008"}) CREATE (fee1)-[:支持]->(rule8);
MATCH (fee2:息费类型 {id:"fee_002"}), (rule7:规则 {id:"rule_007"}) CREATE (fee2)-[:支持]->(rule7);
MATCH (fee2:息费类型 {id:"fee_002"}), (rule8:规则 {id:"rule_008"}) CREATE (fee2)-[:支持]->(rule8);
MATCH (fee3:息费类型 {id:"fee_003"}), (rule7:规则 {id:"rule_007"}) CREATE (fee3)-[:支持]->(rule7);
MATCH (fee3:息费类型 {id:"fee_003"}), (rule8:规则 {id:"rule_008"}) CREATE (fee3)-[:支持]->(rule8);
MATCH (fee4:息费类型 {id:"fee_004"}), (rule7:规则 {id:"rule_007"}) CREATE (fee4)-[:支持]->(rule7);
MATCH (fee4:息费类型 {id:"fee_004"}), (rule8:规则 {id:"rule_008"}) CREATE (fee4)-[:支持]->(rule8);
MATCH (fee5:息费类型 {id:"fee_005"}), (rule9:规则 {id:"rule_009"}) CREATE (fee5)-[:支持]->(rule9);

// --- 规则与业务实体的关联 ---
MATCH (rule1:规则 {id:"rule_001"}), (be1:业务实体 {id:"be_001"}) CREATE (rule1)-[:约束]->(be1);
MATCH (rule2:规则 {id:"rule_002"}), (be1:业务实体 {id:"be_001"}) CREATE (rule2)-[:约束]->(be1);
MATCH (rule3:规则 {id:"rule_003"}), (doc3:单据 {id:"doc_003"}) CREATE (rule3)-[:约束]->(doc3);
MATCH (rule4:规则 {id:"rule_004"}), (bf2:业务流程 {id:"flow_002"}) CREATE (rule4)-[:应用于]->(bf2);
MATCH (rule4:规则 {id:"rule_004"}), (bf3:业务流程 {id:"flow_003"}) CREATE (rule4)-[:应用于]->(bf3);
MATCH (rule6:规则 {id:"rule_006"}), (be1:业务实体 {id:"be_001"}) CREATE (rule6)-[:约束]->(be1);

// --- 项目与业务流程 ---
MATCH (p:项目 {id:"proj_001"}), (f1:业务流程 {id:"flow_001"}) CREATE (p)-[:包含流程]->(f1);
MATCH (p:项目 {id:"proj_001"}), (f2:业务流程 {id:"flow_002"}) CREATE (p)-[:包含流程]->(f2);
MATCH (p:项目 {id:"proj_001"}), (f3:业务流程 {id:"flow_003"}) CREATE (p)-[:包含流程]->(f3);
MATCH (p:项目 {id:"proj_001"}), (f4:业务流程 {id:"flow_004"}) CREATE (p)-[:包含流程]->(f4);
MATCH (p:项目 {id:"proj_001"}), (f5:业务流程 {id:"flow_005"}) CREATE (p)-[:包含流程]->(f5);

// --- 项目与功能模块 ---
MATCH (p:项目 {id:"proj_001"}), (fm1:功能模块 {id:"fm_001"}) CREATE (p)-[:包含功能]->(fm1);
MATCH (p:项目 {id:"proj_001"}), (fm11:功能模块 {id:"fm_011"}) CREATE (p)-[:包含功能]->(fm11);
MATCH (p:项目 {id:"proj_001"}), (fm17:功能模块 {id:"fm_017"}) CREATE (p)-[:包含功能]->(fm17);
MATCH (p:项目 {id:"proj_001"}), (fm26:功能模块 {id:"fm_026"}) CREATE (p)-[:包含功能]->(fm26);
MATCH (p:项目 {id:"proj_001"}), (fm27:功能模块 {id:"fm_027"}) CREATE (p)-[:包含功能]->(fm27);

// --- 功能模块部署平台 ---
MATCH (fm1:功能模块 {id:"fm_001"}), (s2:系统平台 {id:"sys_002"}) CREATE (fm1)-[:部署于]->(s2);
MATCH (fm11:功能模块 {id:"fm_011"}), (s1:系统平台 {id:"sys_001"}) CREATE (fm11)-[:部署于]->(s1);
MATCH (fm17:功能模块 {id:"fm_017"}), (s1:系统平台 {id:"sys_001"}) CREATE (fm17)-[:部署于]->(s1);


// ============================================================
// 第十三部分：常用查询示例（注释形式）
// ============================================================

// 查询所有角色及其可使用的功能模块：
// MATCH (r:角色)-[:使用]->(fm:功能模块) RETURN r.name AS 角色, collect(fm.name) AS 功能列表;

// 查询完整业务流程链：
// MATCH path = (f:业务流程)-[:下一步*]->(end:业务流程) WHERE NOT (f)<-[:下一步]-() RETURN path;

// 查询融资单的完整关联链路：
// MATCH (d:单据 {name:"融资单"})-[r]-(n) RETURN d, r, n;

// 查询某角色的所有功能权限：
// MATCH (r:角色 {name:"供应商用户"})-[:使用]->(fm:功能模块) RETURN fm.name, fm.location;

// 查询所有息费类型及其计算规则：
// MATCH (f:息费类型)-[:支持]->(r:规则) RETURN f.name AS 息费类型, r.name AS 计算方式, r.formula AS 公式;

// 查询数据确真阶段的参与角色：
// MATCH (r:角色)-[:参与]->(f:业务流程 {name:"数据确真阶段"}) RETURN r.name, r.desc;

// 查询项目依赖的所有系统平台：
// MATCH (p:项目)-[rel]->(s:系统平台) RETURN p.name, type(rel) AS 关系类型, s.name;
