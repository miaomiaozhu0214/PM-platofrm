const { PrismaClient } = require('@prisma/client');
const prisma = new PrismaClient();

async function main() {
  console.log('Clearing database (except users)...');
  
  // Note: Order matters because of foreign key constraints
  
  // 1. Delete AI Tasks
  const aiTasks = await prisma.aiTask.deleteMany({});
  console.log(`Deleted ${aiTasks.count} AiTask records`);
  
  // 2. Delete Conflict Items (Cascades from ConflictOrder, but safe to do explicitly)
  const conflictItems = await prisma.conflictItem.deleteMany({});
  console.log(`Deleted ${conflictItems.count} ConflictItem records`);
  
  // 3. Delete Conflict Orders
  const conflictOrders = await prisma.conflictOrder.deleteMany({});
  console.log(`Deleted ${conflictOrders.count} ConflictOrder records`);
  
  // 4. Delete Feature Histories
  const featureHistories = await prisma.featureHistory.deleteMany({});
  console.log(`Deleted ${featureHistories.count} FeatureHistory records`);
  
  // 5. Delete Features
  const features = await prisma.feature.deleteMany({});
  console.log(`Deleted ${features.count} Feature records`);
  
  // 6. Delete Documents
  const documents = await prisma.document.deleteMany({});
  console.log(`Deleted ${documents.count} Document records`);
  
  // 7. Delete UserProductLine links
  const userProductLines = await prisma.userProductLine.deleteMany({});
  console.log(`Deleted ${userProductLines.count} UserProductLine links`);
  
  // 8. Delete ProductLines
  const productLines = await prisma.productLine.deleteMany({});
  console.log(`Deleted ${productLines.count} ProductLine records`);

  console.log('Database cleared successfully.');
}

main()
  .catch(e => {
    console.error('Error clearing database:', e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });