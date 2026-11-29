"""Select recorded clips and build a peak-preserving view for the browser."""

import json
import random
from collections import defaultdict
from dataclasses import dataclass
from pathlib import Path
from threading import Lock

import numpy as np

from .replay_audio import render_audio
from .replay_similarity import MATCH_LIMITS, audio_difference, audio_profile


SENSORS = (
    ("ch1", "Motor · Non-driven end", "Horizontal"),
    ("ch2", "Motor · Driven end", "Vertical"),
    ("ch3", "Motor · Driven end", "Axial"),
    ("ch4", "Pump · Driven end", "Horizontal"),
    ("ch5", "Pump · Non-driven end", "Vertical"),
)
FAULTS = {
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


class NoSimilarReplayError(Exception):
    """No candidate pair meets the demo's audio similarity limits."""


@dataclass(frozen=True)
class Clip:
    split: str
    row: int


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

        self.arrays = {}
        self.clips = defaultdict(list)
        for split in ("train", "val", "test"):
            folder = data_directory / split
            array = np.load(folder / "vibration.npy", mmap_mode="r", allow_pickle=False)
            rows = (folder / "samples.jsonl").read_text(encoding="utf-8").splitlines()
            if array.shape != (len(rows), self.samples_per_clip, len(SENSORS)):
                raise ValueError(f"The array and manifest disagree in {folder}")
            self.arrays[split] = array
            for index, line in enumerate(rows):
                row = json.loads(line)
                if row["row"] != index:
                    raise ValueError(f"Waveform index and manifest disagree in {folder}")
                # Prefer the original healthy pump baselines for the opening phase.
                if row["label"] == "healthy" and row["original_condition"] not in {"healthy 1", "healthy 2", "healthy 3"}:
                    continue
                self.clips[row["speed_pct"], row["label"]].append(Clip(split, index))
        self.available = {
            speed: [fault for fault in FAULTS if self.clips.get((speed, fault))]
            for speed in (50, 75, 100) if self.clips.get((speed, "healthy"))
        }
        self.available = {speed: faults for speed, faults in self.available.items() if faults}
        if not self.available:
            raise ValueError("No speed has enough healthy and fault clips for a replay")
        self._similar_pairs = {}
        self._screen_lock = Lock()

    def waveforms(self, speed, fault, healthy_take, fault_take):
        if speed not in self.available or fault not in self.available[speed]:
            raise IndexError("Unknown replay speed or fault")
        clips = (self.clips[speed, "healthy"][healthy_take], self.clips[speed, fault][fault_take])
        return tuple(self.arrays[clip.split][clip.row] for clip in clips)

    def make_audio(self, speed, fault, healthy_take, fault_take):
        healthy, damaged = self.waveforms(speed, fault, healthy_take, fault_take)
        return render_audio(healthy, damaged, self.sample_rate)

    def similar_pairs(self, speed):
        with self._screen_lock:
            if speed not in self._similar_pairs:
                self._similar_pairs[speed] = self._screen_pairs(speed)
            return self._similar_pairs[speed]

    def _screen_pairs(self, speed):
        # A repeatable, bounded sample keeps the initial screening time independent of dataset size.
        rng = random.Random(speed)
        profiles = {}
        for label in ("healthy", *self.available[speed]):
            clips = self.clips[speed, label]
            sample_size = min(len(clips), 24 if label == "healthy" else 16)
            takes = rng.sample(range(len(clips)), sample_size)
            profiles[label] = {
                take: audio_profile(self.arrays[clips[take].split][clips[take].row], self.sample_rate)
                for take in takes
            }

        pairs = []
        for fault in self.available[speed]:
            for healthy_take, healthy in profiles["healthy"].items():
                for fault_take, damaged in profiles[fault].items():
                    if np.all(audio_difference(healthy, damaged) <= MATCH_LIMITS):
                        pairs.append((fault, healthy_take, fault_take))
        return tuple(pairs)

    def make_replay(self, speed=None):
        speeds = [speed] if speed is not None else random.sample(list(self.available), len(self.available))
        for speed in speeds:
            pairs = self.similar_pairs(speed)
            if pairs:
                break
        else:
            raise NoSimilarReplayError
        fault, healthy_take, fault_take = random.choice(pairs)
        minimums = []
        maximums = []
        for waveform in self.waveforms(speed, fault, healthy_take, fault_take):
            bins = waveform.reshape(-1, self.samples_per_bin, len(SENSORS))
            minimums.append(bins.min(axis=1))
            maximums.append(bins.max(axis=1))

        lows = np.concatenate(minimums).T
        highs = np.concatenate(maximums).T
        return {
            "speed_pct": speed,
            "duration_s": 2 * CLIP_SECONDS,
            "clip_duration_s": CLIP_SECONDS,
            "transition_s": CLIP_SECONDS,
            "bin_seconds": 1 / BIN_RATE,
            "fault": {"id": fault, **FAULTS[fault]},
            "audio_takes": {"healthy_take": healthy_take, "fault_take": fault_take},
            "channels": [
                {"id": key, "location": location, "direction": direction,
                 "min_g": low.tolist(), "max_g": high.tolist()}
                for (key, location, direction), low, high in zip(SENSORS, lows, highs, strict=True)
            ],
        }
