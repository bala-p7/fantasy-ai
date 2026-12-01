import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import PlayerPortrait from './PlayerPortrait'
import { suggestPlayers, type buildPlayerIndex, type Player } from './playerSearch'

type Props = {
  index: ReturnType<typeof buildPlayerIndex>
  selected?: Player
  used: string[]
  label: string
  choose: (id: string) => void
  onDismiss?: () => void
}

export default function PlayerPicker({ index, selected, used, label, choose, onDismiss }: Props) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(0)
  const listId = useId()
  const input = useRef<HTMLInputElement>(null)
  const container = useRef<HTMLDivElement>(null)
  const matches = useMemo(() => open ? suggestPlayers(index, query, used, selected?.position) : [],
    [index, query, used, selected, open])
  const options = matches.slice(0, 8)
  const current = Math.min(active, options.length - 1)

  useLayoutEffect(() => {
    if (!open && input.current === document.activeElement) input.current?.select()
  }, [open, selected])
  useEffect(() => {
    if (!selected) input.current?.focus()
  }, [selected])
  useEffect(() => {
    if (!open) return
    const outside = (event: PointerEvent) => {
      if (!container.current?.contains(event.target as Node)) close()
    }
    document.addEventListener('pointerdown', outside)
    return () => document.removeEventListener('pointerdown', outside)
  }, [open, onDismiss])
  function close() {
    setOpen(false)
    setQuery('')
    setActive(0)
    onDismiss?.()
  }
  function select(player: Player) {
    setOpen(false)
    setQuery('')
    setActive(0)
    choose(player.id)
  }
  function move(next: number) {
    setActive(next)
    document.getElementById(listId + '-' + next)?.scrollIntoView({ block: 'nearest' })
  }
  const summary = matches.length > options.length
    ? `Showing ${options.length} of ${matches.length} players`
    : `${matches.length} matching ${matches.length === 1 ? 'player' : 'players'}`

  return <div className="player-picker" ref={container} onBlur={event => {
    if (!event.currentTarget.contains(event.relatedTarget)) close()
  }}>
    <div className="picker-field">
      <input ref={input} type="text" role="combobox" aria-label={'Search ' + label}
        autoComplete="off" spellCheck={false} aria-autocomplete="list" aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-activedescendant={open && current >= 0 ? listId + '-' + current : undefined}
        placeholder="Search name, team or position" value={open ? query : selected?.name ?? ''}
        onFocus={() => setOpen(true)} onClick={() => setOpen(true)}
        onChange={event => { setQuery(event.target.value); setActive(0); setOpen(true) }}
        onKeyDown={event => {
          if (event.nativeEvent.isComposing) return
          if (event.key === 'Escape' && open) { event.preventDefault(); close() }
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault()
            if (!open) setOpen(true)
            else if (options.length) move((current + (event.key === 'ArrowDown' ? 1 : -1) + options.length) % options.length)
          }
          if (event.key === 'Enter' && open && current >= 0) { event.preventDefault(); select(options[current]) }
        }}/>
      <span className="search-icon" aria-hidden="true"/>
    </div>
    {open && <div className="suggestions">
      <div className="suggestion-head">{query.trim() ? 'Search results' : 'Suggested players'}</div>
      <div role="listbox" aria-label={label + ' suggestions'} id={listId}>
        {options.map((player, i) => <div role="option" aria-selected={i === current}
          key={player.id} id={listId + '-' + i} className="suggestion"
          onMouseDown={event => event.preventDefault()} onMouseEnter={() => setActive(i)}
          onClick={() => select(player)}>
          <PlayerPortrait player={player}/><strong>{player.name}</strong><span>{player.position} · {player.team}</span>
        </div>)}
      </div>
      <div className="suggestion-foot" role="status">{options.length ? summary : 'No matches. Try a last name or team abbreviation.'}</div>
    </div>}
  </div>
}
