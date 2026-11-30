"""Select recorded clips and build a peak-preserving view for the browser."""

import json
import random
from collections import defaultdict
from pathlib import Path

import numpy as np

from .replay_audio import render_audio


SENSORS = (
    ("ch1", "Motor · Non-driven end", "Horizontal"),
    ("ch2", "Motor · Driven end", "Vertical"),
    ("ch3", "Motor · Driven end", "Axial"),
    ("ch4", "Pump · Driven end", "Horizontal"),
    ("ch5", "Pump · Non-driven end", "Vertical"),
)
CONDITIONS = {
    "healthy": {
        "name": "Healthy",
        "description": "The recording was taken with the pump and motor in normal operating condition.",
    },
    "impeller_damage": {
        "name": "Impeller damage",
        "description": "The impeller is the spinning part that pushes water through the pump. "
                       "Damage to its blades can make the pump shake as it runs.",
    },
    "motor_bearing_bpfo": {
        "name": "Motor bearing outer-race fault",
        "description": "A bearing helps the motor shaft spin smoothly. Its outer ring stays still. "
                       "A damaged spot on that ring makes small bumps as the metal balls roll over it.",
    },
    "motor_bearing_bpfi": {
        "name": "Motor bearing inner-race fault",
        "description": "A bearing helps the motor shaft spin smoothly. Its inner ring turns with the shaft. "
                       "Damage on that ring causes repeated bumps as it spins.",
    },
    "pump_bearing_fault": {
        "name": "Pump bearing fault",
        "description": "A bearing that supports the spinning shaft on the pump side is damaged. "
                       "That can make the pump shake as the shaft turns.",
    },
}
CLIP_SECONDS = 12
BIN_RATE = 25  # 40 ms per displayed min/max pair.


class ReplayLibrary:
    def __init__(self, data_directory: Path):
        metadata = json.loads((data_directory / "dataset.json").read_text(encoding="utf-8"))
        self.sample_rate = metadata["sample_rate_hz"]
        self.samples_per_clip = metadata["samples_per_chunk"]
        self.samples_per_bin = self.sample_rate // BIN_RATE
        if (
            self.sample_rate != 20_000
            or self.samples_per_clip != CLIP_SECONDS * self.sample_rate
            or metadata["channel_order"] != [sensor[0] for sensor in SENSORS]
            or metadata["vibration_unit"] != "g"
        ):
            raise ValueError("Expected five original-scale vibration channels sampled at 20 kHz for 12 seconds")

        folder = data_directory / "test"
        self.waveforms = np.load(folder / "vibration.npy", mmap_mode="r", allow_pickle=False)
        self.rows = [json.loads(line) for line in (folder / "samples.jsonl").read_text(encoding="utf-8").splitlines()]
        if self.waveforms.shape != (len(self.rows), self.samples_per_clip, len(SENSORS)):
            raise ValueError("The test array and manifest disagree")

        self.available = defaultdict(list)
        self.reference_indices = defaultdict(list)
        for index, row in enumerate(self.rows):
            speed, label = row["speed_pct"], row["label"]
            if row["row"] != index or speed not in (50, 75, 100) or label not in CONDITIONS:
                raise ValueError("Invalid row in the Motor-2 test manifest")
            # Match the notebook: reserve the first three healthy clips at each speed.
            if label == "healthy" and len(self.reference_indices[speed]) < 3:
                self.reference_indices[speed].append(index)
            else:
                self.available[speed].append(index)
        if not self.available or any(len(self.reference_indices[speed]) != 3 for speed in self.available):
            raise ValueError("Each replay speed needs three healthy reference clips")
        self.replay_ids = tuple(index for indices in self.available.values() for index in indices)
        self.scored = set(self.replay_ids)

    def healthy_references(self):
        return {speed: self.waveforms[self.reference_indices[speed]] for speed in self.available}

    def make_audio(self, clip_id):
        if clip_id not in self.scored:
            raise IndexError("Unknown replay clip")
        return render_audio(self.waveforms[clip_id], self.sample_rate)

    def make_replay(self, speed=None):
        clip_id = random.choice(self.replay_ids if speed is None else self.available[speed])
        row = self.rows[clip_id]
        waveform = self.waveforms[clip_id]
        bins = waveform.reshape(-1, self.samples_per_bin, len(SENSORS))
        lows, highs = bins.min(axis=1).T, bins.max(axis=1).T
        condition = row["label"]
        return {
            "clip_id": clip_id,
            "speed_pct": row["speed_pct"],
            "duration_s": CLIP_SECONDS,
            "bin_seconds": 1 / BIN_RATE,
            "recorded_condition": {"id": condition, **CONDITIONS[condition]},
            "channels": [
                {"id": key, "location": location, "direction": direction,
                 "min_g": low.tolist(), "max_g": high.tolist()}
                for (key, location, direction), low, high in zip(SENSORS, lows, highs, strict=True)
            ],
        }
