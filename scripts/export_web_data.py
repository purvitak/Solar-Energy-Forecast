"""Export the final model's saved forecasts for the static dashboard in web/.

Run from the project root after the final model has been evaluated:

    .venv/bin/python scripts/export_web_data.py

Writes web/data/forecasts.json: for each test day, the 144 ten-minute GHI
forecasts (W/m², two decimals), the forecast cloud regime and the daylight
evaluation window. Only model outputs are exported: no observed
(Solcast-derived) irradiance values.
"""
from __future__ import annotations

import json
from pathlib import Path
import sys

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from dashboard.backend.repository import MODEL_DIR, MODEL_LABEL, ForecastRepository  # noqa: E402

OUT = ROOT / "web/data"
REGIMES = ["clear", "partly_cloudy", "overcast"]


def main():
    # The repository verifies checksums, the adopted run and the date alignment.
    archive = ForecastRepository(ROOT)._data()
    predictions = np.load(ROOT / MODEL_DIR / "predictions.npz", allow_pickle=False)
    regimes = {str(d): REGIMES[int(r)] for d, r in zip(predictions["dates"], predictions["regimes"])}

    days = []
    for day in sorted(archive):
        ghi, mask = archive[day]
        lit = np.flatnonzero(mask)
        if len(lit) and not np.array_equal(lit, np.arange(lit[0], lit[-1] + 1)):
            raise SystemExit(f"{day}: daylight window is not contiguous")
        days.append({"date": day, "regime": regimes[day],
                     "ghi": [round(float(v), 2) for v in ghi],
                     "daylight": [int(lit[0]), int(lit[-1])] if len(lit) else None})

    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / "forecasts.json").write_text(json.dumps(
        {"location": "Mumbai, Maharashtra, India", "timezone": "Asia/Kolkata", "resolution_minutes": 10,
         "model": MODEL_LABEL, "days": days}, separators=(",", ":"), ensure_ascii=False))
    print(f"Wrote {len(days)} forecast days to {(OUT / 'forecasts.json').relative_to(ROOT)}")


if __name__ == "__main__":
    main()
