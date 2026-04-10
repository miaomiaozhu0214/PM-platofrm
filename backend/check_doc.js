const { PrismaClient } = require('@prisma/client');
const prisma = new PrismaClient();
async function main() {
  const doc = await prisma.document.findUnique({
    where: { id: 'a494666e-9b7b-4a26-a7b3-9136f9505391' },
    include: { conflictOrder: true }
  });
  console.log('Doc Status:', doc.status);
  console.log('Error:', doc.errorMessage);
  console.log('ConflictOrder:', doc.conflictOrder ? 'Exists' : 'None');
}
main().finally(() => prisma.$disconnect());