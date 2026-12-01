export type Player = {
  id: string
  headshotUrl?: string
  name: string
  team: string
  position: string
  issue: string | null
  availability?: number
  injury?: string
  bye?: boolean
  gameCount?: number
  opponent: string | null
}

function normalize(text: string) {
  return text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/[.’']/g, '').replace(/[^a-z0-9]+/g, ' ').trim()
}

export function buildPlayerIndex(players: Player[]) {
  return players.filter(player => !player.issue).map(player => {
    const name = normalize(player.name)
    return {
      player, name, compact: name.replaceAll(' ', ''),
      words: [...name.split(' '), normalize(player.team), normalize(player.position)],
    }
  })
}

export function suggestPlayers(index: ReturnType<typeof buildPlayerIndex>, query: string, used: string[], position?: string) {
  const search = normalize(query)
  const compact = search.replaceAll(' ', '')
  const terms = search.split(' ')
  const ranked = []
  for (const entry of index) {
    if (used.includes(entry.player.id)) continue
    let rank = 0
    if (search) {
      if (entry.compact === compact) rank = 5
      else if (entry.name.startsWith(search) || entry.compact.startsWith(compact)) rank = 4
      else if (terms.every(term => entry.words.some(word => word.startsWith(term)))) rank = 3
      else if (entry.compact.includes(compact) || terms.every(term => entry.words.some(word => word.includes(term)))) rank = 1
      else continue
    }
    ranked.push({ player: entry.player, rank })
  }
  ranked.sort((a, b) => b.rank - a.rank
    || Number(b.player.position === position) - Number(a.player.position === position)
    || (b.player.gameCount ?? 0) - (a.player.gameCount ?? 0)
    || a.player.name.localeCompare(b.player.name))
  return ranked.map(entry => entry.player)
}
