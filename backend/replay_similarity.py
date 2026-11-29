"""Compare the loudness and spectrum of two clips in the stereo demo mix."""

from dataclasses import dataclass

import numpy as np

from .replay_audio import stereo_mix_weights


WINDOW_SAMPLES = 4096
WINDOW = np.hanning(WINDOW_SAMPLES).astype(np.float32)[:, None]
# Compare roughly third-octave bands between 20 Hz and the dataset's 10 kHz limit.
BAND_EDGES = np.geomspace(20, 10_000, 28)
# Maximum loudness change in dB and spectral distance, for the full clips and the join.
MATCH_LIMITS = np.array([[1.5, 0.15], [1.5, 0.18]])


@dataclass(frozen=True)
class AudioProfile:
    variance: np.ndarray
    band_covariance: np.ndarray


def audio_profile(waveform, sample_rate):
    """Summarize short windows throughout the clip, including both ends."""
    edge = WINDOW_SAMPLES * np.arange(4)
    tail = len(waveform) - WINDOW_SAMPLES
    middle = np.linspace(4 * WINDOW_SAMPLES, tail - 4 * WINDOW_SAMPLES, 8, dtype=int)
    starts = np.concatenate((edge, middle, tail - edge[::-1]))
    frames = np.stack([waveform[start:start + WINDOW_SAMPLES] for start in starts], dtype=np.float32)
    variance = frames.var(axis=(0, 1), dtype=np.float64)
    frames -= frames.mean(axis=1, keepdims=True, dtype=np.float64).astype(np.float32)
    spectrum = np.fft.rfft(frames * WINDOW, axis=1)
    frequencies = np.fft.rfftfreq(WINDOW_SAMPLES, 1 / sample_rate)
    bins = np.unique(np.searchsorted(frequencies, BAND_EDGES))
    # Cross-sensor power is needed because signals can reinforce or cancel in the stereo mix.
    cross_power = (spectrum[..., :, None] * spectrum.conj()[..., None, :]).real
    bands = np.add.reduceat(cross_power, bins[:-1], axis=1)
    return AudioProfile(variance, np.stack((bands.mean(axis=0), bands[:4].mean(axis=0), bands[-4:].mean(axis=0))))


def audio_difference(healthy, fault):
    """Return stereo level and spectral differences for the full clips and for the join."""
    weights = stereo_mix_weights(np.stack((healthy.variance, fault.variance)))
    covariance = np.stack((healthy.band_covariance[[0, 2]], fault.band_covariance[[0, 1]]))
    power = np.maximum(np.einsum("...bij,ic,jc->...bc", covariance, weights, weights), 0)
    levels = power.sum(axis=-2)
    if np.any(levels <= 0):
        return np.full((2, 2), np.inf)
    loudness_db = np.abs(10 * np.log10(levels[1] / levels[0])).max(axis=-1)
    shares = power / levels[..., None, :]
    spectral_distance = (0.5 * np.abs(shares[1] - shares[0]).sum(axis=-2)).max(axis=-1)
    return np.column_stack((loudness_db, spectral_distance))
