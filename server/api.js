import { readFileSync, existsSync, statSync } from 'node:fs'
import { analyze, projectionIssue } from './analyze.js'

const imported = new URL('../data/imported.json', import.meta.url)
const demo = new URL('../data/demo.json', import.meta.url)
let previousSnapshot
let previousKey
function catalog() {
  const path = existsSync(imported) ? imported : demo
  const stat = statSync(path)
  const key = [path.href,stat.ino,stat.size,stat.mtimeMs].join('|')
  if (key !== previousKey) {
    previousSnapshot = JSON.parse(readFileSync(path,'utf8'))
    previousKey = key
  }
  return previousSnapshot
}

async function explain(result, context, env) {
  if (!env.OPENAI_API_KEY) return
  try {
    const response = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST', signal: AbortSignal.timeout(10000),
      headers: { Authorization: 'Bearer ' + env.OPENAI_API_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: env.OPENAI_MODEL || 'gpt-4o-mini', messages: [
        { role: 'system', content: 'Explain the supplied fantasy recommendation in two sentences. Use only supplied evidence. Keep the verdict and numbers intact. Include relevant uncertainty and never infer news or medical status.' },
        { role: 'user', content: JSON.stringify({ ...context, result }) },
      ] }),
    })
    if (!response.ok) throw new Error()
    const message = (await response.json()).choices?.[0]?.message?.content
    if (typeof message !== 'string' || !message.trim()) throw new Error()
    result.explanation = message.trim()
    result.explanationSource = 'AI explanation'
  } catch {
    result.notes.push('AI explanation unavailable. Showing the scoring model explanation.')
  }
}

export function api(env, { explanationsPerHour = Infinity } = {}) {
  const explanationTimes = []
  function reserveExplanation() {
    if (explanationsPerHour === Infinity) return true
    const now = Date.now()
    while (explanationTimes.length && now - explanationTimes[0] >= 3600000) explanationTimes.shift()
    if (explanationTimes.length >= explanationsPerHour) return false
    explanationTimes.push(now)
    return true
  }
  return async (req, res, next) => {
    const path = req.url?.split('?')[0]
    if (!path?.startsWith('/api/')) return next()
    const send = (status, data) => {
      res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
      res.end(JSON.stringify(data))
    }
    try {
      const data = catalog()
      if (path === '/api/players' && req.method === 'GET') {
        const {schedule, events, pregameArchive, teamHistory, ...publicCatalog} = data
        return send(200, { ...publicCatalog, aiEnabled: Boolean(env.OPENAI_API_KEY), players: data.players.map(player => {
          const { games, rosterHistory, weekly, ...summary } = player
          return { ...summary, gameCount: games.length, issue: projectionIssue(player, data.projectionWeek, data.modelVersion >= 4) }
        }) })
      }
      if (path !== '/api/analyze' || req.method !== 'POST') return send(404, {error:'Route unavailable.'})
      let body = ''
      for await (const chunk of req) {
        body += chunk
        if (body.length > 8192) return send(413, { error: 'Request is too large.' })
      }
      let result, input
      try {
        input = JSON.parse(body)
        result = analyze(input, data)
      } catch (error) { return send(400, { error: error.message }) }
      if (input.explain === true && env.OPENAI_API_KEY) {
        if (reserveExplanation()) {
          await explain(result, {source:data.source, period:data.period, mode:input.mode, format:input.format}, env)
        } else {
          result.notes.push('AI explanation limit reached. Showing the scoring model explanation.')
        }
      }
      send(200, result)
    } catch { send(500, { error: 'Could not load player data.' }) }
  }
}
