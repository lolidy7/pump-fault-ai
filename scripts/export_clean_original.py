"""Export the accepted Motor-2 clips in original acceleration units (g)."""

import argparse
import json
import sys
from collections import defaultdict
from pathlib import Path
from shutil import copyfile
from tempfile import TemporaryDirectory

import numpy as np

from data_cleaning import (
    CHANNELS, DATA_ROOT, POINTS, SAMPLE_RATE, SPLITS, discover_recordings, read_vibration,
)


def export_split(dataset, prepared, output, recordings, mean, std):
    metadata = [json.loads(line) for line in (prepared / "samples.jsonl").read_text(encoding="utf-8").splitlines()]
    normalized = np.load(prepared / "vibration.npy", mmap_mode="r", allow_pickle=False)
    if not metadata or normalized.shape != (len(metadata), POINTS, len(CHANNELS)):
        raise ValueError(f"Vibration and metadata sizes disagree in {prepared}")

    by_folder = defaultdict(list)
    for index, row in enumerate(metadata):
        if row["row"] != index:
            raise ValueError(f"Unexpected metadata row in {prepared}: {index}")
        by_folder[row["source_folder"]].append(row)

    output.mkdir()
    original = np.lib.format.open_memmap(
        output / "vibration.npy", mode="w+", dtype=np.float32, shape=normalized.shape,
    )
    for folder, rows in by_folder.items():
        recording = recordings.get(folder)
        if recording is None:
            raise ValueError(f"Missing source for an accepted clip: {dataset / folder}")
        positions = {chunk: i for i, chunk in enumerate(recording.chunks)}
        waveforms = read_vibration(recording)
        for row in rows:
            chunk = row["source_chunk"]
            if chunk not in positions:
                raise ValueError(f"Missing accepted chunk {chunk} in {folder}")
            waveform = waveforms[positions[chunk]]
            index = row["row"]
            expected = ((waveform - mean) / std).astype(np.float32)
            if not np.isfinite(waveform).all() or not np.array_equal(expected, normalized[index]):
                raise ValueError(f"Raw waveform no longer matches the prepared clip: {folder}#{chunk}")
            original[index] = waveform
        print(f"{prepared.name}: {folder} ({len(rows)} clips)", flush=True)

    original.flush()
    for name in ("samples.jsonl", "speed.npy", "labels.npy"):
        copyfile(prepared / name, output / name)
    return len(metadata)


def export_original(dataset, prepared, output):
    if dataset == output or dataset in output.parents or prepared == output or prepared in output.parents:
        raise ValueError("Choose an output directory outside the original and normalized datasets")
    if output.exists():
        raise ValueError(f"Output already exists: {output}. Choose a new directory with --output.")

    normalization = json.loads((prepared / "normalization.json").read_text(encoding="utf-8"))
    mean = np.asarray(normalization["mean"], dtype=np.float64)
    std = np.asarray(normalization["std"], dtype=np.float64)
    if mean.shape != (len(CHANNELS),) or std.shape != mean.shape or not np.isfinite(mean).all() or not np.all(std > 0):
        raise ValueError("Invalid per-channel normalization statistics")

    found = discover_recordings(dataset, {"excluded_recordings": []})
    recordings = {entry.path.relative_to(dataset).as_posix(): entry for entry in found}
    output.parent.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(prefix=f".{output.name}-", dir=output.parent) as temp:
        staged = Path(temp) / "export"
        staged.mkdir()
        counts = {
            split: export_split(dataset, prepared / split, staged / split, recordings, mean, std)
            for split in SPLITS
        }
        metadata = {
            "vibration_unit": "g",
            "sample_rate_hz": SAMPLE_RATE,
            "samples_per_chunk": POINTS,
            "channel_order": [f"ch{channel}" for channel in CHANNELS],
            "split_counts": counts,
            "label_ids": normalization["label_ids"],
        }
        (staged / "dataset.json").write_text(json.dumps(metadata, indent=2) + "\n", encoding="utf-8")
        staged.rename(output)
    print(f"Exported {sum(counts.values())} original-scale clips to {output}", flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--dataset", type=Path, default=DATA_ROOT / "original_dataset")
    parser.add_argument("--prepared", type=Path, default=DATA_ROOT / "clean_data")
    parser.add_argument("--output", type=Path, default=DATA_ROOT / "clean_original_data")
    args = parser.parse_args()
    try:
        export_original(args.dataset.resolve(), args.prepared.resolve(), args.output.resolve())
    except (OSError, ValueError, KeyError) as exc:
        print(f"Original data export failed: {exc}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
