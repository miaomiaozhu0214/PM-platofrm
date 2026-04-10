const { PrismaClient } = require('@prisma/client');
const prisma = new PrismaClient();
prisma.aiTask.findFirst({
  where: { docId: 'a494666e-9b7b-4a26-a7b3-9136f9505391', type: 'compare' }
}).then(console.log).finally(() => prisma.$disconnect());