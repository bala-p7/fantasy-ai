"""Import one NFL regular season into the local analyzer."""
import argparse
import csv
import io
import json
import math
import ssl
import sys
from datetime import date, datetime, timezone
from pathlib import Path
from tempfile import NamedTemporaryFile
from urllib.request import urlopen

DATA = Path(__file__).resolve().parents[1] / "data"
STATS = ("passing_yards", "passing_tds", "passing_interceptions", "rushing_yards",
         "rushing_tds", "receptions", "receiving_yards", "receiving_tds")
FUMBLES = ("sack_fumbles_lost", "rushing_fumbles_lost", "receiving_fumbles_lost")


def number(row, field):
    value = row[field] or "0"
    result = 0 if value == "NA" else float(value)
    if not math.isfinite(result):
        raise ValueError(f"Invalid {field} for {row['player_id']}")
    return result


def identity(row, fields):
    for field in fields:
        value = (row.get(field) or "").strip()
        if value and value != "NA":
            return value
    return None


def roster_directory(rows, year):
    players = {}
    for row in rows:
        if row["season"] != str(year) or row.get("game_type", "REG") not in {"REG", "", "NA"}:
            continue
        player_id = identity(row, ["gsis_id", "player_id"])
        if not player_id:
            for field in ("sleeper_id", "espn_id", "pfr_id", "esb_id", "sportradar_id", "smart_id"):
                value = identity(row, [field])
                if value:
                    player_id = f"{field}:{value}"
                    break
        if not player_id:
            # Keep unidentified roster records visible without joining stats by name.
            birth = identity(row, ["birth_date"])
            discriminator = birth or f"{row['team']}:{row['position']}"
            player_id = f"roster:{year}:{row['full_name']}:{discriminator}"
        player = players.setdefault(player_id, {
            "id": player_id, "games": [], "rosterHistory": [], "opponent": None,
            "availability": 1, "usage": 1,
        })
        entry = {"week": int(row["week"]), "team": row["team"], "status": row["status"],
                 "position": row["position"]}
        player["rosterHistory"].append(entry)
        if entry["week"] >= player.get("rosterWeek", 0):
            player.update(name=row["full_name"], team=row["team"], position=row["position"],
                          status=row["status"], rosterWeek=entry["week"])
    if not players:
        raise ValueError("No weekly roster records for this season.")
    for player in players.values():
        player["rosterHistory"].sort(key=lambda entry: entry["week"])
    return players


def collect(rows, year, players=None):
    required = {"season", "week", "season_type", "position", "player_id",
                "player_display_name", "team", *STATS, *FUMBLES}
    missing = required.difference(rows.fieldnames or [])
    if missing:
        raise ValueError(f"Missing weekly stats columns: {', '.join(sorted(missing))}")
    players = players if players is not None else {}
    for row in rows:
        if (row["season"] != str(year) or row["season_type"] != "REG"):
            continue
        if not identity(row, ["player_id"]):
            continue  # Team totals sometimes appear without a player ID.
        player = players.setdefault(row["player_id"], {
            "id": row["player_id"], "name": row["player_display_name"],
            "position": row["position"], "opponent": None, "usage": 1,
            "availability": 1, "games": [],
        })
        stats = {field: number(row, field) for field in STATS}
        stats["fumbles_lost"] = sum(number(row, field) for field in FUMBLES)
        player["games"].append({"week": int(row["week"]), "team": row["team"], "stats": stats})
    if len(players) < 2:
        raise ValueError("At least two supported players with regular-season games are required.")
    for player in players.values():
        player["games"].sort(key=lambda game: game["week"])
        if "rosterHistory" not in player:
            player["team"] = player["games"][-1]["team"]
        if len({g["week"] for g in player["games"]}) != len(player["games"]):
            raise ValueError(f"Duplicate player-week for {player['name']}")
    last_week = max((g["week"] for p in players.values() for g in p["games"]), default=0)
    return {"season": year, "source": f"nflverse · {year}", "period": f"Through week {last_week}",
            "players": sorted(players.values(), key=lambda player: player["name"])}


def download(url, timeout=45):
    context = ssl.create_default_context()
    system_bundle = Path("/etc/ssl/cert.pem")
    if sys.platform == "darwin" and system_bundle.is_file():
        context.load_verify_locations(cafile=str(system_bundle))
    return urlopen(url, timeout=timeout, context=context)


def feed(url):
    with download(url, timeout=30) as response:
        return json.load(response)


def add_current_context(catalog, season):
    today = date.today()
    active_season = today.year - int(today.month < 3)
    if season != active_season:
        raise ValueError("Current context requires the current NFL season.")
    records = feed("https://api.sleeper.app/v1/players/nfl")
    by_id = {p["gsis_id"]: p for p in records.values() if p.get("gsis_id")}
    base = "https://site.api.espn.com/apis/site/v2/sports/football/nfl/"
    events = feed(base + "scoreboard").get("events", [])
    news = feed(base + "news").get("articles", [])
    opponents = {}
    for event in sorted(events, key=lambda e: e["date"]):
        if event["status"]["type"]["state"] != "pre":
            continue
        teams = [c["team"]["abbreviation"] for c in event["competitions"][0]["competitors"]]
        if len(teams) == 2:
            for team, opponent in (teams, reversed(teams)):
                opponents.setdefault(team, opponent)
    for player in catalog["players"]:
        record = by_id.get(player["id"], {})
        team = record.get("team") or player["team"]
        player["opponent"] = opponents.get("LAR" if team == "LA" else team)
        status = record.get("injury_status")
        if status:
            player["injury"] = status
            player["availability"] = 0 if status in {"Out", "IR", "PUP", "Sus"} else 1
        for article in news:
            summary = article.get("headline", "") + " " + article.get("description", "")
            if player["name"].casefold() in summary.casefold():
                player["headline"] = article["headline"]
                break
    stamp = datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M UTC")
    catalog["source"] += f" · Sleeper and ESPN as of {stamp}"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    today = date.today()
    parser.add_argument("season", nargs="?", type=int, default=today.year - int(today.month < 3))
    parser.add_argument("--csv", type=Path, help="Read a downloaded weekly stats CSV.")
    parser.add_argument("--rosters-csv", type=Path, help="Read a downloaded weekly roster CSV.")
    parser.add_argument("--current-context", action="store_true")
    parser.add_argument("--if-stale", action="store_true", help="Skip if already refreshed today.")
    args = parser.parse_args()
    snapshot = DATA / "imported.json"
    if args.if_stale and snapshot.exists():
        cached = json.loads(snapshot.read_text())
        if cached.get("season") == args.season and cached.get("updatedAt"):
            refreshed = datetime.fromisoformat(cached["updatedAt"]).astimezone()
            if refreshed.date() == today:
                return
    base = "https://github.com/nflverse/nflverse-data/releases/download/"
    def source(path, asset):
        if path:
            return path.open(encoding="utf-8-sig", newline="")
        return io.TextIOWrapper(download(base + asset), encoding="utf-8-sig", newline="")

    with source(args.rosters_csv, f"weekly_rosters/roster_weekly_{args.season}.csv") as stream:
        players = roster_directory(csv.DictReader(stream), args.season)
    with source(args.csv, f"stats_player/stats_player_week_{args.season}.csv") as stream:
        catalog = collect(csv.DictReader(stream), args.season, players)
    if args.current_context:
        add_current_context(catalog, args.season)
    catalog["updatedAt"] = datetime.now(timezone.utc).isoformat()
    with NamedTemporaryFile("w", dir=DATA, delete=False, encoding="utf8") as dest:
        json.dump(catalog, dest, allow_nan=False)
    Path(dest.name).replace(DATA / "imported.json")
    print(f"Imported {len(catalog['players'])} players. Reload the app to use the new catalog.")


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, KeyError) as error:
        sys.exit(f"Import failed: {error}")
