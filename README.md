# FantasyAI

FantasyAI helps fantasy football managers compare NFL players and trade packages using weekly projections.

[Live demo](https://drive.google.com/file/d/16DGtsKZZO0SibYlyLrZA5CpeWBxE0Qwn/view?usp=sharing) · [Hosted app](https://fantasy-ai-production-048ed7ef.up.railway.app)

- Compare two players or trade packages of up to three players per side in Standard, Half PPR, or PPR.
- See recent scoring and how matchup, role, and availability affect each projection.
- Get an optional OpenAI explanation of the projected result.

## Run locally

Requires Node.js 22+ and Python 3.9+ for live NFL data.

```sh
npm ci
npm run dev
```

The app uses bundled demo data until a live import succeeds. Run `npm run data:refresh` to refresh NFL data manually. To enable OpenAI features locally, set `OPENAI_API_KEY` in the Git-ignored `.env` file.

## Build from source

```sh
npm run build
npm start
```
