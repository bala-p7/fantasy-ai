"""Emit held-out regular-season player-games for the JS league scorer."""
import json
import sys
from pathlib import Path
from projections import histories, populate

catalog = json.loads(Path(sys.argv[1]).read_text())
prepared = histories(catalog)
cutoff = catalog.get("projectionWeek") or 99
results = []
for week in sorted({g["week"] for g in catalog["schedule"] if 1 < g["week"] < cutoff}):
    forecasts = populate(catalog, week, prepared, historical=True)
    for pid, f in forecasts.items():
        actual = next((g for g in prepared[2][pid] if g["week"] == week), None)
        if actual:
            results.append([week,actual["position"],actual,*f["stages"][:2],f["stages"][3]])
print(json.dumps(results,allow_nan=False))
