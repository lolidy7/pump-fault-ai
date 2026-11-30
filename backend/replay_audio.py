"""Render recorded acceleration as audio at the original sampling rate."""

import wave
from io import BytesIO

import numpy as np


def render_audio(waveform, sample_rate):
    signals = np.asarray(waveform, dtype=np.float32) - waveform.mean(axis=0, dtype=np.float64).astype(np.float32)
    rms = np.sqrt(np.mean(np.square(signals), axis=0))[:, None]
    # Pan motor-side sensors left and pump-side sensors right, with all five in both outputs.
    pan = np.linspace(-0.55, 0.55, len(rms), dtype=np.float32)
    stereo_weights = np.column_stack((1 - pan, 1 + pan))
    weights = np.divide(stereo_weights, rms, out=np.zeros_like(stereo_weights), where=rms > 0)
    stereo = signals @ weights

    # Ease in and out at the ends of the replay.
    fade_frames = sample_rate // 100
    fade = np.linspace(0, 1, fade_frames, dtype=np.float32)[:, None]
    stereo[:fade_frames] *= fade
    stereo[-fade_frames:] *= fade[::-1]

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
