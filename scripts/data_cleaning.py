"""Prepare Motor-2 vibration chunks and recorded motor speeds for training.

Run with the project Python: python scripts/data_cleaning.py
The output contains per-split NumPy arrays. In each split, row i of
vibration.npy, speed.npy, and labels.npy describes the same chunk as line i+1
of samples.jsonl. Apply normalization.json to new raw vibration chunks before
inference. Speed is expressed as a fraction of the rated-speed setting.
"""

import argparse
import csv
import hashlib
import json
import sys
from collections import Counter, defaultdict
from dataclasses import dataclass
from pathlib import Path
from tempfile import TemporaryDirectory

import numpy as np
import pandas as pd


PROJECT_ROOT = Path(__file__).resolve().parents[1]
DATA_ROOT = PROJECT_ROOT / "data"
SPEEDS = (50, 75, 100)
CHANNELS = (1, 2, 3, 4, 5)
SAMPLE_RATE = 20_000
POINTS = 240_000
TIME = np.arange(1, POINTS + 1, dtype=np.float64) / SAMPLE_RATE
SPLITS = ("train", "val", "test")
CONDITIONS = {
    "healthy": ("healthy 1", "healthy 2", "healthy 3", "healthy noise", "new motor"),
    "motor_bearing_bpfo": tuple(f"bearing bpfo {level}" for level in (1, 2, 3)),
    "pump_bearing_fault": tuple(f"bearing pump {level}" for level in (1, 2, 3)),
    "impeller_damage": tuple(f"impeller {level}" for level in (1, 2, 3)),
    "motor_bearing_bpfi": tuple(f"bearing bpfi {level}" for level in (1, 2, 3)),
}
LABEL_IDS = {label: index for index, label in enumerate(CONDITIONS)}
# The measurement overview lists these adjacent healthy runs under the same
# alignment report. Hold them together as a conservative grouping decision.
LATE_HEALTHY = {"healthy 2", "healthy 3", "healthy noise"}


@dataclass
class Recording:
    label: str
    condition: str
    speed: int
    group: str
    path: Path
    files: tuple[Path, ...]
    chunks: list[str]
    cached: Path | None = None


def discover_recordings(dataset: Path, report: dict) -> list[Recording]:
    source = dataset / "Vibration" / "Motor-2"
    if not source.is_dir():
        raise ValueError(f"Missing source directory: {source}")

    recordings = []
    for label, conditions in CONDITIONS.items():
        for condition in conditions:
            group = "late healthy runs" if condition in LATE_HEALTHY else condition
            for speed in SPEEDS:
                folder = source / str(speed) / condition
                relative = folder.relative_to(dataset).as_posix()
                files = tuple(
                    folder / f"Vibration_Motor-2_{speed}_time-{condition}-ch{channel}.csv"
                    for channel in CHANNELS
                )
                try:
                    headers = []
                    for file in files:
                        with file.open(newline="", encoding="utf-8-sig") as stream:
                            headers.append(next(csv.reader(stream), []))
                    header = headers[0]
                    if len(header) < 2 or header[0] != "time":
                        raise ValueError("expected time followed by numbered chunk columns")
                    chunks = header[1:]
                    if not all(chunk.isdecimal() for chunk in chunks) or len(set(chunks)) != len(chunks):
                        raise ValueError("chunk identifiers must be unique integers")
                    if any(other != header for other in headers[1:]):
                        raise ValueError("chunk columns differ across sensor files")
                except (ValueError, OSError) as exc:
                    report["excluded_recordings"].append({"source_folder": relative, "reason": str(exc)})
                    continue
                recordings.append(Recording(label, condition, speed, group, folder, files, chunks))
    return recordings


def read_vibration(recording: Recording) -> np.ndarray:
    waveforms = np.empty((len(recording.chunks), POINTS, len(CHANNELS)), dtype=np.float32)
    expected_header = ["time", *recording.chunks]
    for index, file in enumerate(recording.files):
        frame = pd.read_csv(file, encoding="utf-8-sig", skip_blank_lines=False)
        if (
            frame.shape != (POINTS, len(expected_header))
            or frame.columns.tolist() != expected_header
            or not isinstance(frame.index, pd.RangeIndex)
        ):
            raise ValueError(f"unexpected CSV dimensions or columns in {file.name}")
        if not np.allclose(pd.to_numeric(frame["time"], errors="coerce"), TIME, rtol=0, atol=1e-8):
            raise ValueError(f"invalid or misaligned time axis in {file.name}")

        signals = frame.iloc[:, 1:]
        if not all(pd.api.types.is_numeric_dtype(dtype) for dtype in signals.dtypes):
            signals = signals.apply(pd.to_numeric, errors="coerce")
        waveforms[:, :, index] = signals.to_numpy(dtype=np.float32).T
    return waveforms


def cache_recordings(recordings: list[Recording], dataset: Path, cache: Path, report: dict) -> None:
    seen = {}
    for index, recording in enumerate(recordings, 1):
        relative = recording.path.relative_to(dataset).as_posix()
        try:
            waveforms = read_vibration(recording)
        except (ValueError, OSError) as exc:
            report["excluded_recordings"].append({"source_folder": relative, "reason": str(exc)})
            continue

        valid_indices = []
        for i, (chunk, waveform) in enumerate(zip(recording.chunks, waveforms, strict=True)):
            reason = None
            if not np.isfinite(waveform).all():
                reason = "missing, nonnumeric, or infinite reading"
            elif np.any(waveform.max(axis=0) == waveform.min(axis=0)):
                reason = "constant signal in at least one sensor channel"
            else:
                # The data paper gives +/-50 g as the acquisition range. A
                # repeated reading at the same rail is evidence of clipping.
                high = waveform >= 49.999
                low = waveform <= -49.999
                if np.any(high[1:] & high[:-1]) or np.any(low[1:] & low[:-1]):
                    reason = "consecutive readings at the sensor limit"

            if reason is None:
                digest = hashlib.sha256(waveform).digest()
                if digest in seen:
                    original = seen[digest]
                    if original["label"] != recording.label or original["speed_pct"] != recording.speed:
                        raise ValueError(f"Duplicate waveform with conflicting labels or speeds: {original} and {relative}#{chunk}")
                    reason = f"duplicate of {original['source_folder']}#{original['source_chunk']}"
                else:
                    seen[digest] = {
                        "source_folder": relative,
                        "source_chunk": chunk,
                        "label": recording.label,
                        "speed_pct": recording.speed,
                    }
                    valid_indices.append(i)

            if reason is not None:
                report["excluded_chunks"].append({"source_folder": relative, "source_chunk": chunk, "reason": reason})

        if valid_indices:
            recording.cached = cache / f"{index}.npy"
            np.save(recording.cached, waveforms[valid_indices], allow_pickle=False)
        recording.chunks = [recording.chunks[i] for i in valid_indices]
        print(f"[{index}/{len(recordings)}] {relative}: {len(valid_indices)} usable chunks", flush=True)


def assign_splits(recordings: list[Recording]) -> dict[str, list[Recording]]:
    by_label = defaultdict(lambda: defaultdict(list))
    for recording in recordings:
        if recording.cached is not None:
            by_label[recording.label][recording.group].append(recording)

    splits = {split: [] for split in SPLITS}

    def rank(group: list[Recording]) -> tuple[int, int, str]:
        return -len({recording.speed for recording in group}), -sum(len(r.chunks) for r in group), group[0].group

    for label in CONDITIONS:
        groups = sorted(by_label[label].values(), key=rank)
        if len(groups) < 3:
            raise ValueError(f"{label} needs at least three usable groups for train, val, and test; found {len(groups)}")
        # Prefer groups covering all speeds for train and test. Reserve one
        # whole group per class for each holdout, and assign the rest to train.
        for group in [groups[0], *groups[3:]]:
            splits["train"].extend(group)
        splits["test"].extend(groups[1])
        splits["val"].extend(groups[2])
    return splits


def fit_normalization(train: list[Recording]) -> tuple[np.ndarray, np.ndarray]:
    count = 0
    total = np.zeros(len(CHANNELS), dtype=np.float64)
    squared = np.zeros_like(total)
    for recording in train:
        waveforms = np.load(recording.cached, mmap_mode="r", allow_pickle=False)
        for waveform in waveforms:
            values = np.asarray(waveform, dtype=np.float64)
            total += values.sum(axis=0)
            squared += np.einsum("ij,ij->j", values, values)
            count += len(values)

    mean = total / count
    std = np.sqrt(np.maximum(squared / count - mean**2, 0))
    if not np.isfinite(std).all() or np.any(std <= 0):
        raise ValueError("training normalization requires nonzero, finite standard deviations")
    return mean, std


def export_split(
    output: Path,
    recordings: list[Recording],
    dataset: Path,
    mean: np.ndarray,
    std: np.ndarray,
) -> dict:
    output.mkdir()
    count = sum(len(recording.chunks) for recording in recordings)
    vibration = np.lib.format.open_memmap(
        output / "vibration.npy", mode="w+", dtype=np.float32, shape=(count, POINTS, len(CHANNELS))
    )
    speeds = np.empty((count, 1), dtype=np.float32)
    labels = np.empty(count, dtype=np.int64)
    counts = {label: Counter() for label in CONDITIONS}
    index = 0

    with (output / "samples.jsonl").open("w", encoding="utf-8") as manifest:
        for recording in recordings:
            waveforms = np.load(recording.cached, mmap_mode="r", allow_pickle=False)
            for chunk, waveform in zip(recording.chunks, waveforms, strict=True):
                vibration[index] = (waveform - mean) / std
                speeds[index, 0] = recording.speed / 100
                labels[index] = LABEL_IDS[recording.label]
                counts[recording.label][recording.speed] += 1
                metadata = {
                    "row": index,
                    "label": recording.label,
                    "label_id": LABEL_IDS[recording.label],
                    "speed_pct": recording.speed,
                    "original_condition": recording.condition,
                    "severity": None if recording.label == "healthy" else int(recording.condition[-1]),
                    "source_chunk": chunk,
                    "source_folder": recording.path.relative_to(dataset).as_posix(),
                    "experimental_group": recording.group,
                }
                manifest.write(json.dumps(metadata) + "\n")
                index += 1

    vibration.flush()
    np.save(output / "speed.npy", speeds, allow_pickle=False)
    np.save(output / "labels.npy", labels, allow_pickle=False)
    return {
        "chunks": count,
        "groups": sorted({recording.group for recording in recordings}),
        "counts_by_label_and_speed": {
            label: {str(speed): per_speed[speed] for speed in SPEEDS} for label, per_speed in counts.items()
        },
    }


def clean_data(dataset: Path, output: Path) -> None:
    if output == dataset or dataset in output.parents:
        raise ValueError("output must be outside the source dataset")
    if output.exists():
        raise ValueError(f"Output already exists: {output}. Use --output with a new path to run again.")

    report = {"excluded_recordings": [], "excluded_chunks": []}
    recordings = discover_recordings(dataset, report)
    report["candidate_chunks"] = sum(len(recording.chunks) for recording in recordings)
    output.parent.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(prefix=f".{output.name}-", dir=output.parent) as temp:
        cache = Path(temp) / "cache"
        cache.mkdir()
        staged = Path(temp) / "output"
        staged.mkdir()
        cache_recordings(recordings, dataset, cache, report)
        splits = assign_splits(recordings)
        mean, std = fit_normalization(splits["train"])

        normalization = {
            "fit_split": "train",
            "channel_order": [f"ch{channel}" for channel in CHANNELS],
            "sample_rate_hz": SAMPLE_RATE,
            "samples_per_chunk": POINTS,
            "input_vibration_unit": "g",
            "mean": mean.tolist(),
            "std": std.tolist(),
            "speed_encoding": "speed_pct / 100",
            "supported_speed_pct": list(SPEEDS),
            "label_ids": LABEL_IDS,
        }
        report["split_policy"] = (
            "Group original condition variants across speeds. Keep healthy 2, healthy 3, and healthy noise together. "
            "Per class, rank groups by speed coverage, then chunk count, then name. "
            "Reserve the second-ranked group for test and third for validation."
        )
        report["splits"] = {}
        for split, members in splits.items():
            summary = export_split(staged / split, members, dataset, mean, std)
            report["splits"][split] = summary
            print(f"{split}: {summary['chunks']} chunks", flush=True)

        for filename, data in (("normalization.json", normalization), ("quality_report.json", report)):
            (staged / filename).write_text(json.dumps(data, indent=2) + "\n", encoding="utf-8")
        staged.rename(output)
    print(f"Prepared dataset: {output}", flush=True)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--dataset", type=Path, default=DATA_ROOT / "original_dataset", help="source dataset directory")
    parser.add_argument("--output", type=Path, default=DATA_ROOT / "clean_data", help="new output directory")
    args = parser.parse_args()
    try:
        clean_data(args.dataset.resolve(), args.output.resolve())
    except (OSError, ValueError) as exc:
        print(f"Data cleaning failed: {exc}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
