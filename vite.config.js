import { execFile } from 'node:child_process'
import { defineConfig, loadEnv } from 'vite'
import { api } from './server/api.js'

export default defineConfig(({ mode }) => {
  const demoOnly = mode === 'demo'
  const env = demoOnly ? {} : { ...loadEnv(mode, process.cwd(), 'OPENAI_'), ...process.env }
  const middleware = api(env, demoOnly)
  const mount = server => {
    server.middlewares.use(middleware)
    if (demoOnly) return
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
  return { server: { host: '127.0.0.1', fs: { deny: ['.env', '.env.*', '**/*.{crt,pem,key}', '**/.git/**', '**/.npmrc', '**/data/imported.json', '**/data/tmp*'] } },
    preview: { host: '127.0.0.1' }, plugins: [{ name: 'fantasyai-api', configureServer: mount, configurePreviewServer: mount }] }
})
