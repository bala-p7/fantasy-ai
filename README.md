# Fieldwork — CSCE 289 Fantasy Sim

Fieldwork compares NFL start/sit decisions and weekly trade packages in Standard, Half PPR, and PPR leagues. Node 22+, Python 3.9+, and an internet connection are needed for live refreshes.

```sh
npm ci
npm run data:refresh
npm run dev
```

Set `OPENAI_API_KEY` in the local, Git-ignored `.env` to enable reporting extraction. `OPENAI_MODEL` overrides the default model. Missing news or failed extraction gives a neutral reporting adjustment. The optional **Explain decision** button uses the same configuration.

## Follow a projection

1. `scripts/import_stats.py` joins nflverse regular-season rosters and player box scores on GSIS ID. It joins snap counts using PFR ID, team and week. Play-by-play supplies offensive plays, carries inside the five and targets inside the twenty. Games with offensive participation and zero opportunities count. The Tuesday–Monday NFL schedule determines opponents and byes. If the schedule already lists scores for every game in that slate, the importer projects the next regular-season week. Sleeper supplies the existing availability flag. The importer matches Sleeper IDs, GSIS IDs, ESPN IDs or a unique name/team/position. Any listed injury designation (including Questionable and Doubtful), suspension, PUP, injured reserve or inactive status projects zero under the app’s conservative scoring rule. An unlisted designation alone does not establish an absence.
2. `scripts/projections.py` estimates team plays, attempts, carries and targetable attempts from previous weeks. The remaining plays cover sacks and other outcomes. The most recent four active games get 4:3:2:1 weights, newest first. Opportunity shares blend those rates 65/35 with the earlier season. Efficiency uses 35/65. Each rate uses weighted numerator and denominator totals and configurable pseudo-opportunity strengths. Sparse touch histories use participation trends. Workload and efficiency have separate priors.
3. For every historical opponent, the defense calculation first estimates what that offense and position group would produce from its earlier games. It pools actual and expected totals, compares their rates, then shrinks the ratio with six games of prior weight (18 for TDs). Each factor is bounded to 0.80–1.20. Receiving yards per catch, rushing yards per carry, target share and TD rates have separate factors. With fewer than three position games, broader efficiency rates are used when available. Unsupported position target-share factors are neutral.
4. `scripts/news.mjs` passes timestamped ESPN excerpts, upcoming fixtures and relevant roster IDs to the configured LLM during a refresh. The backend validates IDs, excerpts, dates, source URLs and typed fields. A confirmed absence must agree with Sleeper. Duplicate reports collapse before scoring. Distinct ordinary role reports change only a supported share, by at most 10%, tapered when games since the report already reflect it. A confirmed new starting QB can inherit an available benched QB’s attempts toward a 90% starter share. For absences, the model redistributes only represented work among teammates, using prior splits without the missing player, then participation or depth. A sourced beneficiary can change the redistribution weights.
5. Player workloads and an explicit residual bucket reconcile to the team totals at every stage. QB and receiving estimates are reconciled to common team completions, yards and passing touchdowns. The atomic JSON snapshot contains four scoring-independent stat lines per player. `GET /api/players` omits internal stage data. `POST /api/analyze` uses the existing league scorer and returns the existing fields plus an optional additive breakdown. Its rounded differences follow baseline, matchup, overall narrative, then personal availability. Active beneficiaries receive credit for vacated opportunities once under Narrative. The 0–100 score summarizes the net change in PPR points relative to the matchup projection (two-point denominator floor, 50 neutral, 2.5 score units per percentage point). The adjacent point impact uses the selected scoring format. Former-team games use a provisional 1% yardage uplift, based on this season and up to five prior seasons of nflverse logs. An in-season QB or pass catcher acquired from another team can change passing-game efficiency for teammates. This compares prior-team yards per attempt or target with the receiving team’s earlier rate, scaled by expected role and tapered to zero over four games. Per-player narrative yardage modifiers are capped at ±6%. These contextual weights are experimental. A bye produces zero points.

The server checks on startup and hourly for a stale snapshot. A new Eastern calendar date or a four-hour-old snapshot triggers a refresh. Reopening the webpage fetches the new catalog. If an import fails, the previous complete snapshot remains available. Before a live import, the labeled demo uses its original projection logic.

## Coverage and validation

Route participation requires routes run and team dropbacks. The standard weekly file currently omits these fields, so snaps stand in. Without play-by-play coverage the model uses shrunk historical touchdown rates and box-score attempts, carries and sacks for plays. When neither depth nor active-game evidence is available, the player is outside live projections. Historical imports omit live injury and news context.

```sh
npm test
npm run build
npm run backtest
npm run backtest -- "Half PPR"
```

The walk-forward report gives weekly and pooled MAE by position. It evaluates active player-games with earlier history, starts at Week 2, and excludes the current slate. Team assignment comes from earlier roster records. Each held-out week uses earlier weeks only. Season-end corrections in provider files are possible. Refreshes retain the latest pre-kickoff availability, roster, and validated reporting per team/week. The backtest uses those archives where available. Weeks before collection began use neutral news and availability. A full-model historical column with those fallbacks does not measure the predictive value of news or injury redistribution.

For offline NFL data, pass the season plus `--csv`, `--rosters-csv`, `--snaps-csv`, `--schedule-csv` and `--plays-gz` to the importer. Add `--current-context` only for the current season.

## Deploy on Railway

Connect this GitHub repository and select the branch containing the Dockerfile.
Railway builds the image and runs the React app, Node API, and Python data
refresh in one service. Generate a public domain under **Settings → Networking**
and optionally use `/health` as the health check path.

Add `OPENAI_API_KEY` as a sealed service variable, then redeploy. Use a dedicated
OpenAI key with an enforced monthly spend limit. `OPENAI_MODEL` is optional.
The server allows 30 on-demand explanation attempts per rolling hour per
instance. Scheduled news extraction also uses the key and counts toward the
OpenAI spend limit. The scoring model can continue when OpenAI rejects requests.

The container serves the demo snapshot until a live import succeeds. Snapshot
data is local to the container and is rebuilt after replacement. Set
`REFRESH_NFL_DATA=0` to run a demo-only instance.
