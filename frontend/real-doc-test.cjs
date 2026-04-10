const axios = require('axios');
const fs = require('fs');
const FormData = require('form-data');

const API_BASE = 'http://localhost:3000/api';
const FILE_PATH = 'c:\\Users\\陈凯铎\\Desktop\\project\\A new new try\\自营电子保函需求文档V2.2.docx';
let adminToken = '';
let targetProductLineId = '4ec26f33-b9e4-483e-b1a5-5806a1afc9e7';
let docId = '';

const report = [];

function logStep(step, success, details = '') {
  console.log(`\n=== ${step} ===`);
  console.log(`Status: ${success ? '✅ SUCCESS' : '❌ FAILED'}`);
  if (details) {
    console.log(`Details: ${JSON.stringify(details, null, 2)}`);
  }
  report.push({
    step,
    status: success ? 'SUCCESS' : 'FAILED',
    details
  });
}

async function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

async function runRealDocTest() {
  console.log('🚀 开始使用真实文档进行解析测试...');

  try {
    // 1. Login
    const loginRes = await axios.post(`${API_BASE}/auth/login`, {
      username: 'admin',
      password: 'Admin@123456'
    });
    adminToken = loginRes.data.data.token;
    logStep('Login', true, 'Logged in as Admin');

    // 2. Upload Document
    const form = new FormData();
    form.append('file', fs.createReadStream(FILE_PATH));
    form.append('productLineId', targetProductLineId);
    form.append('projectName', '自营电子保函V2.2');
    form.append('summary', '自动测试上传');
    
    const uploadRes = await axios.post(`${API_BASE}/documents`, form, {
      headers: {
        ...form.getHeaders(),
        Authorization: `Bearer ${adminToken}`
      }
    });
    
    docId = uploadRes.data.data.id;
    logStep('Upload Document', true, uploadRes.data);

    // 3. Poll for status
    console.log(`\n⏳ 开始轮询文档状态 (docId: ${docId})... 这可能需要几分钟时间`);
    
    let isFinished = false;
    let pollCount = 0;
    
    while (!isFinished && pollCount < 30) { // 30次 * 10秒 = 5分钟超时
      await sleep(10000); // 10秒轮询一次
      pollCount++;
      
      try {
        const docRes = await axios.get(`${API_BASE}/documents/${docId}`, {
          headers: { Authorization: `Bearer ${adminToken}` }
        });
        
        const docData = docRes.data.data;
        const tasks = docData.aiTasks || [];
        
        console.log(`[Poll ${pollCount}] Status: ${docData.status}`);
        tasks.forEach(t => {
          console.log(`  - Task ${t.type}: ${t.status} (attempt: ${t.attempt})`);
        });

        if (docData.status === 'success' || docData.status === 'conflict' || docData.status === 'failed') {
          isFinished = true;
          logStep(`Final Document Status: ${docData.status}`, docData.status !== 'failed', {
            status: docData.status,
            error: docData.errorMessage,
            tasks: tasks.map(t => ({ type: t.type, status: t.status, error: t.error }))
          });
        }
      } catch (err) {
        console.error(`Polling error: ${err.message}`);
      }
    }

    if (!isFinished) {
      logStep('Timeout', false, 'Document processing timed out after 5 minutes');
    }

  } catch (error) {
    logStep('Error in Test Execution', false, error.response ? error.response.data : error.message);
  }

  // 生成报告
  console.log('\n📝 生成测试结果报告...');
  const mdReport = `
# 真实文档解析测试报告

**测试文档**: 自营电子保函需求文档V2.2.docx
**测试时间**: ${new Date().toLocaleString()}

## 执行步骤与结果

${report.map(r => `### ${r.step}
- **状态**: ${r.status === 'SUCCESS' ? '✅ 成功' : '❌ 失败'}
- **详细信息**:
\`\`\`json
${JSON.stringify(r.details, null, 2)}
\`\`\`
`).join('\n')}

---
*此报告由自动化测试脚本生成*
`;
  
  fs.writeFileSync('../真实文档测试报告.md', mdReport);
  console.log('✅ 测试报告已保存到 真实文档测试报告.md');
}

runRealDocTest();
