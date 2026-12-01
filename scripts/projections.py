"""Weekly, scoring-independent team forecasts. No network access during inference."""
from collections import defaultdict

# Catch rate, yards/catch, yards/carry. Priors are deliberately modest and tunable.
PRIORS = {"QB": (.60, 8, 4.8), "RB": (.78, 7.5, 4.2),
          "WR": (.64, 12.5, 5), "TE": (.69, 10.4, 3.5)}
STRENGTH = {"catches": 10, "yards": 12, "rush": 15, "pass": 25, "td": 40, "opportunity": 8}
VOLUME = ("attempts", "targets", "carries", "goalCarries", "redTargets")
BOX = ("passing_yards", "passing_tds", "passing_interceptions", "rushing_yards", "rushing_tds",
       "receiving_yards", "receiving_tds", "receptions", "fumbles_lost")
METRICS = {"ypc": ("rushing_yards", "carries"), "ypr": ("receiving_yards", "receptions"),
           "target": ("targets", "teamAttempts"), "rushTD": ("rushing_tds", "carries"),
           "recTD": ("receiving_tds", "targets"), "ypa": ("passing_yards", "attempts"),
           "passTD": ("passing_tds", "attempts")}


def clamp(x, low=0, high=1):
    return min(high, max(low, x))


def estimate(rows, num, den=None, recent=.65, prior=0, strength=0):
    """Blend disjoint rate estimates. Normalize recency weights to sample-game units."""
    estimates = []
    for window, fraction, weighted in [(rows[-4:], recent, True), (rows[:-4], 1-recent, False)]:
        n = d = 0
        for i, row in enumerate(window):
            if num not in row or (den and den not in row):
                continue
            w = 2*(i+1)/(len(window)+1) if weighted else 1
            n += w*row[num]
            d += w*(row[den] if den else 1)
        if d > 0:
            estimates.append((fraction, (n + prior*strength)/(d+strength)))
    total = sum(w for w, _ in estimates)
    return sum(w*x for w,x in estimates)/total if total else prior


def histories(catalog):
    teams = defaultdict(lambda: defaultdict(lambda: defaultdict(float)))
    groups = defaultdict(lambda: defaultdict(lambda: defaultdict(float)))
    players = defaultdict(list)
    for p in catalog["players"]:
        for g in p["games"]:
            team, week = g["team"], g["week"]
            row = {**g["stats"], **{k: g.get(k, 0) for k in ("attempts", "completions", "carries", "targets", "sacks_suffered")}}
            for k in BOX:
                row.setdefault(k, 0)
            for k in ("snapShare", "routeShare", "goalCarries", "redTargets", "goalCarriesTD", "redTargetsTD"):
                if k in g:
                    row[k] = g[k]
            t = teams[team][week]
            t["week"], t["opponent"] = week, g.get("opponent") or t.get("opponent")
            if g.get("teamPlays"):
                t["plays"] = g["teamPlays"]
            pos = g.get("position") or p["position"]
            for k,v in row.items():
                if k in ("snapShare", "routeShare"):
                    continue
                t[k] += v
                groups[(team,week)][pos][k] += v
            # Recorded offensive participation includes a zero-touch game.
            if pos in PRIORS and (g.get("snapShare", 0) > 0 or any(row[k] for k in ("attempts","targets","carries","sacks_suffered"))):
                players[p["id"]].append({**row, "position":pos, "team":team, "week":week})
    for weeks in teams.values():
        for t in weeks.values():
            t["plays"] = max(t.get("plays",0), t["attempts"]+t["carries"]+t["sacks_suffered"])
    for logs in players.values():
        logs.sort(key=lambda r:r["week"])
        for r in logs:
            t = teams[r["team"]][r["week"]]
            for key in VOLUME:
                if key in t:
                    r["team_"+key] = t[key]
            r["touches"] = r["attempts"]+r["carries"]+r["receptions"]
            for opp,td,box,total in (("goalCarries","goalCarriesTD","rushing_tds","carries"),
                                     ("redTargets","redTargetsTD","receiving_tds","targets")):
                if opp in r:
                    r["outside_"+opp] = max(0,r[total]-r[opp])
                    r["outside_"+td] = max(0,r[box]-r.get(td,0))
    return teams, groups, players


def defense_evidence(teams, groups, week):
    # For each offense and position, forecast its next group stat line BEFORE adding that game.
    evidence = defaultdict(lambda: [0.,0.,0.,0.,0])
    for team, weeks in teams.items():
        history = defaultdict(list)
        for w,t in sorted(weeks.items()):
            if w >= week:
                break
            positions = groups[team,w]
            for pos in (*PRIORS, "ALL"):
                actual = t if pos == "ALL" else positions.get(pos,{})
                row = {k: actual.get(k,0) for pair in METRICS.values() for k in pair}
                row["teamAttempts"] = t["attempts"]
                prev = history[pos]
                if prev and t["opponent"]:
                    for metric,(num,den) in METRICS.items():
                        expected_n, expected_d = estimate(prev,num), estimate(prev,den)
                        if expected_n > 0 and expected_d > 0 and row[den] > 0:
                            cell = evidence[t["opponent"],pos,metric]
                            for i,value in enumerate((row[num],row[den],expected_n,expected_d,1)):
                                cell[i] += value
                prev.append(row)
    return evidence


def factor(evidence, opponent, position, metric):
    cell = evidence.get((opponent,position,metric))
    if not cell or cell[4] < 3:
        # Overall target share mostly measures throwaways, so it is a poor fallback.
        cell = None if metric == "target" else evidence.get((opponent,"ALL",metric))
    if not cell:
        return 1.
    n,d,en,ed,count = cell
    noise = 18 if metric.endswith("TD") else 6
    return clamp(1 + count/(count+noise)*(n/d/(en/ed)-1), .8, 1.2)


def rate_card(p, logs, team_logs, week, evidence):
    pos = p["position"]
    catch,ypr,ypc = PRIORS[pos]
    def eff(n,d,prior,strength):
        return estimate(logs,n,d,.35,prior,strength)
    snap = estimate(logs,"snapShare")
    has_routes = any("routeShare" in g for g in logs[-4:])
    participation = estimate(logs,"routeShare") if has_routes else snap
    # These weak role priors only supply pseudo-opportunities for noisy samples.
    opportunity_prior = {"targets": {"QB":0,"WR":.21,"TE":.16,"RB":.12}[pos]*participation,
                         "carries": {"QB":.13,"RB":.75,"WR":.01,"TE":0}[pos]*snap,
                         "attempts": snap if pos=="QB" else 0}
    shares = {}
    for metric in VOLUME:
        denominator = "team_attempts" if metric == "targets" else "team_"+metric
        shares[metric] = clamp(estimate(logs,metric,denominator,prior=opportunity_prior.get(metric,0),
                                        strength=STRENGTH["opportunity"] if metric in opportunity_prior else 0))
    # Sparse touch counts: infer a role change from a difference in participation,
    # never multiply an already team-denominated target share by snap share.
    if len(logs)>4 and sum(r["targets"]+r["carries"] for r in logs[-4:]) < 10:
        signal = "routeShare" if has_routes and pos in ("WR","TE") else "snapShare"
        delta = estimate(logs[-4:],signal) - estimate(logs[:-4],signal)
        if all(any(signal in r for r in window) for window in (logs[-4:],logs[:-4])):
            shares["targets"] = clamp(shares["targets"] + .08*delta)
            if pos == "RB":
                shares["carries"] = clamp(shares["carries"] + .18*delta)
    if not logs and p.get("depth") == 1:
        shares.update(attempts=.90 if pos=="QB" else 0, carries=.45 if pos=="RB" else 0,
                      targets={"QB":0,"RB":.08,"WR":.15,"TE":.10}[pos])
    recent_weeks = {t["week"] for t in team_logs[-4:]}
    played = {r["week"] for r in logs if r["team"]==p["team"]}
    represented = len(played & recent_weeks)/max(1,len(recent_weeks))
    rates = dict(catch=clamp(eff("receptions","targets",catch,STRENGTH["catches"])),
                 ypr=max(0,eff("receiving_yards","receptions",ypr,STRENGTH["yards"])),
                 ypc=eff("rushing_yards","carries",ypc,STRENGTH["rush"]),
                 comp=clamp(eff("completions","attempts",.64,STRENGTH["pass"])),
                 ypa=max(0,eff("passing_yards","attempts",7,STRENGTH["pass"])),
                 passTD=clamp(eff("passing_tds","attempts",.044,STRENGTH["td"])),
                 interception=clamp(eff("passing_interceptions","attempts",.022,STRENGTH["pass"])),
                 rushTD=clamp(eff("rushing_tds","carries",.03,STRENGTH["td"])),
                 recTD=clamp(eff("receiving_tds","targets",.042,STRENGTH["td"])),
                 fumble=clamp(eff("fumbles_lost","touches",.004,STRENGTH["td"])))
    for opp,td,inside,outside in (("goalCarries","goalCarriesTD",.35,.014),("redTargets","redTargetsTD",.22,.018)):
        rates[td] = clamp(eff(td,opp,inside,6))
        rates["outside_"+td] = clamp(eff("outside_"+td,"outside_"+opp,outside,30))
    factors = {m: factor(evidence,p.get("opponent"),pos,m) for m in METRICS}
    primary = {"QB":("attempts",),"RB":("carries","targets"),"WR":("targets",),"TE":("targets",)}[pos]
    prior_share = 0
    for k in primary:
        den = "team_attempts" if k=="targets" else "team_"+k
        past = logs[:-4]
        opportunities = sum(r.get(den,0) for r in past)
        prior_share += sum(r.get(k,0) for r in past)/opportunities if opportunities else shares[k]
    usage = sum(shares[k] for k in primary)/prior_share if prior_share else 1.
    return dict(player=p,logs=logs,shares=shares,snap=snap,usage=usage,represented=represented,rates=rates,factors=factors)


def applicable(events, week):
    # Same role/metric or same absence from multiple outlets counts once.
    best = {}
    for e in events:
        if e["week"] != week:
            continue
        key = (e["playerId"],e["metric"],e.get("teammateId"),e["type"])
        quality = (e["strength"],e["published"],e["confidence"])
        if key not in best or quality > best[key][0]:
            best[key] = quality,e
    # Conflicting ordinary reports for one metric: retain the strongest/latest direction.
    grouped = defaultdict(list)
    for _,e in best.values():
        grouped[e["playerId"],e["metric"]].append(e)
    output = defaultdict(list)
    for (pid,_),rows in grouped.items():
        ordinary = [e for e in rows if e["type"]!="teammate_out"]
        if ordinary:
            direction = max(ordinary,key=lambda e:(e["strength"],e["published"],e["confidence"]))["direction"]
            output[pid].extend(e for e in ordinary if e["direction"]==direction)
        output[pid].extend(e for e in rows if e["type"]=="teammate_out")
    return output


def narrative_score(reports):
    return clamp(sum(e["direction"]*e["strength"]*e["confidence"] for e in reports),-1,1)


def team_context(cards, team_logs, week, historical=False):
    """Yardage adjustments for a former club and recent passing-game additions."""
    for c in cards:
        c["context"] = []
        c["yardFactors"] = dict(ypa=1., ypr=1., ypc=1.)
        p = c["player"]
        old_teams = set(p.get("priorTeams", [])) | {r["team"] for r in c["logs"]}
        opponent = p.get("opponent")
        if opponent and opponent != p["team"] and opponent in old_teams and not p.get("bye") and p.get("availability",1):
            c["yardFactors"] = dict.fromkeys(c["yardFactors"], 1.01)
            c["context"].append(f"Former team · {opponent}. A 1% yardage adjustment models this matchup.")

    for arrival in cards:
        p = arrival["player"]
        if not p.get("availability",1) or p.get("bye"):
            continue
        past = [r for r in arrival["logs"] if r["team"] != p["team"]]
        if not past:
            continue
        last_old_week = past[-1]["week"]
        current = [r for r in p.get("rosterHistory", []) + arrival["logs"]
                   if last_old_week < r["week"] <= week - int(historical) and r["team"] == p["team"]]
        if not current:
            continue
        joined = min(r["week"] for r in current)
        elapsed = sum(t["week"] >= joined for t in team_logs)
        if elapsed >= 4:
            continue
        is_qb = p["position"] == "QB"
        stat,volume = ("passing_yards","attempts") if is_qb else ("receiving_yards","targets")
        previous_team = [t for t in team_logs if t["week"] < joined]
        sample = sum(r.get(volume,0) for r in past)
        reference = sum(t.get(volume,0) for t in previous_team)
        if sample < (25 if is_qb else 8) or not reference:
            continue
        baseline = sum(t.get(stat,0) for t in previous_team)/reference
        if baseline <= 0:
            continue
        rate = sum(r.get(stat,0) for r in past)/sample
        role = arrival["shares"][volume]
        difference = clamp(rate/baseline-1,-.25,.25)
        change = .20*difference*role*(1-elapsed/4)
        if abs(change) < .001:
            continue
        for teammate in cards:
            peer = teammate["player"]
            if peer["id"] == p["id"] or not peer.get("availability",1):
                continue
            if is_qb and peer["position"] in ("RB","WR","TE"):
                metric = "ypr"
            elif not is_qb and peer["position"] == "QB":
                metric = "ypa"
            else:
                continue
            teammate["yardFactors"][metric] += change
            teammate["context"].append(f"New teammate · {p['name']}. Prior production per {volume[:-1]} "
                                       f"changes projected {'yards per catch' if is_qb else 'yards per pass attempt'} by {change:+.1%}.")


def allocate(cards, key, budget, stage, events, targetable=1., transfers=None):
    promotion = None
    if stage >= 2 and key == "attempts":
        named = [(e["published"], i, e) for i,c in enumerate(cards)
                 if c["player"]["position"] == "QB" and c["player"].get("availability",1) > 0
                 for e in events[c["player"]["id"]]
                 if e["metric"] == key and e["type"] == "starter_named" and e["strength"] == 1
                 and e["direction"] == 1 and e["confidence"] >= .8]
        if named:
            promotion = max(named,key=lambda item:item[0])
    weights = []
    for i,c in enumerate(cards):
        p = c["player"]
        share = c["shares"][key]
        if p.get("availability",1)==0:
            share *= c["represented"]  # Ignore work already absorbed during missed games.
        if stage>=1 and key=="targets":
            share *= c["factors"]["target"]
        if stage>=2:
            reports = [e for e in events[p["id"]] if e["metric"]==key and e["type"]!="teammate_out"
                       and not (promotion and i==promotion[1] and e["type"]=="starter_named")]
            # Once a new role is observed after publication, taper the incremental adjustment.
            impact = narrative_score(reports)
            if reports:
                share *= 1+.10*impact*max(e.get("unreflected",1) for e in reports)
        weights.append(clamp(share)/max(.01,targetable))
    scale = budget/max(1,sum(weights))
    amounts = [w*scale for w in weights]
    if promotion:
        _,starter,report = promotion
        # A named starting QB can inherit an available, benched QB's attempts.
        # An unavailable donor is handled only by the absence allocator below.
        donors = [i for i,c in enumerate(cards) if i != starter and c["player"]["position"]=="QB"
                  and c["player"].get("availability",1)>0]
        pool = sum(amounts[i] for i in donors)
        needed = max(0,.90*budget-amounts[starter])*report.get("unreflected",1)
        transfer = min(needed,pool)
        if transfer:
            for i in donors:
                amounts[i] -= transfer*amounts[i]/pool
            amounts[starter] += transfer
    if stage < 3:
        return amounts
    for i,c in enumerate(cards):
        p = c["player"]
        if p.get("availability",1)!=0 or not amounts[i]:
            continue
        vacated, amounts[i] = amounts[i], 0
        eligible = [j for j,b in enumerate(cards) if b["player"]["position"]==p["position"] and b["player"].get("availability",1)>0]
        active = {r["week"] for r in c["logs"] if r["team"]==p["team"]}
        splits = [sum(r.get(key,0) for r in cards[j]["logs"] if r["team"]==p["team"] and r["week"] not in active) for j in eligible]
        if not sum(splits):
            splits = [cards[j]["snap"] for j in eligible]
        if not sum(splits):
            splits = [1/max(1,cards[j]["player"].get("depth") or 8) for j in eligible]
        report_weight = max(1,sum(splits)/max(1,len(splits)))
        for k,j in enumerate(eligible):
            for e in events[cards[j]["player"]["id"]]:
                if e["metric"]==key and e.get("teammateId")==p["id"] and e["type"]=="teammate_out":
                    splits[k] += report_weight*e["strength"]*e["confidence"]
        total = sum(splits)
        for j,w in zip(eligible,splits):
            inherited = vacated*w/total
            amounts[j] += inherited
            if transfers is not None and inherited >= .005 and key in ("carries","attempts","targets"):
                transfers[cards[j]["player"]["id"]].append(
                    f"Depth chart · {p.get('name',p['id'])} unavailable. Inherits {inherited:.2f} {key}.")
    return amounts


def project_team(cards, history, stage, events, transfers=None):
    plays = estimate(history,"plays",prior=63)
    if stage == 3 and all(c["player"].get("bye") for c in cards):
        plays = 0.
    attempts = plays*estimate(history,"attempts","plays",prior=.53)
    carries = min(plays-attempts,plays*estimate(history,"carries","plays",prior=.41))
    targetable = clamp(estimate(history,"targets","attempts",prior=.94))
    budgets = dict(attempts=attempts,carries=carries,targets=attempts*targetable,
                   redTargets=estimate(history,"redTargets"),goalCarries=estimate(history,"goalCarries"))
    allocated = {k: allocate(cards,k,b,stage,events,targetable if k=="targets" else 1.,transfers) for k,b in budgets.items()}
    residual = {k:max(0,b-sum(allocated[k])) for k,b in budgets.items()}
    # A red-zone target must also be a target. Redistribute truncated subshares
    # across the remaining capacity, including unlisted players.
    for sub,outer in (("redTargets","targets"),("goalCarries","carries")):
        budgets[sub] = min(budgets[sub],budgets[outer])
        available = allocated[outer] + [residual[outer]]
        desired = allocated[sub] + [residual[sub]]
        assigned = [min(count,cap) for count,cap in zip(desired,available)]
        remaining = budgets[sub]-sum(assigned)
        spare = [cap-used for cap,used in zip(available,assigned)]
        capacity = sum(spare)
        if remaining > 0 and capacity > 0:
            assigned = [v+remaining*c/capacity for v,c in zip(assigned,spare)]
        elif remaining < 0 and sum(assigned):
            assigned = [v*budgets[sub]/sum(assigned) for v in assigned]
        allocated[sub],residual[sub] = assigned[:-1],assigned[-1]
    lines = []
    for i,c in enumerate(cards):
        r = c["rates"]
        f = c["factors"] if stage>=1 else dict.fromkeys(METRICS,1.)
        if stage >= 2:
            f = dict(f)
            for key, modifier in c.get("yardFactors",{}).items():
                f[key] *= clamp(modifier,.94,1.06)
        v = {k:vs[i] for k,vs in allocated.items()}
        catches = v["targets"]*r["catch"]
        rush_td, rec_td = v["carries"]*r["rushTD"], v["targets"]*r["recTD"]
        if any("goalCarries" in g for g in c["logs"]):
            rush_td = v["goalCarries"]*r["goalCarriesTD"]+(v["carries"]-v["goalCarries"])*r["outside_goalCarriesTD"]
            rec_td = v["redTargets"]*r["redTargetsTD"]+(v["targets"]-v["redTargets"])*r["outside_redTargetsTD"]
        lines.append(dict(**v, completions=v["attempts"]*r["comp"], passing_yards=v["attempts"]*r["ypa"]*f["ypa"],
                          passing_tds=v["attempts"]*r["passTD"]*f["passTD"],passing_interceptions=v["attempts"]*r["interception"],
                          receptions=catches, receiving_yards=catches*r["ypr"]*f["ypr"],receiving_tds=min(catches,rec_td*f["recTD"]),
                          rushing_yards=v["carries"]*r["ypc"]*f["ypc"],rushing_tds=min(v["carries"],rush_td*f["rushTD"]),
                          fumbles_lost=(v["attempts"]+v["carries"]+catches)*r["fumble"]))
    # Represent uncovered players explicitly. Both sides of each passing event must balance.
    other = dict(**residual,completions=residual["attempts"]*.64,passing_yards=residual["attempts"]*7,
                 passing_tds=residual["attempts"]*.044,receptions=residual["targets"]*.66,
                 receiving_yards=residual["targets"]*7,receiving_tds=residual["targets"]*.042)
    for pass_key,rec_key in (("completions","receptions"),("passing_yards","receiving_yards"),("passing_tds","receiving_tds")):
        all_lines = [*lines,other]
        passed = sum(s[pass_key] for s in all_lines)
        received = sum(s[rec_key] for s in all_lines)
        common = (passed+received)/2 if passed and received else 0
        # Scale down uniformly if a probability constraint would otherwise be violated.
        for field,limit,total in [(pass_key,"attempts",passed),(rec_key,"targets",received)]:
            if field.endswith("yards"):
                continue
            if field.endswith("tds"):
                limit = "completions" if field==pass_key else "receptions"
            for s in all_lines:
                if s[field]:
                    maximum = s[limit] - (s.get("passing_interceptions",0) if field=="completions" else 0)
                    common = min(common,total*maximum/s[field])
        for s in all_lines:
            s[pass_key] *= common/passed if passed else 0
            s[rec_key] *= common/received if received else 0
    return lines,dict(plays=plays,otherPlays=plays-attempts-carries,**budgets,other=other)


def populate(catalog, week=None, prepared=None, historical=False):
    week = week or catalog.get("projectionWeek") or 99
    teams,groups,logs = prepared or histories(catalog)
    evidence = defense_evidence(teams,groups,week)
    team_cards = defaultdict(list)
    fixtures = {(team,g["week"]):g for g in catalog["schedule"] for team in (g["home"],g["away"])}
    archived_roster = {}
    reports = []
    archived_teams = set()
    if historical:
        for (team,w),fixture in fixtures.items():
            if w != week:
                continue
            archive = catalog.get("pregameArchive",{}).get(f"{w}/{team}")
            if archive and archive["capturedAt"] < fixture["kickoff"]:
                archived_teams.add(team)
                archived_roster.update({pid:(team,state) for pid,state in archive["roster"].items()})
                reports.extend(archive["events"])
    events = applicable(reports if historical else catalog.get("events",[]),week)
    for p in catalog["players"]:
        rows = [g for g in logs[p["id"]] if g["week"]<week]
        if historical:
            if not rows and p["id"] not in archived_roster:
                continue
            last = rows[-1] if rows else {}
            previous = [r for r in p.get("rosterHistory",[]) if r["week"]<week]
            team = previous[-1]["team"] if previous else last.get("team")
            position = previous[-1]["position"] if previous else last.get("position")
            state = {"position":position,"availability":1,"depth":None}
            if p["id"] in archived_roster:
                team,state = archived_roster[p["id"]]
            elif team in archived_teams:
                continue
            game = fixtures.get((team,week))
            if not game:
                continue
            p = dict(p,team=team,**state,bye=False,
                     opponent=game["away"] if game["home"]==team else game["home"])
        if p["position"] not in PRIORS or (not rows and not p.get("depth") and p.get("availability", 1)):
            continue
        team = p["team"]
        team_logs = [t for w,t in sorted(teams[team].items()) if w<week]
        for e in events[p["id"]]:
            observed = sum(1 for r in rows if (g:=fixtures.get((r["team"],r["week"]))) and g["kickoff"]>e["published"])
            e["unreflected"] = max(0,1-observed/4)
        team_cards[team].append(rate_card(p,rows,team_logs,week,evidence))
    forecasts = {}
    for team,cards in team_cards.items():
        team_logs = [t for w,t in sorted(teams[team].items()) if w<week]
        team_context(cards,team_logs,week,historical)
        transfers = defaultdict(list)
        stages = [project_team(cards,team_logs,i,events,transfers if i==3 else None) for i in range(4)]
        for i,c in enumerate(cards):
            p = c["player"]
            lines = [s[0][i] for s in stages]
            if p.get("bye"):
                lines[-1] = dict.fromkeys(lines[-1],0)
            relevant = [cell[4] for (opp,pos,metric),cell in evidence.items()
                        if opp==p.get("opponent") and pos in (p["position"],"ALL")]
            reports = events[p["id"]]
            sources = list(reports)
            if lines[1] != lines[2] or lines[2] != lines[3]:
                sources.extend(e for teammate in cards if teammate is not c
                               for e in events[teammate["player"]["id"]])
            scores = {k: narrative_score([e for e in reports if e["metric"]==k and e["type"]!="teammate_out"])
                      for k in VOLUME}
            entry = dict(context=c["context"]+transfers[p["id"]], usage=c["usage"], matchupGames=max(relevant,default=0), narrative=scores, stages=lines,shares=c["shares"],snap=c["snap"],factors=c["factors"],
                         events=sources, team=stages[-1][1], rates=c["rates"])
            forecasts[p["id"]] = entry
            if not historical:
                p["weekly"] = entry
    return forecasts
