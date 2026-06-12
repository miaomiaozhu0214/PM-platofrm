/**
 * 根据页面名称在同级节点中推断父子关系（需求文档多为平铺 ### 标题，无显式层级）。
 */

export type HierarchyMove = {
  childName: string
  parentName: string
  reason: string
}

function normalizeName(name: string) {
  return name.trim()
}

/** 在同级名称列表中，为 childName 推断父节点名称；推断不出则返回 null */
export function inferParentFeatureName(childName: string, siblingNames: string[]): string | null {
  const child = normalizeName(childName)
  const siblings = siblingNames
    .map(normalizeName)
    .filter((name) => name && name !== child)

  const has = (name: string) => siblings.includes(name)

  // 设备详情页 → 现场设备清单 等「清单」型父页
  if (child === '设备详情页' && has('现场设备清单')) {
    return '现场设备清单'
  }

  // 详情 / 详情页 → X管理、X列表、X清单、或最长前缀匹配的列表项
  if (/详情页?$/.test(child)) {
    const core = child.replace(/详情页?$/, '')
    const candidates = [
      `${core}管理`,
      `${core}列表`,
      `${core}清单`,
      `${core}单列表`,
      core,
    ]
    for (const candidate of candidates) {
      if (has(candidate)) return candidate
    }
    const listLike = siblings
      .filter((s) => child.startsWith(s) && s.length < child.length && /(列表|清单|管理)$/.test(s))
      .sort((a, b) => b.length - a.length)
    if (listLike[0]) return listLike[0]
  }

  // 生成X → X列表 / X单列表 / X
  if (child.startsWith('生成') && child.length > 2) {
    const rest = child.slice(2)
    if (has(rest)) return rest
    if (has(`${rest}列表`)) return `${rest}列表`
    if (has(`${rest}单列表`)) return `${rest}单列表`
    if (has(`${rest}清单`)) return `${rest}清单`
  }

  // 签订X → X管理
  if (child.startsWith('签订') && child.length > 2) {
    const rest = child.slice(2)
    if (has(`${rest}管理`)) return `${rest}管理`
    if (has(rest)) return rest
  }

  // 登录相关二级页
  if ((child === '忘记密码' || child === '用户注册') && has('登录页')) {
    return '登录页'
  }

  // 新增/编辑X → X管理
  if (child.startsWith('新增/编辑')) {
    const rest = child.replace(/^新增\/编辑/, '')
    if (has(`${rest}管理`)) return `${rest}管理`
    if (has(rest)) return rest
  }
  if ((child.startsWith('新增') || child.startsWith('编辑')) && child.length > 2) {
    const rest = child.replace(/^(新增|编辑)/, '')
    if (has(`${rest}管理`)) return `${rest}管理`
    if (has(`${rest}设备`) && has('设备管理')) return '设备管理'
  }

  // 分配机手 → 合同管理 / 设备管理
  if (child === '分配机手') {
    if (has('合同管理')) return '合同管理'
    if (has('设备管理')) return '设备管理'
  }

  // 移交管理员 → 人员管理 / 用户管理
  if (child === '移交管理员') {
    if (has('人员管理')) return '人员管理'
    if (has('用户管理')) return '用户管理'
  }

  // 企业资料 / 个人资料 / 实名认证 / 修改密码 → 操作台（若存在）
  if (['企业资料', '个人资料', '实名认证', '修改密码'].includes(child) && has('操作台')) {
    return '操作台'
  }

  return null
}

export function inferHierarchyMoves(siblingNames: string[]): HierarchyMove[] {
  const moves: HierarchyMove[] = []
  const assigned = new Set<string>()

  for (const childName of siblingNames) {
    const parentName = inferParentFeatureName(childName, siblingNames)
    if (!parentName || assigned.has(childName)) continue

    // 避免循环：父节点不能再是别人的子节点（简单处理：父优先保留为 module）
    moves.push({
      childName,
      parentName,
      reason: `命名推断：「${childName}」归属「${parentName}」`,
    })
    assigned.add(childName)
  }

  return moves
}

/** 对已推断结果做拓扑排序：先挂子节点，父节点保持 module */
export function sortMovesForApply(moves: HierarchyMove[]): HierarchyMove[] {
  const childToParent = new Map(moves.map((m) => [m.childName, m.parentName]))
  const depth = (name: string, seen = new Set<string>()): number => {
    if (seen.has(name)) return 0
    seen.add(name)
    const parent = childToParent.get(name)
    if (!parent) return 0
    return 1 + depth(parent, seen)
  }
  return [...moves].sort((a, b) => depth(b.childName) - depth(a.childName))
}
