const { PrismaClient } = require('@prisma/client');

const prisma = new PrismaClient();

async function main() {
  const docs = await prisma.document.findMany({
    orderBy: { createdAt: 'desc' },
    take: 5,
    select: {
      id: true,
      fileName: true,
      status: true,
      errorMessage: true,
      aiTasks: {
        orderBy: { createdAt: 'desc' },
        take: 3,
        select: {
          type: true,
          status: true,
          error: true,
          startedAt: true,
          finishedAt: true
        }
      }
    }
  });

  console.log(JSON.stringify(docs, null, 2));
}

main()
  .catch(e => console.error(e))
  .finally(async () => {
    await prisma.$disconnect();
  });