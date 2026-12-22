import { createServer } from 'node:http'
import { readFileSync, readdirSync } from 'node:fs'
import { api } from './api.js'
import { startRefresh } from './refresh.js'

const dist = new URL('../dist/', import.meta.url)
const files = new Map([
  ['/', { body: readFileSync(new URL('index.html', dist)), type: 'text/html; charset=utf-8' }],
])
for (const name of readdirSync(new URL('assets/', dist))) {
  const type = name.endsWith('.js') ? 'text/javascript' : name.endsWith('.css') ? 'text/css' : null
  if (type) files.set('/assets/' + name, { body: readFileSync(new URL('assets/' + name, dist)), type })
}

const analyze = api(process.env, { explanationsPerHour: 30 })
const server = createServer((req, res) => {
  analyze(req, res, () => {
    const path = req.url.split('?')[0]
    if (path === '/health' && req.method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'text/plain' })
      res.end('ok')
      return
    }
    const file = files.get(path === '/index.html' ? '/' : path)
    if (!file || !['GET', 'HEAD'].includes(req.method)) {
      res.writeHead(404).end()
      return
    }
    res.writeHead(200, {
      'Content-Type': file.type,
      'Cache-Control': path.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache',
      'X-Content-Type-Options': 'nosniff',
    })
    res.end(req.method === 'HEAD' ? undefined : file.body)
  })
})

const port = Number(process.env.PORT || 4173)
server.listen(port, process.env.HOST || '0.0.0.0', () => {
  console.info('FantasyAI listening on port', server.address().port)
  if (process.env.REFRESH_NFL_DATA !== '0') server.once('close', startRefresh())
})
