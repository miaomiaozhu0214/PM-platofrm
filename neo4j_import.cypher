MERGE (a:Entity {name: "链数数据", code: "ChainData", key_attributes: ["chainDataNo","supplierName","coreEnterpriseName","amount","term","interestMode"]})
MERGE (b:State {name: "待申请", code: "PendingApplication", is_terminal: false})
MERGE (a)-[r:HAS_STATUS {trigger_event: "数据导入/录入", operator: "供应商/核心企业/运营方"}]->(b);

MERGE (a:Action {name: "数据确真", code: "DataVerification", requires_ukey: true, requires_quota: true})
MERGE (b:State {name: "申请中", code: "Applying", precondition: "数据已推送至核心企业"})
MERGE (a)-[r:REQUIRES_STATE {validation_rules: ["企业状态正常","用户状态正常","Ukey校验通过","额度有效期内","申请金额<=可用额度"]}]->(b);

MERGE (a:Action {name: "数据确真", code: "DataVerification"})
MERGE (b:Entity {name: "链数数据"})
MERGE (a)-[r:AFFECTS {operation: "确认数据真实性", optional_action: "签署付款承诺函"}]->(b);

MERGE (a:Action {name: "数据确真"})
MERGE (b:State {name: "可融资", code: "FinancingAvailable", is_terminal: false, validity: "受融资申请截止日约束"})
MERGE (a)-[r:TRIGGERS {transition_condition: "确真成功且系统处理完成"}]->(b);

MERGE (a:Entity {name: "确真额度", code: "VerificationQuota", attributes: ["quotaName","totalAmount","allocatedAmount","usedAmount","validityPeriod"], mode: ["集团模式","核心企业模式"]})
MERGE (b:Person {name: "核心企业", role: "额度使用方"})
MERGE (a)-[r:ALLOCATED_TO {allocation_constraint: "分配额度>=已用额度", recovery_condition: "清分完成后额度恢复"}]->(b);

MERGE (a:Entity {name: "链数数据"})
MERGE (b:Entity {name: "确真额度"})
MERGE (a)-[r:USES {usage_type: "占用额度", amount: "申请金额"}]->(b);

MERGE (a:Action {name: "融资申请", code: "FinancingSubmit", requires_ukey: true})
MERGE (b:State {name: "可融资"})
MERGE (a)-[r:REQUIRES_STATE {blocking: true, additional_checks: ["无在途融资单","融资申请截止日未过期","融资方案额度充足"]}]->(b);

MERGE (a:Action {name: "融资申请"})
MERGE (b:Entity {name: "融资单", code: "FinancingApplication", attributes: ["applicationNo","amount","interestRate","term"],  financing_net_amount: "融资金额-融资方付费息费"})
MERGE (a)-[r:AFFECTS {required_documents: ["合同","发票","影像资料"], signature_required: ["应收账款转让通知书","融资合同"]}]->(b);

MERGE (a:Entity {name: "融资单"})
MERGE (b:Entity {name: "链数数据"})
MERGE (a)-[r:BASED_ON {relationship_type: "一对一关联", available_amount: "链数数据可用净额"}]->(b);

MERGE (a:Entity {name: "融资单"})
MERGE (b:Entity {name: "融资方案", code: "FinancingPlan", attributes: ["planName","investmentAmount","expiryDate"], interest_config: ["融资利息","银行手续费","保荐费","平台手续费","杂费"]})
MERGE (a)-[r:USES {scheme_selection_logic: "根据确真额度关联关系筛选", interest_mode: "买方付息或融资人付息"}]->(b);

MERGE (a:Entity {name: "融资方案"})
MERGE (b:Entity {name: "确真额度"})
MERGE (a)-[r:ASSOCIATES_WITH {relation_type: "N:1", constraint: "融资方案必须关联确真额度"}]->(b);

MERGE (a:Entity {name: "融资方案"})
MERGE (b:Entity {name: "金融产品", code: "FinancialProduct", attributes: ["productName","channel","supportBuyerInterest","needFiling"], channel_relation: "1:1"})
MERGE (a)-[r:CONTAINS]->(b);

MERGE (a:Entity {name: "建档申请", code: "FilingApplication", attributes: ["filingNo","status","effectiveDate","expiryDate"], dimension: "资方通道维度"})
MERGE (b:State {name: "已建档", validity: "生效日<=当前日期<=到期日"})
MERGE (a)-[r:REQUIRES_STATE {prerequisite: "金融产品配置要求建档", status_flow: "待提交->审核中->已建档/已退回"}]->(b);

MERGE (a:Entity {name: "融资单"})
MERGE (b:Entity {name: "缴费单", code: "PaymentOrder", attributes: ["orderNo","amount","status"], fee_items: ["保荐费","平台手续费","杂费"], payment_method: "线下缴费"})
MERGE (a)-[r:GENERATES {generation_timing: "保理审单通过时", status_sync: "融资单退回则缴费单关闭"}]->(b);

MERGE (a:Action {name: "审核", code: "Review", roles: ["审单人员","资金方"], requires_ukey: true})
MERGE (b:Entity {name: "融资单"})
MERGE (a)-[r:AFFECTS {review_types: ["保理审核","资方审核"], operations: ["审核通过","审核退回"]}]->(b);

MERGE (a:Action {name: "审核"})
MERGE (b:State {name: "融资放款中", code: "LoanPending"})
MERGE (a)-[r:TRIGGERS {condition: "审核通过", next_step: "资方登记放款"}]->(b);

MERGE (a:Action {name: "登记放款", code: "LoanRegistration", fields: ["起息日","到期日","融资利率","融资手续费率"]})
MERGE (b:State {name: "已放款", code: "Loaned", is_terminal: false})
MERGE (a)-[r:TRIGGERS {validation: "起息日<到期日", amount_update: "更新实际息费金额"}]->(b);

MERGE (a:Person {name: "核心企业", role: "CoreEnterprise"})
MERGE (b:Entity {name: "供应商白名单", code: "SupplierWhitelist", match_mechanism: "名称精确匹配"})
MERGE (a)-[r:MAINTAINS {operations: ["新增","导入","启用","禁用","删除"], invitation: "未注册供应商自动发送短信邀请"}]->(b);

MERGE (a:Entity {name: "确真规则", code: "VerificationRule", attributes: ["dataSource","pushMode","paymentCommitment","validityPeriod"], template: "业务数据模板"})
MERGE (b:Entity {name: "链数数据"})
MERGE (a)-[r:GOVERNS {control_scope: "数据字段结构、确真流程、有效期计算", version_control: "数据关联历史版本规则"}]->(b);

MERGE (a:Entity {name: "融资单"})
MERGE (b:Entity {name: "合同", code: "Contract", validation: "合同金额合计>=融资金额"})
MERGE (a)-[r:CONTAINS {source: "单据中台"}]->(b);

MERGE (a:Entity {name: "融资单"})
MERGE (b:Entity {name: "发票", code: "Invoice", validation: "本次占用金额合计=融资金额"})
MERGE (a)-[r:CONTAINS {source: "单据中台", verification: "支持百望查验"}]->(b);

MERGE (a:Action {name: "还款管理", code: "Repayment"})
MERGE (b:Entity {name: "融资单"})
MERGE (a)-[r:AFFECTS {status_update: "待还款->已还款", repayment_types: ["全额还款","部分还款(本期不支持)"]}]->(b);

MERGE (a:Entity {name: "链数数据"})
MERGE (b:Entity {name: "最终还款明细表", code: "RepaymentSchedule", timing: "确真完成时生成，融资放款时更新", flows: ["流向资金方(融资金额)","流向供应商(剩余金额)"]})
MERGE (a)-[r:GENERATES {clearing_account: "清分账户", payment_date: "计划付款日"}]->(b);

