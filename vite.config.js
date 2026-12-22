import { defineConfig, loadEnv } from 'vite'
import { api } from './server/api.js'
import { startRefresh } from './server/refresh.js'

export default defineConfig(({ mode }) => {
  const middleware = api({ ...loadEnv(mode, process.cwd(), ''), ...process.env })
  const mount = server => {
    server.middlewares.use(middleware)
    server.httpServer?.once('close', startRefresh())
  }
  return { plugins: [{ name: 'fantasy-api', configureServer: mount, configurePreviewServer: mount }] }
})
