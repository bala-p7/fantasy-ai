"""Import one NFL regular season into the local analyzer."""
from collections import defaultdict
import argparse
import csv
import io
import json
import math
import ssl
import sys
from datetime import date, datetime, timedelta, timezone
from zoneinfo import ZoneInfo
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


def headshot(row):
    url = (row.get("headshot_url") or "").strip()
    if url.startswith("https://"):
        return url.replace("https://static.www.nfl.com/image/upload/f_auto,q_auto/",
                           "https://static.www.nfl.com/image/upload/f_auto,q_auto,w_96/", 1)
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
        if identity(row, ["pfr_id"]):
            player["pfrId"] = row["pfr_id"]
        entry = {"week": int(row["week"]), "team": row["team"], "status": row["status"],
                 "position": row["position"]}
        player["rosterHistory"].append(entry)
        photo = headshot(row)
        if photo and ("headshotUrl" not in player or entry["week"] >= player.get("rosterWeek", 0)):
            player["headshotUrl"] = photo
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
        if "headshotUrl" not in player and headshot(row):
            player["headshotUrl"] = headshot(row)
        stats = {field: number(row, field) for field in STATS}
        stats["fumbles_lost"] = sum(number(row, field) for field in FUMBLES)
        game = {"week": int(row["week"]), "team": row["team"], "stats": stats,
                "opponent": row.get("opponent_team"), "position": row["position"]}
        for field in ("targets", "carries"):
            if row.get(field) not in (None, "", "NA"):
                game[field] = number(row, field)
        player["games"].append(game)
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


def import_workload(catalog, snaps):
    totals = defaultdict(lambda: defaultdict(float))
    for player in catalog["players"]:
        for game in player["games"]:
            team_week = totals[game["team"], game["week"]]
            for field in ("targets", "carries"):
                if field in game:
                    team_week[field] += game[field]

    by_pfr = {p["pfrId"]: p for p in catalog["players"] if p.get("pfrId")}
    games = {(p["id"], g["week"]): g for p in catalog["players"] for g in p["games"]}
    for row in snaps:
        if row["season"] != str(catalog["season"]) or row["game_type"] != "REG":
            continue
        player = by_pfr.get(row["pfr_player_id"])
        team, week = row["team"], int(row["week"])
        if not player or (team, week) not in totals or row["offense_pct"] in ("", "NA"):
            continue
        game = games.get((player["id"], week))
        if game is None and float(row["offense_snaps"]) > 0 and player["position"] in ("QB", "RB", "WR", "TE"):
            # A player can play offensive snaps without recording a box-score stat.
            game = {"week": week, "team": team, "stats": {}, "position": player["position"],
                    "opponent": row["opponent"], "targets": 0, "carries": 0}
            player["games"].append(game)
            games[player["id"], week] = game
        if game is not None and game["team"] == team:
            game["snapShare"] = float(row["offense_pct"])
    for player in catalog["players"]:
        player["games"].sort(key=lambda g: g["week"])
        for game in player["games"]:
            denominators = totals[game["team"], game["week"]]
            for field, share in (("targets", "targetShare"), ("carries", "carryShare")):
                if field in game and denominators[field] > 0:
                    game[share] = game[field] / denominators[field]


def set_matchups(catalog, schedule, today):
    fixtures = [r for r in schedule if r["season"] == str(catalog["season"]) and r["game_type"] == "REG"]
    if not fixtures:
        raise ValueError("No regular-season schedule for this season.")
    # Tuesday begins a new fantasy week, including for teams that played Thursday.
    start = today - timedelta(days=(today.weekday() - 1) % 7)
    end = start + timedelta(days=7)
    weeks = {int(r["week"]) for r in fixtures if start.isoformat() <= r["gameday"] < end.isoformat()}
    week = min(weeks) if weeks else None
    opponents = {}
    teams = set()
    for row in fixtures:
        home, away = row["home_team"], row["away_team"]
        teams.update((home, away))
        if int(row["week"]) == week:
            opponents.update({home: away, away: home})
    catalog["projectionWeek"] = week
    catalog["modelVersion"] = 3
    for player in catalog["players"]:
        team = player["team"]
        player["opponent"] = opponents.get(team)
        player["bye"] = week is not None and team in teams and team not in opponents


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
    today = datetime.now(ZoneInfo("America/New_York")).date()
    active_season = today.year - int(today.month < 3)
    if season != active_season:
        raise ValueError("Current context requires the current NFL season.")
    records = feed("https://api.sleeper.app/v1/players/nfl")
    by_id = {p["gsis_id"]: p for p in records.values() if p.get("gsis_id")}
    base = "https://site.api.espn.com/apis/site/v2/sports/football/nfl/"
    news = feed(base + "news").get("articles", [])
    for player in catalog["players"]:
        record = by_id.get(player["id"], {})
        if record.get("team"):
            player["team"] = {"LAR": "LA", "WSH": "WAS", "JAC": "JAX"}.get(record["team"], record["team"])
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
    today = datetime.now(ZoneInfo("America/New_York")).date()
    parser.add_argument("season", nargs="?", type=int, default=today.year - int(today.month < 3))
    parser.add_argument("--csv", type=Path, help="Read a downloaded weekly stats CSV.")
    parser.add_argument("--rosters-csv", type=Path, help="Read a downloaded weekly roster CSV.")
    parser.add_argument("--snaps-csv", type=Path)
    parser.add_argument("--schedule-csv", type=Path)
    parser.add_argument("--current-context", action="store_true")
    parser.add_argument("--if-stale", action="store_true", help="Skip if already refreshed today.")
    args = parser.parse_args()
    snapshot = DATA / "imported.json"
    if args.if_stale and snapshot.exists():
        cached = json.loads(snapshot.read_text())
        if cached.get("modelVersion") == 3 and cached.get("season") == args.season and cached.get("updatedAt"):
            refreshed = datetime.fromisoformat(cached["updatedAt"]).astimezone(ZoneInfo("America/New_York"))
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
    with source(args.snaps_csv, f"snap_counts/snap_counts_{args.season}.csv") as stream:
        import_workload(catalog, csv.DictReader(stream))
    if args.current_context:
        add_current_context(catalog, args.season)
    with (args.schedule_csv.open() if args.schedule_csv else io.TextIOWrapper(
            download("https://raw.githubusercontent.com/nflverse/nfldata/master/data/games.csv"))) as stream:
        set_matchups(catalog, csv.DictReader(stream), today)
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
