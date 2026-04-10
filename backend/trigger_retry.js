const axios = require('axios');
const { PrismaClient } = require('@prisma/client');
const prisma = new PrismaClient();

async function main() {
  const docId = 'a494666e-9b7b-4a26-a7b3-9136f9505391';

  // Delete the hanging ConflictOrder to prevent unique constraint violation
  console.log('Deleting hanging ConflictOrder...');
  await prisma.conflictOrder.deleteMany({
    where: { docId }
  });
  
  // Set document to failed so we can use the retry endpoint
  console.log('Resetting document status to failed...');
  await prisma.document.update({
    where: { id: docId },
    data: { status: 'failed' }
  });

  // Login to get token
  console.log('Logging in...');
  const loginRes = await axios.post('http://localhost:3000/api/auth/login', {
    username: 'admin',
    password: 'Admin@123456'
  });
  const token = loginRes.data.data.token;

  console.log('Triggering retry...');
  try {
    const res = await axios.put(`http://localhost:3000/api/documents/${docId}/retry`, {}, {
      headers: { Authorization: `Bearer ${token}` }
    });
    console.log('Retry triggered successfully:', res.data);
  } catch (err) {
    console.error('Retry failed:', err.response?.data || err.message);
  }
}

main().finally(() => prisma.$disconnect());