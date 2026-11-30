"""Spectrogram CNN and bearing-race SVM for raw Motor-2 clips."""

from time import perf_counter

import numpy as np
import torch
from scipy.signal import spectrogram
from torch import nn

FS = 20_000
FFT_SIZE = 8192
SPECTRAL_EDGES = np.geomspace(20, 9000, 49)
BAND_LIMITS = np.fft.rfftfreq(FFT_SIZE, 1 / FS).searchsorted(SPECTRAL_EDGES)
NOMINAL_SHAFT = {50: 740 / 60, 75: 1110 / 60, 100: 1480 / 60}
RACE_ORDERS = (np.array([3.037, 4.963])[:, None] * np.arange(2, 5)).ravel()


def log_spectrograms(clips):
    """Compute one 48-band time-frequency map per sensor."""
    _, _, power = spectrogram(np.moveaxis(clips, 2, 1), fs=FS, axis=-1, window="hann",
                              nperseg=FFT_SIZE, noverlap=FFT_SIZE // 2, scaling="density")
    bands = np.add.reduceat(power[:, :, :BAND_LIMITS[-1]], BAND_LIMITS[:-1], axis=2)
    density = bands / np.diff(BAND_LIMITS).astype(np.float32)[None, None, :, None]
    return 10 * np.log10(density.clip(1e-16))


def shaft_rate(power, nominal, seconds):
    """Locate the shaft speed near the speed setting using eight harmonics."""
    device = power.device
    candidates = nominal[:, None] + torch.arange(-0.25, 0.251, 0.01, device=device)
    bins = (candidates[:, :, None] * torch.arange(1, 9, device=device) * seconds).round().long()
    peaks = power[..., :2500].sum(dim=1).gather(1, bins.flatten(1)).reshape(bins.shape)
    strength = peaks.clamp_min(1e-10).log10().sum(dim=-1)
    return candidates.gather(1, strength.argmax(dim=1, keepdim=True)).squeeze(1)


def order_peaks(power, shaft, seconds):
    """Measure peaks and local prominence at the two motor-race harmonics."""
    device = power.device
    orders = torch.as_tensor(RACE_ORDERS, device=device, dtype=torch.float32)
    power = power / power[:, :24000].sum(dim=-1, keepdim=True).clamp_min(1e-18)

    def sample(offsets):
        offsets = torch.tensor(offsets, device=device)
        bins = ((orders[:, None] + offsets) * shaft[:, None, None] * seconds).round().long()
        return power.gather(1, bins.flatten(1)).reshape(bins.shape)

    peak = sample([-0.035, -0.018, 0., 0.018, 0.035]).amax(dim=-1).clamp_min(1e-12)
    floor = sample([-0.36, -0.27, -0.2, -0.14, 0.14, 0.2, 0.27, 0.36]).median(dim=-1).values.clamp_min(1e-12)
    return torch.cat((peak.clamp_min(1e-8).log10(), (peak / floor).clamp(1e-4, 1e5).log10()), dim=1)


@torch.inference_mode()
def race_features(clips, speeds, device):
    """Extract Channel 1 envelope harmonics for the motor-race SVM."""
    vibration = torch.from_numpy(np.array(clips, dtype=np.float32, copy=True)).to(device).transpose(1, 2)
    vibration = vibration.contiguous()
    vibration = vibration - vibration.mean(dim=-1, keepdim=True)
    length = vibration.size(-1)
    seconds = length // FS
    spectrum = torch.fft.rfft(vibration * torch.hann_window(length, device=device))
    nominal = torch.tensor([NOMINAL_SHAFT[speed] for speed in speeds], device=device, dtype=torch.float32)
    shaft = shaft_rate(spectrum.abs().square(), nominal, seconds)

    features = []
    for low, high in ((500, 2500), (2500, 5000), (5000, 9000)):
        band = spectrum[:, 0, low * seconds:high * seconds]
        width = band.size(-1)
        size = 1 << (width - 1).bit_length()
        envelope = torch.fft.ifft(band * torch.hann_window(width, device=device), n=size).abs()
        envelope = envelope - envelope.mean(dim=-1, keepdim=True)
        power = torch.fft.rfft(envelope * torch.hann_window(size, device=device)).abs().square()
        features.append(order_peaks(power, shaft, seconds))
    return torch.cat(features, dim=1).cpu().numpy()


class SpectrogramCNN(nn.Module):
    def __init__(self):
        super().__init__()
        self.encoder = nn.Sequential(
            nn.Conv2d(5, 12, 5, padding=2), nn.GroupNorm(3, 12), nn.ReLU(), nn.MaxPool2d(2),
            nn.Conv2d(12, 20, 3, padding=1), nn.GroupNorm(4, 20), nn.ReLU(), nn.MaxPool2d(2),
            nn.Conv2d(20, 24, 3, padding=1), nn.GroupNorm(4, 24), nn.ReLU(),
            nn.AdaptiveAvgPool2d((6, 1)), nn.Flatten(),
        )
        self.head = nn.Sequential(nn.Linear(145, 32), nn.ReLU(), nn.Dropout(0.1), nn.Linear(32, 5))

    def forward(self, maps, speed):
        return self.head(torch.cat((self.encoder(maps), speed), dim=1))


def scale_spectra(maps, stats):
    mean, scale = (stats[key].numpy() for key in ("mean", "scale"))
    return np.clip((maps - mean) / scale, -8, 8)


def race_labels(features, state):
    scaled = features.copy()
    scaled -= state["mean"].numpy()
    scaled /= state["scale"].numpy()
    np.clip(scaled, -8, 8, out=scaled)
    score = scaled @ state["coef"].numpy() + state["intercept"].numpy()[0]
    return state["classes"].numpy()[(score > 0).astype(int)]


@torch.inference_mode()
def spectrogram_logits(model, maps, speed, stats):
    device = next(model.parameters()).device
    x = torch.as_tensor(scale_spectra(maps, stats), device=device)
    s = torch.as_tensor(speed, device=device)
    return torch.cat([model(batch, side) for batch, side in zip(x.split(32), s.split(32))]).cpu().numpy()


def fault_logits(logits):
    fault_ids = np.arange(1, logits.shape[1])
    fault_scores = logits[:, fault_ids]
    return fault_scores.max(axis=1) - logits[:, 0], fault_ids[fault_scores.argmax(axis=1)]


class HybridPredictor:
    """Load the chosen checkpoint and calibrate once per motor speed."""

    def __init__(self, checkpoint_path, references):
        checkpoint = torch.load(checkpoint_path, map_location="cpu", weights_only=True)
        self.model = SpectrogramCNN()
        self.model.load_state_dict(checkpoint["state_dict"])
        self.model.eval()
        self.scale = checkpoint["spectrogram_scale"]
        self.svm = checkpoint["race_svm"]
        self.cutoff = checkpoint["alarm_cutoff"]
        self.labels = {index: label for label, index in checkpoint["normalization"]["label_ids"].items()}
        if set(self.labels) != set(range(5)) or self.labels[0] != "healthy":
            raise ValueError("The checkpoint does not match the Motor-2 labels")
        self.races = self.svm["classes"].tolist()

        self.calibration = {}
        for speed, clips in references.items():
            spectra = log_spectrograms(clips)
            baseline = spectra.mean(axis=(0, 3), keepdims=True)
            margins, _ = self.scores(spectra - baseline, speed)
            self.calibration[speed] = baseline, np.median(margins)

    def scores(self, spectra, speed):
        speeds = np.full((len(spectra), 1), speed / 100, dtype=np.float32)
        return fault_logits(spectrogram_logits(self.model, spectra, speeds, self.scale))

    def predict(self, clip, speed):
        """Time feature extraction and classification for one full clip."""
        baseline, offset = self.calibration[speed]
        start = perf_counter()
        batch = clip[None]
        margins, labels = self.scores(log_spectrograms(batch) - baseline, speed)
        label = 0
        if margins[0] - offset > self.cutoff:
            label = int(labels[0])
            if label in self.races:
                features = race_features(batch, [speed], torch.device("cpu"))
                label = int(race_labels(features, self.svm)[0])
        return self.labels[label], 1000 * (perf_counter() - start)
