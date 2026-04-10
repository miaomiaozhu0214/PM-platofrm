const { PrismaClient } = require('@prisma/client');
const prisma = new PrismaClient();

async function main() {
  const parseTask = await prisma.aiTask.findFirst({
    where: { type: 'parse', status: 'success' },
    orderBy: { createdAt: 'desc' }
  });
  
  if (!parseTask) return console.log('No parse task found');
  const parseResult = JSON.parse(parseTask.result);
  console.log('docType:', parseResult.docType);
  console.log('Covered Features:', parseResult.coveredFeatures);
}

main().finally(() => prisma.$disconnect());