"""Export the final model's saved forecasts and headline metrics for the static website.

Run from the project root after the final model has been evaluated:

    .venv/bin/python scripts/export_web_data.py

Writes web/data/forecasts.json and web/data/results.json. Only model outputs and
aggregate scores are exported: no observed (Solcast-derived) irradiance values.
"""
from __future__ import annotations

import csv
import json
from pathlib import Path
import sys

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from dashboard.backend.repository import MODEL_DIR, ForecastRepository  # noqa: E402

OUT = ROOT / "web/data"
REGIMES = ["clear", "partly_cloudy", "overcast"]


def daylight_metrics(path, methods):
    rows = {}
    with open(path, newline="") as handle:
        for row in csv.DictReader(handle):
            if row["scope"] == "daylight" and row["method"] in methods:
                rows[row["method"]] = {"rmse": float(row["rmse"]), "mae": float(row["mae"]),
                                       "nrmse": float(row["nrmse"]), "n": int(row["n"])}
    missing = set(methods) - set(rows)
    if missing:
        raise SystemExit(f"Missing daylight metrics for: {sorted(missing)}")
    return rows


def scope_rmse(path, method, scope):
    with open(path, newline="") as handle:
        for row in csv.DictReader(handle):
            if row["method"] == method and row["scope"] == scope:
                return round(float(row["rmse"]), 2)
    raise SystemExit(f"Missing {scope} metric for {method}")


def main():
    # The repository verifies checksums, the adopted run and the date alignment.
    archive = ForecastRepository(ROOT)._data()
    predictions = np.load(ROOT / MODEL_DIR / "predictions.npz", allow_pickle=False)
    regimes = {str(d): REGIMES[int(r)] for d, r in zip(predictions["dates"], predictions["regimes"])}

    days = []
    for day in sorted(archive):
        ghi, mask = archive[day]
        lit = np.flatnonzero(mask)
        days.append({"date": day, "regime": regimes[day],
                     "ghi": [int(round(float(v))) for v in ghi],
                     "daylight": [int(lit[0]), int(lit[-1])] if len(lit) else None})

    hybrid = ROOT / MODEL_DIR / "metrics.csv"
    paper = ROOT / "results/paper_reproduction/metrics.csv"
    ours = daylight_metrics(hybrid, ["hybrid_regime_blend", "nwp_dwt_bilstm_expert",
                                     "default_xgboost_blend", "persistence_d1"])
    published = daylight_metrics(paper, ["paper_model2_persistence"])
    report = json.loads((ROOT / MODEL_DIR / "report.json").read_text())

    def show(metrics):
        return {key: round(metrics[key], 2) for key in ("rmse", "mae", "nrmse")}

    comparison = [
        {"key": "final", "label": "Final model (cloud-regime blend)", "final": True, **show(ours["hybrid_regime_blend"])},
        {"key": "bilstm", "label": "NWP-guided DWT-BiLSTM alone", **show(ours["nwp_dwt_bilstm_expert"])},
        {"key": "xgboost", "label": "XGBoost–NWP blend alone", **show(ours["default_xgboost_blend"])},
        {"key": "paper", "label": "Published model (Bektaş & Altaş, Model 2)", **show(published["paper_model2_persistence"])},
        {"key": "persistence", "label": "Persistence (yesterday repeated)", **show(ours["persistence_d1"])},
    ]
    final = ours["hybrid_regime_blend"]["rmse"]
    results = {
        "test_period": report["test_period"],
        "test_days": report["test_days"],
        "daylight_hours": ours["hybrid_regime_blend"]["n"],
        "comparison": comparison,
        "improvement_pct": {
            "persistence": round(100 * (1 - final / ours["persistence_d1"]["rmse"]), 1),
            "paper": round(100 * (1 - final / published["paper_model2_persistence"]["rmse"]), 1),
        },
        "seasonal_rmse": {"monsoon": scope_rmse(hybrid, "hybrid_regime_blend", "daylight_monsoon"),
                          "rest_of_year": scope_rmse(hybrid, "hybrid_regime_blend", "daylight_non_monsoon")},
        "ten_minute_rmse": round(report["ten_minute"]["hybrid_regime_blend"]["rmse"], 2),
        "regime_days": dict(zip(REGIMES, report["test_regime_days"])),
    }

    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / "forecasts.json").write_text(json.dumps({"timezone": "Asia/Kolkata", "resolution_minutes": 10,
                                                    "days": days}, separators=(",", ":")))
    (OUT / "results.json").write_text(json.dumps(results, indent=2, ensure_ascii=False))
    print(f"Wrote {len(days)} forecast days and headline results to {OUT.relative_to(ROOT)}/")


if __name__ == "__main__":
    main()
