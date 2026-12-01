import { useState } from 'react'
import type { Player } from './playerSearch'

export default function PlayerPortrait({ player, featured = false }: { player: Player; featured?: boolean }) {
  const [loadedUrl, setLoadedUrl] = useState<string>()
  const url = featured ? player.headshotUrl?.replace('/f_auto,q_auto,w_96/', '/f_auto,q_auto,w_320/') : player.headshotUrl
  return <span className="player-portrait" aria-hidden="true">
    {(!url || loadedUrl !== url) && player.position}
    {url && <img key={url} src={url} alt="" width={48} height={48}
      loading="lazy" decoding="async" style={{ opacity: loadedUrl === url ? 1 : 0 }}
      onLoad={() => setLoadedUrl(url)} onError={() => setLoadedUrl(undefined)}/>}
  </span>
}
