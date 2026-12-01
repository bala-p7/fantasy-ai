import test from 'node:test'
import assert from 'node:assert/strict'
import { analyze, project } from './analyze.js'

function player(id, stats) {
  return { id, name:id, position:'WR', availability:1, usage:1, games:stats.map((s,i)=>({week:i+1,stats:s})) }
}
const a = player('A', [{receiving_yards:80,receptions:8}])
const b = player('B', [{rushing_yards:100}])
const c = player('C', [{receiving_yards:25}])
const catalog = { players:[a,b,c] }
const input = {mode:'start', format:'PPR', left:['A'], right:['B']}

test('league scoring can reverse the start decision', ()=>{
  assert.equal(analyze(input,catalog).title,'Start A')
  assert.equal(analyze({...input,format:'Standard'},catalog).title,'Start B')
  assert.equal(project(a,'Half PPR').points,12)
})
test('recent sample is last three games, usage and availability scale the blend', ()=>{
  const p = player('QB',[0,100,200,300].map(passing_yards=>({passing_yards})))
  assert.equal(project({...p,availability:.5,usage:1.1},'PPR').points,3.96)
  assert.equal(project({...p,availability:0},'PPR').points,0)
})
test('trade delta is receive minus give and rejects repeated players', ()=>{
  assert.equal(analyze({...input,mode:'trade',right:['B','C']},catalog).delta,-3.5)
  for (const right of [[],['A'],['missing'],['B','C']])
    assert.throws(()=>analyze({...input,right},catalog))
})
test('equal rounded projections produce a tie', ()=>{
  assert.equal(analyze(input,{players:[a,{...a,id:'B'}]}).title,'Even projection')
})

test('unscored positions and missing history remain outside rankings and comparisons', () => {
  const rookie = player('rookie', [])
  const defender = { ...b, id:'defender', position:'CB' }
  const directory = { players:[a,b,rookie,defender] }
  assert.equal(analyze(input, directory).sides[0][0].positionCount, 2)
  assert.throws(() => analyze({...input, left:['rookie']}, directory), /No recorded games/)
  assert.throws(() => analyze({...input, right:['defender']}, directory), /Scoring unavailable/)
})

test('cached football stats are identical across scoring formats and impacts add up', () => {
  const stages = [4,5,6,7].map(receptions=>({receptions,receiving_yards:80}))
  const p = {...a,weekly:{stages,shares:{},events:[],factors:{},team:{},rates:{}}}
  for (const [format,points] of [['Standard',8],['Half PPR',11.5],['PPR',15]]) {
    const projection=project(p,format)
    assert.deepEqual(projection.breakdown.projectedStats, stages[3])
    assert.equal(projection.points,points)
    const {baseline,matchupImpact,roleImpact,availabilityImpact}=projection.breakdown
    assert.equal(baseline+matchupImpact+roleImpact+availabilityImpact,points)
  }
})

test('overall narrative credits inherited opportunity once and uses a scoring-independent scale', () => {
  const weekly = {context:['Depth chart'],stages:[3,3,3,5].map(receptions=>({receptions})),
    shares:{},events:[],factors:{},team:{},rates:{}}
  const eligible = {...a,weekly}
  const ppr = project(eligible,'PPR').breakdown
  assert.equal(ppr.narrativeScore,100)
  assert.equal(ppr.narrativeImpact,2)
  assert.equal(ppr.availabilityImpact,0)
  const standard = project(eligible,'Standard').breakdown
  assert.equal(standard.narrativeScore,ppr.narrativeScore)
  assert.equal(standard.narrativeImpact,0)
  const out = project({...eligible,availability:0,weekly:{...weekly,stages:[...weekly.stages.slice(0,3),{}]}},'PPR').breakdown
  assert.equal(out.narrativeScore,50)
  assert.equal(out.narrativeImpact,0)
  assert.equal(out.availabilityImpact,-3)
})
