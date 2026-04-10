import { config } from 'dotenv';
import path from 'path';

// 加载环境变量
config({ path: path.resolve(__dirname, '.env') });

import {
  parseDocumentContent,
  compareDocuments,
  mergeDocuments,
  mergeAfterConflictResolution,
  extractFeatureChanges
} from './src/services/kimi.service';
import fs from 'fs';

const report: any[] = [];
let passCount = 0;
let failCount = 0;

function logResult(id: string, name: string, success: boolean, details: any = '') {
  const status = success ? '✅ PASS' : '❌ FAIL';
  console.log(`[${status}] ${id} - ${name}`);
  if (!success && details) console.error(`   Details:`, details);
  
  report.push({
    id,
    name,
    status: success ? 'PASS' : 'FAIL',
    details
  });

  if (success) passCount++;
  else failCount++;
}

async function runKimiTests() {
  console.log('🤖 开始执行 Kimi API 自动化测试...\n');

  // 模拟数据
  const mockBaseline = `
  <h1>用户管理系统</h1>
  <p>这是一个用户管理系统的基线文档。</p>
  <h2>1. 登录功能</h2>
  <p>用户可以使用账号密码登录。密码必须大于6位。</p>
  <h2>2. 注册功能</h2>
  <p>用户可以注册新账号，需要提供邮箱。</p>
  `;

  const mockTargetPartial = `
  <h1>本次迭代需求</h1>
  <h2>登录功能优化</h2>
  <p>用户可以使用账号密码登录。密码必须大于8位，且包含特殊字符。</p>
  <h2>新增忘记密码功能</h2>
  <p>用户可以通过邮箱找回密码。</p>
  `;

  let parseResult: any;
  let compareResult: any;
  let mergeResult: any;
  let extractResult: any;

  try {
    // ----------------------------------------------------
    // KIMI-001: Step 1 - 文档解析
    // ----------------------------------------------------
    try {
      console.log('-> 执行 KIMI-001: parseDocumentContent (partial)');
      parseResult = await parseDocumentContent(mockTargetPartial, 'partial');
      const success = parseResult && parseResult.docType === 'partial' && parseResult.coveredFeatures?.length > 0;
      logResult('KIMI-001', 'Step 1: 文档解析 (Parse)', success, success ? '' : parseResult);
    } catch (e: any) {
      logResult('KIMI-001', 'Step 1: 文档解析 (Parse)', false, e.message);
    }

    // ----------------------------------------------------
    // KIMI-002: Step 2 - 版本比对
    // ----------------------------------------------------
    if (parseResult) {
      try {
        console.log('-> 执行 KIMI-002: compareDocuments');
        compareResult = await compareDocuments(mockBaseline, mockTargetPartial, parseResult);
        // 我们预期会有一个冲突（密码长度从6位变8位）和一个差异（新增忘记密码）
        const success = compareResult && Array.isArray(compareResult.conflicts) && Array.isArray(compareResult.differences);
        logResult('KIMI-002', 'Step 2: 版本比对 (Compare)', success, success ? '' : compareResult);
      } catch (e: any) {
        logResult('KIMI-002', 'Step 2: 版本比对 (Compare)', false, e.message);
      }
    } else {
      logResult('KIMI-002', 'Step 2: 版本比对 (Compare)', false, 'Skipped due to Step 1 failure');
    }

    // ----------------------------------------------------
    // KIMI-003: Step 3 - 无冲突合并
    // ----------------------------------------------------
    if (compareResult) {
      try {
        console.log('-> 执行 KIMI-003: mergeDocuments');
        // 模拟只合并 differences（新增忘记密码）
        mergeResult = await mergeDocuments(mockBaseline, compareResult.differences, 'partial');
        const success = mergeResult && typeof mergeResult.mergedContent === 'string' && mergeResult.mergedContent.includes('忘记密码');
        logResult('KIMI-003', 'Step 3: 无冲突合并 (Merge)', success, success ? '' : mergeResult);
      } catch (e: any) {
        logResult('KIMI-003', 'Step 3: 无冲突合并 (Merge)', false, e.message);
      }
    } else {
      logResult('KIMI-003', 'Step 3: 无冲突合并 (Merge)', false, 'Skipped due to Step 2 failure');
    }

    // ----------------------------------------------------
    // KIMI-004: Step 3b - 冲突后合并
    // ----------------------------------------------------
    if (compareResult && compareResult.conflicts.length > 0) {
      try {
        console.log('-> 执行 KIMI-004: mergeAfterConflictResolution');
        const resolutions = compareResult.conflicts.map((c: any) => ({
          description: c.description,
          resolutionText: '<p>用户可以使用账号密码登录。密码必须大于8位，且包含特殊字符。（已解决）</p>'
        }));
        const mergeConflictResult = await mergeAfterConflictResolution(mockBaseline, resolutions, compareResult.differences, 'partial');
        const success = mergeConflictResult && mergeConflictResult.mergedContent.includes('已解决');
        logResult('KIMI-004', 'Step 3b: 冲突后合并 (Merge after Conflict)', success, success ? '' : mergeConflictResult);
      } catch (e: any) {
        logResult('KIMI-004', 'Step 3b: 冲突后合并 (Merge after Conflict)', false, e.message);
      }
    } else {
      logResult('KIMI-004', 'Step 3b: 冲突后合并 (Merge after Conflict)', false, 'Skipped or no conflicts found');
    }

    // ----------------------------------------------------
    // KIMI-005: Step 4 - 功能变更提取
    // ----------------------------------------------------
    if (mergeResult) {
      try {
        console.log('-> 执行 KIMI-005: extractFeatureChanges');
        const mockFeatureTree = '模块: 用户管理\n  - 登录\n  - 注册';
        extractResult = await extractFeatureChanges(mergeResult.mergedContent, mockFeatureTree, parseResult?.coveredFeatures || []);
        const success = extractResult && Array.isArray(extractResult.changes);
        logResult('KIMI-005', 'Step 4: 功能变更提取 (Extract)', success, success ? '' : extractResult);
      } catch (e: any) {
        logResult('KIMI-005', 'Step 4: 功能变更提取 (Extract)', false, e.message);
      }
    } else {
      logResult('KIMI-005', 'Step 4: 功能变更提取 (Extract)', false, 'Skipped due to Step 3 failure');
    }

  } catch (error) {
    console.error("Test execution failed:", error);
  }

  // 追加到现有的测试报告文件
  console.log('\n📝 更新测试报告...');
  
  const reportPath = path.resolve(__dirname, '测试报告.md');
  let existingReport = '';
  if (fs.existsSync(reportPath)) {
    existingReport = fs.readFileSync(reportPath, 'utf8');
  } else {
    existingReport = `# 自动化测试执行报告\n\n**测试时间**: ${new Date().toLocaleString()}\n\n## 详细结果\n\n| 用例编号 | 用例名称 | 状态 | 备注详情 |\n|---|---|---|---|\n`;
  }

  const newRows = report.map(r => `| ${r.id} | ${r.name} | ${r.status === 'PASS' ? '✅ 通过' : '❌ 失败'} | ${typeof r.details === 'object' ? JSON.stringify(r.details) : r.details} |`).join('\n');
  
  const updatedReport = existingReport.replace('---', `${newRows}\n\n---`);
  
  fs.writeFileSync(reportPath, updatedReport);
  console.log('✅ Kimi 测试报告已追加到 测试报告.md');
}

runKimiTests();