const { PrismaClient } = require('@prisma/client');
const { extractHtmlChunks, filterRelevantChunks } = require('../dist/utils/documentParser');
const prisma = new PrismaClient();

async function main() {
  const task = await prisma.aiTask.findFirst({
    where: { type: 'parse', status: 'success' },
    orderBy: { createdAt: 'desc' }
  });
  
  if (!task) return console.log('No parse task found');
  const docId = task.docId;
  console.log('Using docId:', docId);
  
  const doc = await prisma.document.findUnique({
    where: { id: docId },
    include: {
      productLine: true,
      aiTasks: {
        where: { type: 'parse', status: 'success' },
        orderBy: { createdAt: 'desc' },
        take: 1
      }
    }
  });
  
  if (!doc || !doc.productLine) return console.log('No doc or PL');
  
  const parseResult = JSON.parse(doc.aiTasks[0].result);
  const coveredFeatures = parseResult.coveredFeatures;
  console.log('Covered Features from Document Parse:', coveredFeatures);
  
  const baselineContent = doc.productLine.currentMergedContent;
  const originalChunks = extractHtmlChunks(baselineContent);
  console.log('Total chunks in Baseline:', originalChunks.length);
  
  const { relevantIndices } = filterRelevantChunks(originalChunks, coveredFeatures);
  
  console.log('Relevant Indices selected for LLM:', relevantIndices);
  relevantIndices.forEach((index, i) => {
    console.log(`\n--- Chunk ${i + 1} (Original Index: ${index}) ---`);
    console.log('Title:', originalChunks[index].title);
    // Print first 150 chars of content to avoid massive output
    console.log('Content preview:', originalChunks[index].content.substring(0, 150).replace(/\n/g, ' ') + '...');
  });
}

main().finally(() => prisma.$disconnect());