import React, { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import './style.css'

type Player = { id:string; issue:string|null; status?:string; name:string; team:string; position:string; opponent:string | null }
type Catalog = { updatedAt?:string; aiEnabled:boolean; source:string; period:string; players:Player[] }
type Projection = Player & { rank:number; positionCount:number; recent:number; season:number; points:number; usage:number; availability:number; history:{week:number; points:number}[] }
type Result = { sides:Projection[][]; totals:number[]; delta:number; title:string; explanation:string; notes:string[]; explanationSource:string }
type Mode = 'start' | 'trade'

async function read<T>(url:string, options?:RequestInit):Promise<T> {
  const response = await fetch(url, options)
  const body = await response.json()
  if (!response.ok) throw new Error(body.error || 'Request failed.')
  return body
}

function PlayerPicker({players, selected, used, label, choose}:{
  players:Player[]; selected:Player; used:string[]; label:string; choose:(id:string)=>void
}) {
  const [query, setQuery] = useState('')
  const terms = query.trim().toLowerCase().split(/\s+/)
  const matches = players.filter(p => {
    const text = [p.name, p.team, p.position].join(' ').toLowerCase()
    return terms.every(term => text.includes(term))
  })
  return <>
    <input type="search" value={query} aria-label={'Search ' + label}
      placeholder="Search by name, team or position" onChange={e => setQuery(e.target.value)}/>
    <select aria-label={label} value={selected.id} onChange={e => {choose(e.target.value); setQuery('')}}>
      <option value={selected.id}>{selected.name} · {selected.team}</option>
      {matches.filter(p => p.id !== selected.id).map(p =>
        <option key={p.id} value={p.id} disabled={used.includes(p.id)}>
          {p.name} · {p.team} · {p.position}{p.issue ? ' — ' + p.issue : ''}
        </option>)}
    </select>
    {query && <small role="status">{matches.length} matching players</small>}
  </>
}

function Workspace({catalog}:{catalog:Catalog}) {
  const [mode, setMode] = useState<Mode>('start')
  const [format, setFormat] = useState('PPR')
  const [sides, setSides] = useState<string[][]>([...catalog.players].sort((a,b)=>Number(!!a.issue)-Number(!!b.issue)).slice(0,2).map(p=>[p.id]))
  const [result, setResult] = useState<Result | null>(null)
  const [error, setError] = useState('')
  const [request, setRequest] = useState(0)
  const [explain, setExplain] = useState(false)
  useEffect(()=>{
    const controller = new AbortController()
    setResult(null); setError('')
    read<Result>('/api/analyze', { method:'POST', headers:{'Content-Type':'application/json'},
      signal:controller.signal, body:JSON.stringify({mode,format,left:sides[0],right:sides[1],explain}) })
      .then(data=>{if(!controller.signal.aborted) setResult(data)})
      .catch(err=>{if(!controller.signal.aborted) setError(err.message)})
    return ()=>controller.abort()
  },[sides,mode,format,request,explain])
  function changeMode(value:Mode) {
    setExplain(false); setMode(value)
    if (value==='start') setSides(sides.map(side=>side.slice(0,1)))
  }
  function replaceSide(index:number, players:string[]) {
    setExplain(false); setSides(sides.map((side,i)=>i===index?players:side))
  }
  return <>
    <header><div className="shell flex items-center justify-between"><div className="brand"><i aria-hidden="true">≋</i> Fieldwork</div><span className="meta">FANTASY FOOTBALL</span></div></header>
    <main className="shell">
      <div className="intro"><div className="kicker">FANTASY WORKSPACE</div><h1>Lineup lab<span>.</span></h1><p>Compare players and see what drives your next lineup decision.</p></div>
      <nav aria-label="Analyzer" className="tabs">{(['start','trade'] as Mode[]).map(m=><button key={m} aria-pressed={mode===m} onClick={()=>changeMode(m)}>{m==='start'?'Start / sit':'Trade analyzer'}</button>)}</nav>
      <div className="layout"><section className="panel controls"><div className="sectionhead"><h2>{mode==='start'?'Player comparison':'Trade packages'}</h2><span className="dotlabel">{catalog.period}</span></div>
        <div className="label">League scoring</div><div className="scoring" role="group" aria-label="League scoring">{['Standard','Half PPR','PPR'].map(f=><button key={f} aria-pressed={format===f} onClick={()=>{setExplain(false);setFormat(f)}}>{f}</button>)}</div>
        {sides.map((side,i)=><div className="side" key={i}><h3>{mode==='start'?['Player A','Player B'][i]:['You give','You receive'][i]}</h3>{side.map((id,j)=>{
          const p=catalog.players.find(p=>p.id===id)!
          return <div className="pick" key={j}><div className={'jersey jersey'+i}>{p.position}</div><div className="pickbody"><PlayerPicker players={catalog.players} selected={p} used={sides.flat()}
            label={(i===0?'First':'Second')+' side player '+(j+1)}
            choose={value=>replaceSide(i,side.map((v,k)=>k===j?value:v))}/><small>{p.team}{p.status?' · '+p.status:''}{p.opponent?' · vs '+p.opponent:''}</small></div>
          {side.length>1&&<button className="remove" aria-label={'Remove '+p.name} onClick={()=>replaceSide(i,side.filter((_,k)=>k!==j))}>×</button>}</div>
        })}
        {mode==='trade'&&side.length<3&&catalog.players.length>sides.flat().length&&<button className="add" onClick={()=>replaceSide(i,[...side,catalog.players.find(p=>!sides.flat().includes(p.id))!.id])}>+ Add player</button>}</div>)}
        <small className="source">Data source · {catalog.source} · {catalog.players.length.toLocaleString()} players{catalog.updatedAt && <> · Refreshed {new Date(catalog.updatedAt).toLocaleString()}</>}</small>
      </section>
      <section className="result" aria-live="polite"><div className="kicker">RECOMMENDATION</div>
        {result?<><h2>{result.title}</h2><div className="pitch" aria-hidden="true"><div className="midline"></div><span>10</span><span>20</span><span>30</span><span>40</span><span>50</span></div>
        <div className="scores">{result.sides.map((side,i)=><div key={i}><small>{side.map(p=>p.name.split(' ').at(-1)).join(' + ')}</small><strong>{result.totals[i].toFixed(2)}</strong><small>projected pts</small></div>)}</div>
        <p>{result.explanation}</p><div className="resultfoot"><small>{result.explanationSource}</small>{catalog.aiEnabled && <button onClick={()=>{setExplain(true);setRequest(n=>n+1)}}>Explain decision ↗</button>}</div></>:<p>{error||'Calculating projections…'} {error&&<button onClick={()=>setRequest(n=>n+1)}>Retry</button>}</p>}
      </section></div>
      {result&&<section className="panel evidence"><div className="sectionhead"><h2>Projection breakdown</h2><span className="meta">{format.toUpperCase()} · POINTS PER GAME</span></div>
      <div className="scroll"><table><thead><tr>{['Player','Season avg','Last 3 avg','Usage','Availability','Projection'].map(t=><th key={t}>{t}</th>)}</tr></thead><tbody>{result.sides.flat().map(p=><tr key={p.id}><td>{p.name} <small title="Rank among same-position players in this catalog">{p.position} {p.rank}/{p.positionCount}</small></td><td>{p.season.toFixed(2)}</td><td>{p.recent.toFixed(2)}</td><td>{p.usage.toFixed(2)}×</td><td>{Math.round(100*p.availability)}%</td><td><b>{p.points.toFixed(2)}</b></td></tr>)}</tbody></table></div>
      <details><summary>Assumptions and uncertainty</summary><p>Recent games count for 60% and the season average counts for 40%. Usage and availability scale the result.</p>{result.notes.map(n=><p key={n}>{n}</p>)}</details></section>}
    </main>
  </>
}

function App() {
  const [catalog,setCatalog]=useState<Catalog|null>(null)
  const [error,setError]=useState('')
  useEffect(()=>{read<Catalog>('/api/players').then(setCatalog).catch(e=>setError(e.message))},[])
  if (!catalog) return <main className="shell intro" role="status">{error||'Loading player catalog…'} {error&&<button onClick={()=>location.reload()}>Retry</button>}</main>
  return <Workspace catalog={catalog}/>
}
createRoot(document.getElementById('root')!).render(<App/>)
