"""Render recorded acceleration as audio at the original sampling rate."""

import wave
from io import BytesIO

import numpy as np


def stereo_mix_weights(clip_variances):
    rms = np.sqrt(np.mean(clip_variances, axis=0))[:, None]
    # Pan motor-side sensors left and pump-side sensors right, with all five in both outputs.
    pan = np.linspace(-0.55, 0.55, len(rms), dtype=np.float32)
    stereo_weights = np.column_stack((1 - pan, 1 + pan))
    return np.divide(stereo_weights, rms, out=np.zeros_like(stereo_weights), where=rms > 0)


def render_audio(healthy, fault, sample_rate):
    signals = np.stack((healthy, fault), dtype=np.float32)
    # Use the same gain for each sensor in both clips.
    signals -= signals.mean(axis=1, keepdims=True, dtype=np.float64).astype(np.float32)
    stereo = signals @ stereo_mix_weights(np.mean(np.square(signals), axis=1))

    # Ease in and out at the ends of the replay.
    fade_frames = sample_rate // 100
    fade = np.linspace(0, 1, fade_frames, dtype=np.float32)[:, None]
    stereo[0, :fade_frames] *= fade
    stereo[1, -fade_frames:] *= fade[::-1]

    # Bring the two edges together over 2 ms on each side to prevent a click at the splice.
    join_frames = sample_rate // 500
    ramp = np.linspace(0, 1, join_frames, dtype=np.float32)[:, None]
    correction = (stereo[1, 0] - stereo[0, -1]) * 0.5
    stereo[0, -join_frames:] += correction * ramp
    stereo[1, :join_frames] -= correction * ramp[::-1]

    peak = np.max(np.abs(stereo))
    if peak:
        mix_rms = np.sqrt(np.mean(np.square(stereo)))
        stereo *= min(0.65 / peak, 0.10 / mix_rms)
    pcm = np.rint(stereo * 32767).astype("<i2")

    audio = BytesIO()
    with wave.open(audio, "wb") as wav:
        wav.setparams((2, 2, sample_rate, 0, "NONE", "not compressed"))
        wav.writeframes(pcm.tobytes())
    return audio.getvalue()
