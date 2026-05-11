// prisma/seed.ts
import { PrismaClient } from '@prisma/client'
import bcrypt from 'bcryptjs'

const prisma = new PrismaClient()

async function main() {
  console.log('🌱 开始数据库初始化...')

  // 创建管理员账号
  const adminPassword = await bcrypt.hash('123456', 12)
  const admin = await prisma.user.upsert({
    where: { username: 'admin' },
    update: { passwordHash: adminPassword },
    create: {
      username: 'admin',
      passwordHash: adminPassword,
      role: 'admin',
    },
  })
  console.log(`✅ 管理员账号已创建: ${admin.username} / 123456`)

  // 创建示例产品线
  const demoProductLine = await prisma.productLine.upsert({
    where: { name: '示例产品线' },
    update: {},
    create: {
      name: '示例产品线',
      owners: ['张三', '李四'],
      description: '这是一个示例产品线，用于演示系统功能。',
    },
  })
  console.log(`✅ 示例产品线已创建: ${demoProductLine.name}`)

  // 创建示例 PM 账号并关联产品线
  const pmPassword = await bcrypt.hash('123456', 12)
  const pm = await prisma.user.upsert({
    where: { username: 'pm_demo' },
    update: { passwordHash: pmPassword },
    create: {
      username: 'pm_demo',
      passwordHash: pmPassword,
      role: 'pm',
      productLines: {
        create: [{ productLineId: demoProductLine.id }],
      },
    },
  })
  console.log(`✅ 示例 PM 账号已创建: ${pm.username} / 123456`)
  console.log(`   归属产品线: ${demoProductLine.name}`)

  console.log('\n🎉 数据库初始化完成！')
  console.log('┌─────────────────────────────────────────┐')
  console.log('│  账号          密码           角色       │')
  console.log('│─────────────────────────────────────────│')
  console.log('│  admin         123456         管理员     │')
  console.log('│  pm_demo       123456         产品经理   │')
  console.log('└─────────────────────────────────────────┘')
}

main()
  .catch((e) => {
    console.error('❌ 初始化失败:', e)
    process.exit(1)
  })
  .finally(async () => {
    await prisma.$disconnect()
  })
