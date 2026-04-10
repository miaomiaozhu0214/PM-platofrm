import { PrismaClient } from '@prisma/client';
import { enqueueDocumentJob } from '../src/jobs/documentProcessor';

const prisma = new PrismaClient();

async function main() {
  const docId = 'a494666e-9b7b-4a26-a7b3-9136f9505391';
  
  console.log('Deleting existing ConflictOrder...');
  await prisma.conflictOrder.deleteMany({
    where: { docId }
  });

  const doc = await prisma.document.findUnique({
    where: { id: docId }
  });

  if (!doc) {
    console.log('Doc not found');
    return;
  }

  // Reset status
  await prisma.document.update({
    where: { id: docId },
    data: { status: 'waiting' }
  });

  console.log('Enqueuing job...');
  await enqueueDocumentJob({
    docId,
    productLineId: doc.productLineId,
    fileId: doc.fileId!,
    fileType: doc.fileType as 'docx' | 'pdf'
  });

  console.log('Job enqueued via codebase!');
}

main().finally(() => {
  prisma.$disconnect();
  process.exit(0);
});