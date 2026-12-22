"""Train a Random Forest classifier from exported AURA-TRACE CSV frame captures.

Usage:
    python -m aura_backend.train_rf path/to/frames.csv

CSV columns expected:
    em_pp_mv, em_delta_mv, em_z, rf_hits, rf_z, temp_c, thermal_slope_c_s, label
(You can export frames directly from AURA-TRACE -> Analysis -> Export CSV.)
"""

from __future__ import annotations

import csv
import sys
from pathlib import Path
from typing import List

import joblib
import numpy as np
from sklearn.ensemble import RandomForestClassifier
from sklearn.model_selection import StratifiedKFold, cross_val_score

from .config import RF_MODEL_PATH

FEATURE_COLS = [
    "em_pp_mv",
    "em_delta_mv",
    "em_z",
    "rf_hits",
    "rf_z",
    "temp_c",
    "thermal_slope_c_s",
]


def train_from_csv(csv_path: Path, out_path: Path = RF_MODEL_PATH) -> None:
    X_rows: List[List[float]] = []
    y_rows: List[str] = []

    with csv_path.open("r", encoding="utf-8", newline="") as fh:
        reader = csv.DictReader(fh)
        for row in reader:
            label = (row.get("ground_truth") or row.get("label") or row.get("active_state") or "").strip()
            if not label:
                continue
            vals: List[float] = []
            for col in FEATURE_COLS:
                raw = (row.get(col) or "0").strip()
                vals.append(float(raw) if raw != "" else 0.0)
            X_rows.append(vals)
            y_rows.append(label)

    if len(X_rows) < 20:
        raise SystemExit(f"Need at least 20 labeled rows to train; got {len(X_rows)}.")

    X = np.asarray(X_rows, dtype=np.float64)
    y = np.asarray(y_rows)

    clf = RandomForestClassifier(
        n_estimators=160,
        max_depth=10,
        random_state=42,
        class_weight="balanced",
    )
    n_splits = min(5, max(2, len(set(y_rows))))
    scores = cross_val_score(clf, X, y, cv=StratifiedKFold(n_splits=n_splits, shuffle=True, random_state=42))
    clf.fit(X, y)

    out_path.parent.mkdir(parents=True, exist_ok=True)
    joblib.dump({"model": clf, "classes": list(clf.classes_), "features": FEATURE_COLS}, out_path)
    print(f"Saved Random Forest model to {out_path}")
    print(f"Samples: {len(y_rows)} | Classes: {list(clf.classes_)} | CV accuracy: {scores.mean():.3f} +/- {scores.std():.3f}")
    for name, imp in zip(FEATURE_COLS, clf.feature_importances_):
        print(f"  {name:>18}: {imp:.3f}")


if __name__ == "__main__":
    if len(sys.argv) < 2:
        raise SystemExit("Usage: python -m aura_backend.train_rf <frames.csv>")
    train_from_csv(Path(sys.argv[1]))
