# Fieldwork — CSCE 289 Fantasy Sim

Fieldwork compares weekly start/sit options and trade packages. The local server checks for a current NFL snapshot on startup. Until the first successful import, it serves ten clearly labeled demo players.

## Run from VS Code

Open the repository in VS Code, then run these commands in its terminal with Node.js 22 or newer.

```sh
npm ci
npm run dev
```

Open the local URL Vite prints. Both the React app and its Node API run on that address. Select two players and a scoring format. Then switch to Trade analyzer and add a player to either package. Every change recalculates the recommendation.

## Follow one decision through the repo

1. **Collect the data.** The API reads weekly game logs from `data/demo.json` or the snapshot produced by `scripts/import_stats.py`. Each record carries the team, position, usage multiplier, and availability probability. The live context option also attaches available injury, opponent, and news information.
2. **Select the scenario.** The React and TypeScript interface in `src/main.tsx` requests the catalog from `GET /api/players`. It sends the selected IDs, comparison mode and league scoring to `POST /api/analyze`. Tailwind utilities and `src/style.css` control the responsive layout.
3. **Project the points.** In `server/analyze.js`, passing yards earn 0.04 points, rushing and receiving yards 0.1, passing TDs 4, and rushing or receiving TDs 6. Interceptions thrown and lost fumbles each cost 2. Each catch earns 0, 0.5, or 1 depending on league format. The projection is (0.60 × last three recorded games’ average + 0.40 × all recorded games’ average) × usage × availability. With fewer than three games, all available games enter the recent average.
4. **Compare the options.** Start/sit favors the higher weekly projection. A trade compares the incoming weekly sum with the outgoing weekly sum. Each player’s position rank is relative to the loaded catalog. Multi-player totals assume all players contribute. Bench depth, keeper value, replacement players, and rest-of-season schedules are outside the calculation.
5. **Explain the result.** The API in `server/api.js` returns the verdict, component averages, rank, point difference, and uncertainty notes. With a model key configured, **Explain decision** sends that computed evidence to the model for a short explanation. If the model is unavailable, the API returns the local explanation. Open **Assumptions and uncertainty** to inspect the context.
6. **Serve the app.** `vite.config.js` mounts the API in Vite for both local development and build preview. Data is read-only during analysis, so this version uses JSON snapshots and needs no database setup.

## Import real NFL data

Run `npm run data:refresh` to download the current season with Sleeper injury status and ESPN matchup/news context. Python 3.9+ and an internet connection are required. Reload the page after import. The source line gives the catalog size, coverage week and successful refresh time.

The importer reads nflverse weekly rosters for all positions, saves weekly team and roster status, and joins regular-season box scores by player ID. Search a picker by name, team abbreviation or position. Players without game logs and positions outside QB/RB/WR/TE remain visible with an explanation when selected. Only eligible players enter rankings and recommendations.

To import another season, run `python3 scripts/import_stats.py 2025`. For downloaded CSV files, supply both `--rosters-csv PATH` and `--csv PATH`. A successful run atomically replaces `data/imported.json`. A failed import leaves the last successful snapshot available. The server startup refresh and scheduled refresh use `--if-stale` to skip a current-season snapshot already refreshed today.

Historical imports use neutral usage and availability. Current context joins Sleeper injury status to player IDs. Out, IR, PUP, and suspended statuses set availability to zero. Other or missing statuses retain the neutral assumption of one. ESPN opponents and headlines provide context for the explanation.

## Enable the optional model

Create an ignored `.env` file in the repo root, add the following values, and restart Vite. The key stays server-side. Model calls occur only when you click **Explain decision**.

```dotenv
OPENAI_API_KEY=your-key
OPENAI_MODEL=gpt-4o-mini
```

## Check the app

```sh
npm test
npm run build
npm start
```

The tests cover scoring formats, recent-game weighting, availability, trade direction, ties, and invalid selections. The build type-checks the UI and writes the production assets to `dist/`. The final command previews those assets with the local API.
