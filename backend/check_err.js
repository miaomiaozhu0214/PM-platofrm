const { PrismaClient } = require('@prisma/client');
const prisma = new PrismaClient();

async function main() {
  const doc = await prisma.document.findFirst({ 
    orderBy: { createdAt: 'desc' }, 
    select: { id: true, status: true, errorMessage: true } 
  });
  console.log(doc);
}
main().finally(() => prisma.$disconnect());