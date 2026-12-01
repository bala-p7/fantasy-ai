export const scoring = { Standard: 0, 'Half PPR': 0.5, PPR: 1 }
const rates = {
  passing_yards: 0.04, passing_tds: 4, passing_interceptions: -2,
  rushing_yards: 0.1, rushing_tds: 6, receiving_yards: 0.1, receiving_tds: 6,
  fumbles_lost: -2,
}
const round = value => Number(value.toFixed(2))

export function projectionIssue(player, week) {
  if (!['QB', 'RB', 'WR', 'TE'].includes(player.position))
    return 'Scoring unavailable for this position'
  if (!player.games.some(game => !week || game.week < week)) return 'No recorded games yet'
  return null
}

function fantasyPoints(stats, format) {
  let points = (stats.receptions ?? 0) * scoring[format]
  for (const [stat, rate] of Object.entries(rates)) points += (stats[stat] ?? 0) * rate
  return points
}

const roleWeights = {
  QB: {snapShare: 0.85, carryShare: 0.15},
  RB: {snapShare: 0.30, targetShare: 0.20, carryShare: 0.50},
  WR: {snapShare: 0.35, targetShare: 0.60, carryShare: 0.05},
  TE: {snapShare: 0.40, targetShare: 0.60},
}

function workload(player, games) {
  const shares = {}
  let adjustment = 0
  for (const [field, weight] of Object.entries(roleWeights[player.position])) {
    const observed = sample => sample.map(game => game[field]).filter(Number.isFinite)
    const recent = observed(games.slice(-3))
    if (!recent.length) continue
    const mean = values => values.reduce((a, b) => a + b, 0) / values.length
    shares[field] = mean(recent)
    const prior = observed(games.slice(0, -3))
    if (prior.length) {
      const confidence = Math.min(recent.length, prior.length, 3) / 3
      adjustment += weight * confidence * (shares[field] - mean(prior))
    }
  }
  const usage = Object.keys(shares).length
    ? 1 + Math.max(-0.15, Math.min(0.15, adjustment))
    : player.usage ?? 1
  return {usage, shares}
}

function defensiveRatings(catalog, format) {
  const defenses = new Map()
  const league = {games: 0, points: {}}
  for (const player of catalog.players) {
    for (const game of player.games) {
      if (!game.opponent || (catalog.projectionWeek && game.week >= catalog.projectionWeek)) continue
      const defense = defenses.get(game.opponent) ?? {weeks: new Set(), points: {}}
      defenses.set(game.opponent, defense)
      if (!defense.weeks.has(game.week)) {
        defense.weeks.add(game.week)
        league.games++
      }
      const position = game.position || player.position
      if (!Object.hasOwn(roleWeights, position)) continue
      const points = fantasyPoints(game.stats, format)
      defense.points[position] = (defense.points[position] ?? 0) + points
      league.points[position] = (league.points[position] ?? 0) + points
    }
  }
  return {defenses, league}
}

function rateMatchup(player, ratings) {
  const defense = ratings?.defenses.get(player.opponent)
  const games = defense?.weeks.size ?? 0
  const average = ratings && ratings.league.points[player.position] / ratings.league.games
  if (!games || !(average > 0)) return {score: null, factor: 1, games: 0}
  const allowed = (defense.points[player.position] ?? 0) / games
  // Four league-average games shrink early-season extremes toward neutral.
  const relative = (allowed / average - 1) * games / (games + 4)
  const score = Math.max(0, Math.min(100, Math.round(50 + 100 * relative)))
  return {score, factor: 1 + (score - 50) / 250, games}
}

export function project(player, format, week, ratings) {
  const issue = projectionIssue(player, week)
  if (issue) throw new Error(player.name + ': ' + issue + '.')
  const games = player.games.filter(game => !week || game.week < week)
  const {usage, shares} = workload(player, games)
  const matchup = rateMatchup(player, ratings)
  const history = games.map(({week, stats}) => ({week, points: fantasyPoints(stats, format)}))
  const average = games => games.reduce((sum, g) => sum + g.points, 0) / games.length
  const recent = average(history.slice(-3))
  const season = average(history)
  return { id: player.id, name: player.name, position: player.position, team: player.team,
    opponent: player.opponent, injury: player.injury, headline: player.headline, availability: player.availability, usage, shares, matchup, bye: Boolean(player.bye),
    recent: round(recent), season: round(season), history,
    points: player.bye ? 0 : round((0.6 * recent + 0.4 * season) * usage * matchup.factor * player.availability) }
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
  const ratings = defensiveRatings(catalog, format)
  const projections = catalog.players.filter(p => !projectionIssue(p, catalog.projectionWeek))
    .map(p => project(p, format, catalog.projectionWeek, ratings))
  const get = id => {
    const projected = projections.find(p => p.id === id)
    if (projected) return projected
    const player = catalog.players.find(p => p.id === id)
    if (!player) throw new Error('Unknown player.')
    throw new Error(player.name + ': ' + projectionIssue(player, catalog.projectionWeek))
  }
  const sides = [left.map(get), right.map(get)]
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
  const notes = []
  for (const p of sides.flat()) {
    if (p.bye) notes.push(p.name + ' is on bye and projects for zero points.')
    else if (p.matchup.score === null) notes.push(p.name + ' has no rated matchup. The matchup adjustment is neutral.')
  }
  for (const p of sides.flat()) if (p.availability < 1)
    notes.push(p.name + ' uses a ' + Math.round(100 * p.availability) + '% availability assumption.')
  for (const p of sides.flat()) if (p.injury) notes.push(p.name + ' is listed as ' + p.injury + '.')
  for (const p of sides.flat()) if (p.headline) notes.push('ESPN · ' + p.headline)
  if (mode === 'start' && sides[0][0].position !== sides[1][0].position)
    notes.push('These players have different positions. Confirm both are eligible for your lineup slot.')
  return { sides, totals, delta, title, explanation, notes, projectionWeek: catalog.projectionWeek ?? null, explanationSource: 'Scoring model' }
}
