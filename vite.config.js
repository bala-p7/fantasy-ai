import { execFile } from 'node:child_process'
import { defineConfig, loadEnv } from 'vite'
import { api } from './server/api.js'

export default defineConfig(({ mode }) => {
  const middleware = api({ ...loadEnv(mode, process.cwd(), ''), ...process.env })
  const mount = server => {
    server.middlewares.use(middleware)
    const refresh = () => execFile('python3', ['scripts/import_stats.py', '--current-context', '--if-stale'],
      { timeout: 240000 }, (error, output, errors) => {
        if (error) console.warn('NFL data refresh:', errors.trim() || error.message)
        else if (output.trim()) console.info(output.trim())
      })
    refresh()
    const timer = setInterval(refresh, 3600000)
    timer.unref()
    server.httpServer?.once('close', () => clearInterval(timer))
  }
  return { plugins: [{ name: 'fantasy-api', configureServer: mount, configurePreviewServer: mount }] }
})
