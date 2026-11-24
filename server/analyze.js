export const scoring = { Standard: 0, 'Half PPR': 0.5, PPR: 1 }
const rates = {
  passing_yards: 0.04, passing_tds: 4, passing_interceptions: -2,
  rushing_yards: 0.1, rushing_tds: 6, receiving_yards: 0.1, receiving_tds: 6,
  fumbles_lost: -2,
}
const round = value => Number(value.toFixed(2))

export function projectionIssue(player) {
  if (!['QB', 'RB', 'WR', 'TE'].includes(player.position))
    return 'Scoring unavailable for this position'
  if (!player.games.length) return 'No recorded games yet'
  return null
}

export function project(player, format) {
  const issue = projectionIssue(player)
  if (issue) throw new Error(player.name + ': ' + issue + '.')
  const weights = { ...rates, receptions: scoring[format] }
  const history = player.games.map(({ week, stats }) => ({
    week,
    points: Object.entries(weights).reduce((total, [stat, rate]) =>
      total + (stats[stat] ?? 0) * rate, 0),
  }))
  const average = games => games.reduce((sum, g) => sum + g.points, 0) / games.length
  const recent = average(history.slice(-3))
  const season = average(history)
  return { id: player.id, name: player.name, position: player.position, team: player.team,
    opponent: player.opponent, injury: player.injury, headline: player.headline, availability: player.availability, usage: player.usage,
    recent: round(recent), season: round(season), history,
    points: round((0.6 * recent + 0.4 * season) * player.usage * player.availability) }
}

export function analyze(input, catalog) {
  const { mode, format, left, right } = input ?? {}
  if (!['start', 'trade'].includes(mode) || !Object.hasOwn(scoring, format))
    throw new Error('Choose a valid analysis and scoring format.')
  const max = mode === 'trade' ? 3 : 1
  if (![left, right].every(side => Array.isArray(side) && side.length >= 1 && side.length <= max))
    throw new Error('Choose players for both sides.')
  const ids = [...left, ...right]
  if (new Set(ids).size !== ids.length) throw new Error('Each player can appear only once.')
  const get = id => {
    const player = catalog.players.find(p => p.id === id)
    if (!player) throw new Error('Unknown player.')
    return project(player, format)
  }
  const sides = [left.map(get), right.map(get)]
  const projections = catalog.players.filter(p => !projectionIssue(p)).map(p => project(p, format))
  for (const p of sides.flat()) {
    const peers = projections.filter(peer => peer.position === p.position)
    p.rank = 1 + peers.filter(peer => peer.points > p.points).length
    p.positionCount = peers.length
  }
  const totals = sides.map(side => round(side.reduce((sum, p) => sum + p.points, 0)))
  const delta = round(totals[1] - totals[0])
  const best = delta > 0 ? 1 : 0
  const title = delta === 0 ? 'Even projection' : mode === 'start'
    ? 'Start ' + sides[best][0].name : delta > 0 ? 'Receive side leads' : 'Give side leads'
  const explanation = mode === 'start'
    ? 'The projected gap is ' + Math.abs(delta).toFixed(2) + ' points under ' + format + ' scoring.'
    : 'Receiving this package changes the combined weekly projection by ' + delta.toFixed(2) + ' points. Check open lineup slots before valuing a multi-player package.'
  const notes = ['Based on recorded player games. Matchup labels provide context only.']
  for (const p of sides.flat()) if (p.availability < 1)
    notes.push(p.name + ' uses a ' + Math.round(100 * p.availability) + '% availability assumption.')
  for (const p of sides.flat()) if (p.injury) notes.push(p.name + ' is listed as ' + p.injury + '.')
  for (const p of sides.flat()) if (p.headline) notes.push('ESPN · ' + p.headline)
  if (mode === 'start' && sides[0][0].position !== sides[1][0].position)
    notes.push('These players have different positions. Confirm both are eligible for your lineup slot.')
  return { sides, totals, delta, title, explanation, notes, explanationSource: 'Scoring model' }
}
