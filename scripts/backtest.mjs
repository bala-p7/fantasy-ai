import { execFileSync } from 'node:child_process'
import { fantasyPoints, scoring } from '../server/analyze.js'

const format = process.argv[2] || 'PPR'
if (!Object.hasOwn(scoring,format)) throw Error('Unknown scoring format')
const rows = JSON.parse(execFileSync('python3',['scripts/backtest.py', process.argv[3] || 'data/imported.json'],
  {encoding:'utf8',maxBuffer:128*1024*1024}))
const groups = new Map()
for (const [week,position,actual,...stages] of rows) {
  for (const key of [position, week + '/' + position]) {
    const group = groups.get(key) ?? {n:0,sums:[0,0,0]}
    group.n++
    stages.forEach((line,i) => {group.sums[i] += Math.abs(fantasyPoints(line,format)-fantasyPoints(actual,format))})
    groups.set(key,group)
  }
}
console.log('Position or week/position | N | baseline MAE | matchup MAE | full (pregame archive when available)')
for (const [key,{n,sums}] of groups) console.log(key,n,...sums.map(sum=>(sum/n).toFixed(5)))
