import { execFile } from 'node:child_process'
import { fileURLToPath } from 'node:url'

export function startRefresh() {
  const script = fileURLToPath(new URL('../scripts/import_stats.py', import.meta.url))
  const refresh = () => execFile('python3', [script, '--current-context', '--if-stale'],
    { timeout: 240000 }, (error, output, errors) => {
      if (error) console.warn('NFL data refresh:', errors.trim() || error.message)
      else if (output.trim()) console.info(output.trim())
    })
  refresh()
  const timer = setInterval(refresh, 3600000).unref()
  return () => clearInterval(timer)
}
