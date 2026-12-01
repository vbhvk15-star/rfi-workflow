import { config, readAuthConfig } from './config.js'
import { prisma } from './db.js'
import { createApp } from './app.js'

const server = createApp(prisma, readAuthConfig()).listen(config.PORT, config.HOST, () => {
  console.log(`Rodic API listening on ${config.HOST}:${config.PORT}`)
})

server.once('error', async (error) => {
  console.error('Server startup failed', { code: error.code })
  process.exitCode = 1
  await prisma.$disconnect()
})

function shutdown() {
  server.close(async () => {
    await prisma.$disconnect()
  })
}

process.once('SIGINT', shutdown)
process.once('SIGTERM', shutdown)
