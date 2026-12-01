import unittest
from collections import defaultdict
from import_stats import sleeper_lookup, unavailable_status
from projections import allocate, applicable, estimate, factor, narrative_score, populate


def back(pid, share, snap, out=False, represented=1):
    return dict(player=dict(id=pid,position="RB",availability=0 if out else 1,team="T"),
                logs=[], shares={"carries":share}, snap=snap, represented=represented, factors={})


class ProjectionTests(unittest.TestCase):
    def test_missing_gsis_availability(self):
        record = dict(player_id="10", full_name="Test Player", team="LAR", position="QB",
                      espn_id=42, injury_status=None, status="Injured Reserve")
        lookup = sleeper_lookup({"10":record})
        player = dict(id="00-01", name="Test Player", team="LA", position="QB")
        for identity in ({}, {"sleeper_id":"10"}, {"espn_id":"42"}):
            self.assertEqual(unavailable_status(lookup(dict(player, **identity))), "Injured Reserve")
        for designation in ("Out","IR","PUP","Sus","Questionable","Doubtful","Probable"):
            self.assertEqual(unavailable_status(dict(injury_status=designation, status="Active")), designation)
        self.assertIsNone(unavailable_status(dict(injury_status="NA", status="Active")))
        self.assertEqual(unavailable_status(dict(status="Suspended")), "Suspended")
        self.assertFalse(sleeper_lookup({"10":record,"11":dict(record)})(player))

    def test_recent_weight_and_disjoint_windows(self):
        rows=[{"n":v,"d":1} for v in (10,1,2,3,4)]
        self.assertAlmostEqual(estimate(rows,"n","d"),.65*3+.35*10)

    def test_matchup_ratio_shrink_and_upper_lower_bounds(self):
        self.assertEqual(factor({},"A","WR","ypr"),1)
        strong={("A","WR","ypr"):[600,100,900,100,6]}
        self.assertAlmostEqual(factor(strong,"A","WR","ypr"), 1-.5/3)
        self.assertEqual(factor({("A","WR","ypr"):[100,100,900,100,12]},"A","WR","ypr"),.8)

    def test_absence_transfers_twelve_carries_once(self):
        cards=[back("starter",.6,.8,True),back("backup",.3,.5),back("third",.1,.25)]
        cards[1]["logs"]=[dict(team="T",week=1,carries=8)]
        cards[2]["logs"]=[dict(team="T",week=1,carries=4)]
        self.assertEqual(allocate(cards,"carries",20,3,defaultdict(list)),[0,14,6])
        report=dict(playerId="backup",teammateId="starter",week=5,type="teammate_out",
                    metric="carries",direction=1,strength=1,confidence=.9,published="2026-11-10")
        single=applicable([report],5)
        repeated=applicable([report,dict(report,url="syndicated")],5)
        self.assertEqual(allocate(cards,"carries",20,3,single),allocate(cards,"carries",20,3,repeated))
        self.assertEqual(allocate(cards,"carries",20,2,repeated),[12,6,2])
        cards[0]["represented"]=0
        self.assertEqual(allocate(cards,"carries",20,3,repeated),[0,6,2])

    def test_conflicting_and_capped_role_reports(self):
        base=dict(playerId="A",week=4,type="committee",metric="carries",direction=1,
                  strength=1,confidence=.9,published="2026-11-04")
        newer=dict(base,direction=-1,published="2026-11-05")
        reports=applicable([newer,base],4)["A"]
        self.assertAlmostEqual(narrative_score(reports),-.9)
        self.assertEqual(narrative_score([base,base]),1)

    def test_rookie_no_news_and_team_conservation(self):
        def player(pid,pos,stats,**opps):
            return dict(id=pid,name=pid,team="T",position=pos,availability=1,opponent="D",
                        games=[dict(week=1,team="T",opponent="X",position=pos,snapShare=.9,stats=stats,**opps)])
        players=[player("q","QB",dict(passing_yards=200,passing_tds=2),attempts=30,completions=19,sacks_suffered=3),
                 player("w","WR",dict(receiving_yards=18,receptions=1),targets=1),
                 player("r","RB",dict(rushing_yards=90),carries=20)]
        c=dict(players=players,schedule=[],projectionWeek=2)
        f=populate(c)
        self.assertGreater(f["w"]["rates"]["catch"],.64)
        self.assertLess(f["w"]["rates"]["catch"],1)
        self.assertEqual(f["w"]["stages"][1],f["w"]["stages"][2])
        self.assertEqual(f["w"]["events"],[])
        team=f["w"]["team"]
        lines=[v["stages"][-1] for v in f.values()]+[team["other"]]
        for k in ("targets","attempts","carries"):
            self.assertAlmostEqual(sum(s[k] for s in lines),team[k])
        for a,b in (("passing_tds","receiving_tds"),("passing_yards","receiving_yards"),("completions","receptions")):
            self.assertAlmostEqual(sum(s[a] for s in lines),sum(s[b] for s in lines))
        self.assertAlmostEqual(team["plays"],team["attempts"]+team["carries"]+team["otherPlays"])
        self.assertLessEqual(team["targets"],team["attempts"])

    def test_opponent_adjusts_receiver_line_using_only_previous_weeks(self):
        games = []
        for week,yards in enumerate((120,50,50,50,1000),1):
            games.append(dict(week=week, team="A", opponent="X" if week==1 else "D", position="WR",
                              snapShare=.9, targets=10, stats={"receptions":8,"receiving_yards":yards}))
        wr=dict(id="receiver",position="WR",team="A",availability=1,opponent="D",games=games)
        qb=dict(id="passer",position="QB",team="A",availability=1,opponent="D",
                games=[dict(week=g["week"],team="A",opponent=g["opponent"],attempts=20,
                            completions=8,stats={"passing_yards":g["stats"]["receiving_yards"]}) for g in games])
        catalog=dict(players=[wr,qb],schedule=[],projectionWeek=5)
        rated=populate(catalog)["receiver"]
        self.assertLess(rated["stages"][1]["receiving_yards"],rated["stages"][0]["receiving_yards"])
        wr["games"][-1]["stats"]["receiving_yards"] = 9000
        self.assertEqual(populate(catalog)["receiver"]["stages"],rated["stages"])
        wr["opponent"]=qb["opponent"]="unknown"
        neutral=populate(catalog)["receiver"]
        self.assertEqual(neutral["stages"][0],neutral["stages"][1])

    def test_archived_absence_requires_pregame_capture(self):
        row=dict(week=1,team="A",opponent="B",position="RB",carries=10,stats={"rushing_yards":50})
        rb=dict(id="r",team="A",position="RB",availability=0,games=[row])
        archive=dict(capturedAt="2026-09-12T12:00:00+00:00",
                     roster={"r":dict(position="RB",availability=0,depth=1)},events=[])
        catalog=dict(players=[rb],schedule=[dict(week=2,home="A",away="B",kickoff="2026-09-13T17:00:00+00:00")],
                     pregameArchive={"2/A":archive})
        self.assertEqual(populate(catalog,2,historical=True)["r"]["stages"][3]["carries"],0)
        archive["capturedAt"]="2026-09-13T18:00:00+00:00"
        self.assertGreater(populate(catalog,2,historical=True)["r"]["stages"][3]["carries"],0)

    def test_confirmed_qb_promotion_transfers_attempts(self):
        cards=[back("old",.95,.95),back("new",.05,.05)]
        for card in cards:
            card["player"]["position"]="QB"
            card["shares"]["attempts"]=card["shares"]["carries"]
        event=dict(playerId="new",metric="attempts",week=5,type="starter_named",strength=1,
                   confidence=1,direction=1,published="2026-11-02")
        self.assertEqual(allocate(cards,"attempts",40,2,applicable([event],5)),[4,36])

    def test_former_team_and_recent_qb_addition(self):
        from projections import team_context
        wr=dict(player=dict(id="w",name="WR",team="A",position="WR",opponent="B",priorTeams=["B"]),
                logs=[],shares={"targets":.2})
        qb=dict(player=dict(id="q",name="QB",team="A",position="QB",opponent="B",
                            rosterHistory=[dict(week=4,team="A")]),
                logs=[dict(team="C",week=3,attempts=40,passing_yards=360)],shares={"attempts":.9})
        team=[dict(week=w,attempts=30,passing_yards=180) for w in range(1,4)]
        team_context([wr,qb],team,4)
        self.assertAlmostEqual(wr["yardFactors"]["ypc"],1.01)
        self.assertGreater(wr["yardFactors"]["ypr"],1.01)
        self.assertEqual(len(wr["context"]),2)
        team_context([wr,qb],team+[dict(week=w) for w in range(4,8)],8)
        self.assertEqual(wr["yardFactors"]["ypr"],1.01)
