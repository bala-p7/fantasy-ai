import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import './style.css'

import PlayerPortrait from './PlayerPortrait'
import PlayerPicker from './PlayerPicker'
import { buildPlayerIndex, type Player } from './playerSearch'

type Catalog = { projectionWeek?: number | null; updatedAt?:string; aiEnabled:boolean; source:string; period:string; players:Player[] }
type Breakdown = {
  narrativeScore?:number; narrativeReasons?:string[]
  baseline:number; matchupImpact:number; roleImpact:number; availabilityImpact:number
  events:{playerId?:string; source:string; url:string; published:string; excerpt:string}[]
}
type Projection = Player & { breakdown?:Breakdown; rank:number; positionCount:number; recent:number; season:number; points:number; usage:number; availability:number; history:{week:number; points:number}[] }
type Result = { sides:Projection[][]; totals:number[]; delta:number; title:string; explanation:string; notes:string[]; explanationSource:string }
function pointChange(value: number) {
  return (value > 0 ? 'adds ' : 'subtracts ') + Math.abs(value).toFixed(2) +
    (Math.abs(value) === 1 ? ' point' : ' points')
}

function RecommendationDetails({result, mode}: {result: Result; mode: Mode}) {
  const players = result.sides.flat()
  const live = players.every(player => player.breakdown)
  const availabilityNote = result.notes.find(note => /on bye|availability assumption|is listed as/.test(note))
  const caveat = availabilityNote ?? result.notes.find(note => note.includes('no rated matchup'))
  const eligibility = result.notes.some(note => note.includes('eligible for your lineup slot'))
  return <div className="decision-details">
    {players.map(player => {
      const b = player.breakdown
      const reasons = [...new Set(b?.narrativeReasons)]
      // The refresh also attaches teammates’ reports as background evidence.
      const reports = (b?.events ?? []).filter(event => event.playerId === player.id)
      const hasNarrative = !!b && (b.roleImpact !== 0 || reasons.length > 0 || reports.length > 0)
      if (mode === 'trade' && !hasNarrative) return null
      return <div className="decision-player" key={player.id}>
        <p><b>{player.name}</b>{b ? <>
          {' starts at '}{b.baseline.toFixed(2)} baseline points.
          {b.matchupImpact !== 0 && ' The matchup' + (player.opponent ? ' against ' + player.opponent : '') + ' ' + pointChange(b.matchupImpact) + '.'}
          {b.roleImpact !== 0 && ' The narrative adjustment ' + pointChange(b.roleImpact) + '.'}
          {b.availabilityImpact !== 0 && ' His availability ' + pointChange(b.availabilityImpact) + '.'}
          {' His final projection is '}<b>{player.points.toFixed(2)} points.</b>
        </> : <> averages {player.recent.toFixed(2)} points over his last three recorded games and {player.season.toFixed(2)} across the season.
          His adjusted projection is <b>{player.points.toFixed(2)} points.</b></>}</p>
        {b && hasNarrative && <div className="decision-narrative">
          <p><b>Narrative{b.narrativeScore !== undefined && ' (' + b.narrativeScore + '/100)'}</b>
            {' · '}{reasons.join(' ') || (reports.length ? 'Role reporting for ' + player.name + '.' : 'The model records a net effect without a player-specific reason.')}
            {b.roleImpact === 0 && ' The net effect rounds to 0.00 points in this format.'}</p>
          {reports.map(event => <p key={[event.url, event.excerpt].join('|')}>“{event.excerpt}” <a href={event.url} target="_blank" rel="noreferrer">{event.source} · {new Date(event.published).toLocaleDateString()}</a></p>)}
        </div>}
      </div>
    })}
    <p className="decision-context">{live
      ? 'Workload favors the last four active games. Efficiency leans on earlier games.'
      : 'Sample projections weight recent scoring 60% and season scoring 40%, then adjust for usage, matchup and availability.'}
      {caveat && ' ' + caveat}
      {eligibility && ' Check lineup eligibility across positions.'}
    </p>
  </div>
}

function comparisonTone(difference: number) {
  return difference > 0 ? ' ahead' : difference < 0 ? ' behind' : ''
}

function RecentGames({sides, week}: {sides: Projection[][]; week?: number | null}) {
  const [aligned, setAligned] = useState(true)
  const players = sides.flat()
  const latest = week ? week - 1 : Math.max(0, ...players.flatMap(p => p.history.map(g => g.week)))
  const weeks = [latest - 2, latest - 1, latest].filter(w => w > 0)
  const cards = players.map(player => ({
    player,
    games: aligned ? weeks.map(w => ({week: w, points: player.history.find(g => g.week === w)?.points}))
      : player.history.slice(-3),
  }))
  const scores = cards.flatMap(card => card.games.flatMap(g => g.points ?? []))
  const low = Math.floor(Math.min(0, ...scores) / 5) * 5
  const high = Math.max(5, Math.ceil(Math.max(0, ...scores) / 5) * 5)
  const range = high - low
  const zero = -low / range * 100

  return <section className="recent-games" aria-labelledby="recent-games-heading">
    <div className="recent-heading">
      <h3 id="recent-games-heading">Recent fantasy points</h3>
      <div className="recent-window" role="group" aria-label="Chart time window">
        <button aria-pressed={aligned} onClick={() => setAligned(true)}>Last 3 weeks</button>
        <button aria-pressed={!aligned} onClick={() => setAligned(false)}>Last 3 games</button>
      </div>
    </div>
    <p className="recent-games-legend"><i className="above-key"/> Above <i className="below-key"/> Below</p>
    <div className="recent-games-grid">{cards.map(({player, games}) =>
      <div className="recent-games-card" key={player.id}>
        <h4>{player.name} <small>{player.team} · {player.position}</small></h4>
        {games.length ? <div className="recent-plot">
          <div className="recent-axis" aria-hidden="true"><span>{high}</span><span>{low}</span></div>
          <ol>{games.map(({week, points}) => {
            const peers = players.filter(p => p.id !== player.id)
              .flatMap(p => p.history.filter(g => g.week === week).map(g => g.points))
            const baseline = peers.length ? peers.reduce((sum, score) => sum + score, 0) / peers.length : player.season
            const tone = points === undefined ? '' : comparisonTone(Math.round((points - baseline) * 100))
            const basis = peers.length ? 'peer average' : 'season average'
            const description = points === undefined ? 'No recorded game'
              : (tone === ' ahead' ? 'Above' : tone === ' behind' ? 'Below' : 'Even with') + ' ' + basis + ' of ' + baseline.toFixed(2) + ' points'
            return <li key={week} title={description}>
              <strong>{points?.toFixed(2) ?? '—'}<span className="sr-only"> {description}</span></strong>
              <div className="recent-games-track" aria-hidden="true">
                <span className="recent-games-zero" style={{bottom: zero + '%'}}/>
                {points !== undefined && <span className={'recent-games-bar' + tone + (points < 0 ? ' negative' : '')}
                  style={{bottom: (Math.min(0, points) - low) / range * 100 + '%', height: Math.abs(points) / range * 100 + '%'}}/>}
              </div>
              <span>Wk {week}</span>
            </li>
          })}</ol>
        </div> : <p>No games recorded in this window.</p>}
      </div>)}</div>
    {cards.some(c => c.games.some(g => g.points === undefined)) && <p className="recent-missing">— No recorded game</p>}
  </section>
}

type Mode = 'start' | 'trade'

async function read<T>(url:string, options?:RequestInit):Promise<T> {
  const response = await fetch(url, options)
  const body = await response.json()
  if (!response.ok) throw new Error(body.error || 'Request failed.')
  return body
}

function ProjectedScore({points}:{points:number}) {
  const number = useRef<HTMLSpanElement>(null)
  const current = useRef(0)

  useLayoutEffect(() => {
    const preference = window.matchMedia('(prefers-reduced-motion: reduce)')
    const from = current.current
    const start = performance.now()
    let frame = 0
    function show(value:number) {
      current.current = value
      if (number.current) number.current.textContent = value.toFixed(2)
    }
    function tick(now:number) {
      const progress = Math.min(1, Math.max(0, (now - start) / 520))
      show(from + (points - from) * (1 - (1 - progress) ** 3))
      if (progress < 1) frame = requestAnimationFrame(tick)
    }
    function finish() {
      cancelAnimationFrame(frame)
      show(points)
    }
    if (preference.matches) finish()
    else tick(start)
    preference.addEventListener('change', finish)
    return () => {
      cancelAnimationFrame(frame)
      preference.removeEventListener('change', finish)
    }
  }, [points])

  return <strong><span ref={number} aria-hidden="true"/><span className="sr-only">{points.toFixed(2)}</span></strong>
}

function Workspace({catalog}:{catalog:Catalog}) {
  const [mode, setMode] = useState<Mode>(() => location.hash === '#trade' ? 'trade' : 'start')
  const [format, setFormat] = useState('PPR')
  const [sides, setSides] = useState<string[][]>([...catalog.players].sort((a,b)=>Number(!!a.issue)-Number(!!b.issue)).slice(0,2).map(p=>[p.id]))
  const index = useMemo(() => buildPlayerIndex(catalog.players), [catalog])
  const used = useMemo(() => sides.flat(), [sides])
  const [adding, setAdding] = useState<number | null>(null)
  const [newPlayer, setNewPlayer] = useState<string | null>(null)
  const addButtons = useRef<(HTMLButtonElement | null)[]>([])
  const [result, setResult] = useState<Result | null>(null)
  const [error, setError] = useState('')
  const [request, setRequest] = useState(0)
  const [pending, setPending] = useState(true)
  const [explain, setExplain] = useState(false)
  useEffect(()=>{
    const controller = new AbortController()
    setError('')
    setPending(true)
    read<Result>('/api/analyze', { method:'POST', headers:{'Content-Type':'application/json'},
      signal:controller.signal, body:JSON.stringify({mode,format,left:sides[0],right:sides[1],explain}) })
      .then(data=>{if(!controller.signal.aborted) setResult(data)})
      .catch(err=>{if(!controller.signal.aborted) {setError(err.message); setResult(null)}})
      .finally(()=>{if(!controller.signal.aborted) setPending(false)})
    return ()=>controller.abort()
  },[sides,mode,format,request,explain])
  const tradePoints = result?.sides.flat().map(player => player.points) ?? []
  const tradeMin = Math.min(0, ...tradePoints)
  const tradeRange = (Math.max(0, ...tradePoints) - tradeMin) || 1
  const recalculating = pending && !explain

  useEffect(() => {
    function navigate() {
      const nextMode = location.hash === '#trade' ? 'trade' : 'start'
      if (nextMode === mode) return
      setAdding(null)
      setExplain(false)
      setNewPlayer(null)
      setMode(nextMode)
      if (nextMode === 'start') setSides(current => current.map(side => side.slice(0, 1)))
    }
    window.addEventListener('hashchange', navigate)
    return () => window.removeEventListener('hashchange', navigate)
  }, [mode])
  function replaceSide(index:number, players:string[]) {
    setExplain(false); setSides(sides.map((side,i)=>i===index?players:side))
  }
  return <>
    <header>
      <div className="shell fantasy-header">
        <a href="#start" className="brand"><i aria-hidden="true">≋</i> FantasyAI</a>
        <nav aria-label="Breadcrumb" className="fantasy-breadcrumbs">
          <a href="#start" aria-current={mode === 'start' ? 'page' : undefined}>Start / Sit</a>
          <span aria-hidden="true">/</span>
          <a href="#trade" aria-current={mode === 'trade' ? 'page' : undefined}>Trade Analyzer</a>
        </nav>
      </div>
    </header>
    <main className="shell comparison-workspace">
      <div className="comparison-layout">
      <section aria-labelledby="comparison-heading">
        <div className="comparison-heading"><div>
          <small>{catalog.projectionWeek ? 'Week ' + catalog.projectionWeek : catalog.period}</small>
          <h1 id="comparison-heading">{mode === 'start' ? 'Player comparison' : 'Trade analyzer'}<span>.</span></h1>
        </div><label className="compact-scoring">Scoring
          <select value={format} onChange={event => {setExplain(false); setFormat(event.target.value)}}>
            {['Standard','Half PPR','PPR'].map(f => <option key={f}>{f}</option>)}
          </select>
        </label></div>
        {mode === 'start' ? <div className="duel">{sides.map((side, i) => {
          const player = catalog.players.find(p => p.id === side[0])!
          const projection = result?.sides[i]?.[0]
          const ready = !recalculating && projection?.id === player.id && result?.sides.every(group => group.length === 1)
          const difference = ready && result ? result.totals[i] - result.totals[1-i] : 0
          const flagged = player.bye || player.availability === 0
          const status = player.bye ? 'Bye week' : player.injury || 'Unavailable'
          const statusLabel = ({IR: 'Injured reserve', PUP: 'Physically unable to perform', Sus: 'Suspended'} as Record<string, string>)[status] ?? status
          return <article key={i} className={'duel-card duel-' + i + (flagged ? ' zero-projection' : comparisonTone(difference))} aria-label={'Player ' + (i === 0 ? 'A' : 'B')}>
            <div className="duel-top"><span>{player.team} · {player.position}</span>
              {flagged ? <span className="availability-badge">{statusLabel}</span>
                : difference !== 0 && <span className="start-pick">{difference > 0 ? 'Start pick' : 'Trails'}</span>}
            </div>
            <div className="duel-stat"><div>
              <small>Projected points</small>
              {flagged ? <strong>0.00</strong> : ready && projection ? <ProjectedScore points={projection.points}/> : <strong>—</strong>}
            </div><PlayerPortrait player={player} featured/></div>
            <div className="duel-identity"><PlayerPicker index={index} selected={player} used={used}
              label={'Player ' + (i === 0 ? 'A' : 'B')} choose={id => replaceSide(i,[id])}/>
              <small>{player.bye ? 'No game scheduled' : player.opponent ? 'vs ' + player.opponent : 'Opponent unavailable'}{!flagged && player.injury && ' · ' + player.injury}</small>
              {flagged && <p className="availability-note">{player.bye
                ? 'A bye week carries no projected points.'
                : 'The availability rule sets this projection to zero while this designation applies.'}</p>}
            </div>
          </article>
        })}<span className="duel-vs" aria-hidden="true">vs</span></div>
        : <div className="duel trade-board">{sides.map((side,i) => {
          const ready = result && !recalculating && side.length === result.sides[i].length &&
            side.every((id,j) => result.sides[i][j].id === id)
          const difference = ready ? result.totals[i] - result.totals[1-i] : 0
          return <article className={'duel-card trade-package duel-' + i + comparisonTone(difference)} key={i} aria-label={i === 0 ? 'You give' : 'You receive'}>
            <div className="package-heading"><h2>{i === 0 ? 'You give' : 'You receive'}</h2>
              {ready && <span className="start-pick">{difference > 0 ? '✓ Projected winner' : difference < 0 ? 'Trails' : 'Tied'}</span>}
            </div>
            <div className="trade-package-total">{ready ? result.totals[i].toFixed(2) : '—'} <small>projected pts</small></div>
            {side.map((id,j)=>{
          const p=catalog.players.find(p=>p.id===id)!
          const points = ready ? result.sides[i][j].points : null
          return <div className={'pick trade-row' + (side.length === 1 ? ' solo' : '') + (newPlayer === id ? ' entering' : '')}
            key={id} id={'picked-' + i + '-' + j} tabIndex={-1}><PlayerPortrait player={p} featured/><div className="pickbody"><PlayerPicker index={index} selected={p} used={used}
            label={(i===0?'First':'Second')+' side player '+(j+1)}
            choose={value=>replaceSide(i,side.map((v,k)=>k===j?value:v))}/>
            <div className="trade-player-meta"><small>{p.position} · {p.team}{p.bye && ' · Bye week'}{p.injury && ' · ' + p.injury}</small>
              {points !== null && <strong>{points.toFixed(2)} pts</strong>}
            </div>
            {points !== null && <div className="trade-player-track" aria-hidden="true">
              <span className="trade-player-zero" style={{left: -tradeMin / tradeRange * 100 + '%'}} />
              <span className="trade-player-fill" style={{
                left: (Math.min(0, points) - tradeMin) / tradeRange * 100 + '%',
                width: Math.abs(points) / tradeRange * 100 + '%',
              }} />
            </div>}
          </div>
          {side.length>1&&<button className="remove" aria-label={'Remove '+p.name} onClick={()=>replaceSide(i,side.filter((_,k)=>k!==j))}>×</button>}</div>
        })}
        {side.length < 3 && index.some(entry => !used.includes(entry.player.id)) && <>
          <button className="add" hidden={adding === i} ref={node => {addButtons.current[i] = node}}
            onClick={() => setAdding(i)}>+ Add player</button>
          {adding === i && <div className="add-picker" onKeyDown={event => {
            if (event.key === 'Escape') requestAnimationFrame(() => addButtons.current[i]?.focus())
          }}><PlayerPicker index={index} used={used} label={'player to ' + (i === 0 ? 'give' : 'receive')}
            onDismiss={() => setAdding(null)} choose={id => {
              setNewPlayer(id)
              replaceSide(i, [...side, id])
              setAdding(null)
              requestAnimationFrame(() => document.getElementById('picked-' + i + '-' + side.length)?.focus({preventScroll: true}))
            }}/></div>}
        </>}</article>
        })}</div>}
      </section>
      <section className="verdict" aria-label="Recommendation">
        {result && !recalculating ? <>
          <div className="verdict-body">
            <div className="verdict-label">{mode === 'start' ? 'Lineup recommendation' : 'Trade outlook'}</div>
            <h2 role="status">{result.title}</h2>
            {explain && !pending ? <div aria-live="polite">
              <p>{result.explanation}</p>
              <RecommendationDetails result={result} mode={mode}/>
              <div className="verdict-source">{result.explanationSource} · {format}</div>
            </div> : <div className="verdict-source">
              <button disabled={pending} onClick={() => {
                setPending(true)
                setExplain(true)
              }}>{explain ? 'Explaining…' : 'Explain decision ↗'}</button>
            </div>}
          </div>
          <div className="verdict-margin"><small>{mode === 'trade' ? 'Net weekly change' : 'Projected edge'}</small>
            <strong className={mode === 'trade' ? comparisonTone(result.delta).trim() : ''}>
              {mode === 'trade' && result.delta !== 0 && (result.delta > 0 ? '+' : '−')}{Math.abs(result.delta).toFixed(2)} pts
            </strong>
          </div>
        </> : <div role="status" className="verdict-body"><div className="verdict-label">Recommendation</div>
          <p>{error || 'Calculating projections…'} {error && <button onClick={() => setRequest(n => n + 1)}>Retry</button>}</p>
        </div>}
      </section></div>
      {!result && !error && <section className="panel evidence evidence-loading" aria-hidden="true"><h2>Projection breakdown</h2><div/><div/></section>}
      {result&&<section className="panel evidence"><div className="sectionhead"><h2>Projection breakdown</h2><span className="meta">{format.toUpperCase()} · POINTS PER GAME</span></div>
      <RecentGames sides={result.sides} week={catalog.projectionWeek}/>
      <div className={'scroll' + (recalculating ? ' awaiting' : '')}><table><thead><tr>{(result.sides[0][0].breakdown
          ? ['Player','Baseline','Matchup','Narrative','Availability','Projection']
          : ['Player','Season avg','Last 3 avg','Usage','Availability','Projection']).map(t=><th key={t}>{t}</th>)}</tr></thead><tbody>{result.sides.flat().map((p, i) => {
        const peer = mode === 'start' && !recalculating ? result.sides[1-i]?.[0] : undefined
        const metric = (value: number, comparison?: number, suffix = '') =>
          <span className={'metric' + comparisonTone(value - (comparison ?? value))}>{value.toFixed(2)}{suffix}</span>
        return <tr key={p.id}>
          <td>{p.name} <small title="Rank among same-position players in this catalog">{p.position} {p.rank}/{p.positionCount}</small></td>
          {p.breakdown ? <><td>{p.breakdown.baseline.toFixed(2)}</td>
          {[p.breakdown.matchupImpact,p.breakdown.roleImpact,p.breakdown.availabilityImpact].map((v,i)=>
            <td key={i} className={comparisonTone(v).trim()}>{i === 1 && p.breakdown?.narrativeScore !== undefined && <b>{p.breakdown.narrativeScore}/100 · </b>}{v > 0 ? '+' : ''}{v.toFixed(2)}</td>)}</> : <><td>{metric(p.season, peer?.season)}</td>
          <td>{metric(p.recent, peer?.recent)}</td>
          <td>{metric(p.usage, 1, '×')}</td>
          <td><span className={'metric' + (p.availability < 1 ? ' behind' : '')}>{Math.round(100*p.availability)}%</span></td></>}
          <td><b>{metric(p.points, peer?.points)}</b></td>
        </tr>
      })}</tbody></table></div>
</section>}
      <small className="source comparison-source">Data source · {catalog.source}{catalog.updatedAt && <> · Refreshed {new Date(catalog.updatedAt).toLocaleString()}</>}</small>
    </main>
  </>
}

function App() {
  const [catalog,setCatalog]=useState<Catalog|null>(null)
  const [error,setError]=useState('')
  useEffect(()=>{read<Catalog>('/api/players').then(setCatalog).catch(e=>setError(e.message))},[])
  useLayoutEffect(() => {
    if (catalog || error) document.getElementById('opening')?.remove()
  }, [catalog, error])
  if (error) return <main className="shell intro"><h1>FantasyAI<span>.</span></h1><p role="alert">{error}</p><button onClick={()=>location.reload()}>Retry</button></main>
  if (!catalog) return null
  return <Workspace catalog={catalog}/>
}
createRoot(document.getElementById('root')!).render(<App/>)
