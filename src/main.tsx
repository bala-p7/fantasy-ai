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
  events:{source:string; url:string; published:string; excerpt:string}[]
}
type Projection = Player & { breakdown?:Breakdown; rank:number; positionCount:number; recent:number; season:number; points:number; usage:number; availability:number; history:{week:number; points:number}[] }
type Result = { sides:Projection[][]; totals:number[]; delta:number; title:string; explanation:string; notes:string[]; explanationSource:string }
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
  const [mode, setMode] = useState<Mode>('start')
  const [format, setFormat] = useState('PPR')
  const [sides, setSides] = useState<string[][]>([...catalog.players].sort((a,b)=>Number(!!a.issue)-Number(!!b.issue)).slice(0,2).map(p=>[p.id]))
  const index = useMemo(() => buildPlayerIndex(catalog.players), [catalog])
  const used = useMemo(() => sides.flat(), [sides])
  const [adding, setAdding] = useState<number | null>(null)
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
  const recalculating = pending && !explain

  function changeMode(value:Mode) {
    if (value === mode) return
    setAdding(null); setExplain(false); setMode(value)
    if (value==='start') setSides(sides.map(side=>side.slice(0,1)))
  }
  function replaceSide(index:number, players:string[]) {
    setExplain(false); setSides(sides.map((side,i)=>i===index?players:side))
  }
  return <>
    <header><div className="shell flex items-center justify-between"><div className="brand"><i aria-hidden="true">≋</i> Fieldwork</div><span className="meta">FANTASY FOOTBALL</span></div></header>
    <main className="shell comparison-workspace">
      <nav aria-label="Analyzer" className="tabs">{(['start','trade'] as Mode[]).map(m=><button key={m} aria-pressed={mode===m} onClick={()=>changeMode(m)}>{m==='start'?'Start / sit':'Trade analyzer'}</button>)}</nav>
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
          const lead = ready && result && result.totals[i] > result.totals[1-i]
          return <article key={i} className={'duel-card duel-' + i} aria-label={'Player ' + (i === 0 ? 'A' : 'B')}>
            <div className="duel-top"><span>{player.team} · {player.position}</span>
              {lead && <span className="start-pick">Start pick</span>}
            </div>
            <div className="duel-stat"><div>
              <small>Projected points</small>
              {ready && projection ? <ProjectedScore points={projection.points}/> : <strong>—</strong>}
            </div><PlayerPortrait player={player} featured/></div>
            <div className="duel-identity"><PlayerPicker index={index} selected={player} used={used}
              label={'Player ' + (i === 0 ? 'A' : 'B')} choose={id => replaceSide(i,[id])}/>
              <small>{player.opponent ? 'vs ' + player.opponent : 'Opponent unavailable'}{player.status && ' · ' + player.status}</small>
            </div>
          </article>
        })}<span className="duel-vs" aria-hidden="true">vs</span></div>
        : <div className="duel trade-board">{sides.map((side,i) => {
          const ready = result && !recalculating && side.length === result.sides[i].length &&
            side.every((id,j) => result.sides[i][j].id === id)
          return <article className={'duel-card trade-package duel-' + i} key={i} aria-label={i === 0 ? 'You give' : 'You receive'}>
            <div className="package-heading"><h2>{i === 0 ? 'You give' : 'You receive'}</h2>
              <small>{side.length} {side.length === 1 ? 'player' : 'players'}</small></div>
            <div className="duel-stat"><div><small>Weekly projected points</small>
              {ready ? <ProjectedScore points={result.totals[i]}/> : <strong>—</strong>}
            </div></div>
            {side.map((id,j)=>{
          const p=catalog.players.find(p=>p.id===id)!
          return <div className="pick" key={j} id={'picked-' + i + '-' + j} tabIndex={-1}><PlayerPortrait player={p}/><div className="pickbody"><PlayerPicker index={index} selected={p} used={used}
            label={(i===0?'First':'Second')+' side player '+(j+1)}
            choose={value=>replaceSide(i,side.map((v,k)=>k===j?value:v))}/><small>{ready && <b>{result.sides[i][j].points.toFixed(2)} pts · </b>}{p.position} · {p.team}{p.status?' · '+p.status:''}{p.opponent?' · vs '+p.opponent:''}</small></div>
          {side.length>1&&<button className="remove" aria-label={'Remove '+p.name} onClick={()=>replaceSide(i,side.filter((_,k)=>k!==j))}>×</button>}</div>
        })}
        {side.length < 3 && index.some(entry => !used.includes(entry.player.id)) && <>
          <button className="add" hidden={adding === i} ref={node => {addButtons.current[i] = node}}
            onClick={() => setAdding(i)}>+ Add player</button>
          {adding === i && <div className="add-picker" onKeyDown={event => {
            if (event.key === 'Escape') requestAnimationFrame(() => addButtons.current[i]?.focus())
          }}><PlayerPicker index={index} used={used} label={'player to ' + (i === 0 ? 'give' : 'receive')}
            onDismiss={() => setAdding(null)} choose={id => {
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
            <p aria-live="polite">{result.explanation}</p>
            <div className="verdict-source">{result.explanationSource} · {format}
              {catalog.aiEnabled && <button disabled={pending} onClick={() => {setExplain(true); setRequest(n => n + 1)}}>
                {pending ? 'Explaining…' : 'Explain decision ↗'}
              </button>}
            </div>
          </div>
          <div className="verdict-margin"><small>{mode === 'trade' ? 'Net weekly change' : 'Projected edge'}</small>
            <strong>{mode === 'trade' && result.delta > 0 ? '+' : ''}{(mode === 'trade' ? result.delta : Math.abs(result.delta)).toFixed(2)}</strong>
            <span>points</span>
          </div>
        </> : <div role="status" className="verdict-body"><div className="verdict-label">Recommendation</div>
          <p>{error || 'Calculating projections…'} {error && <button onClick={() => setRequest(n => n + 1)}>Retry</button>}</p>
        </div>}
      </section></div>
      {!result && !error && <section className="panel evidence evidence-loading" aria-hidden="true"><h2>Projection breakdown</h2><div/><div/></section>}
      {result&&<section className="panel evidence"><div className="sectionhead"><h2>Projection breakdown</h2><span className="meta">{format.toUpperCase()} · POINTS PER GAME</span></div>
      <div className={'scroll' + (recalculating ? ' awaiting' : '')}><table><thead><tr>
        {(result.sides[0][0].breakdown
          ? ['Player','Baseline','Matchup','Narrative','Availability','Projection']
          : ['Player','Season avg','Last 3 avg','Usage','Availability','Projection']).map(t=><th key={t}>{t}</th>)}
      </tr></thead><tbody>{result.sides.flat().map(p=><tr key={p.id}>
        <td>{p.name} <small title="Rank among same-position players in this catalog">{p.position} {p.rank}/{p.positionCount}</small></td>
        {p.breakdown ? <><td>{p.breakdown.baseline.toFixed(2)}</td>
          {[p.breakdown.matchupImpact,p.breakdown.roleImpact,p.breakdown.availabilityImpact].map((v,i)=>
            <td key={i}>{i === 1 && p.breakdown?.narrativeScore !== undefined && <b>{p.breakdown.narrativeScore}/100 · </b>}{v > 0 ? '+' : ''}{v.toFixed(2)}</td>)}</>
          : <><td>{p.season.toFixed(2)}</td><td>{p.recent.toFixed(2)}</td><td>{p.usage.toFixed(2)}×</td><td>{Math.round(100*p.availability)}%</td></>}
        <td><b>{p.points.toFixed(2)}</b></td></tr>)}</tbody></table></div>
      <details className={recalculating ? 'awaiting' : ''}><summary>Assumptions and uncertainty</summary>
        {result.sides[0][0].breakdown ? <>
          <p>Workload emphasizes the last four active games. Efficiency emphasizes earlier games. Matchups compare each defense with its previous opponents’ expected production.</p>
          <p>Narrative is scored from 0 to 100. A score of 50 is neutral. The signed points show the effect in your scoring format. Availability accounts for a player missing their own game.</p>
          {result.sides.flat().map(p => p.breakdown?.narrativeReasons?.map(reason => <p key={p.id+reason}><b>{p.name}</b> · {reason}</p>))}
          {result.sides.flat().map(p => p.breakdown?.events.map((e,i) => <p key={p.id+i}>{p.name} · {e.excerpt} <a href={e.url} target="_blank" rel="noreferrer">{e.source} · {new Date(e.published).toLocaleDateString()}</a></p>))}
        </> : <p>Sample projections blend recent and season points, then apply usage and availability.</p>}
        {result.notes.map(n=><p key={n}>{n}</p>)}</details></section>}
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
  if (error) return <main className="shell intro"><h1>Fieldwork<span>.</span></h1><p role="alert">{error}</p><button onClick={()=>location.reload()}>Retry</button></main>
  if (!catalog) return null
  return <Workspace catalog={catalog}/>
}
createRoot(document.getElementById('root')!).render(<App/>)
