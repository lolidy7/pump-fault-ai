# Pump Fault Lab

This local web demo replays recorded Motor-2 vibration. Choose **50%**, **75%**, or **100%** motor speed and press **Start machine**. Each run randomly draws a healthy and fault pair at that speed from recordings with similar stereo sound, then plays 12 seconds from each clip.

- **Normal** shows the interactive pump and plays the recorded vibration mix.
- **Technician** also displays all five waveforms as a continuous trace on a shared clock. The technician interprets those traces manually.
- **Pump fault AI** adds a condition output panel. It displays **Awaiting a trained model** until model inference is available.

Switch views during or after a run to compare the same recording. The finished waveforms stay available until the next run starts.

Sound is on by default. The demo turns all five accelerometer signals into one stereo mix, with the motor sensors toward the left and pump sensors toward the right. The same gain per sensor applies across both clips. Use **Sound on** to mute the mix during a replay.

**Explore the pump** shows the Motor-2 assembly alongside its five waveforms. Select a CH1–CH5 marker to show its measurement axis and highlight the matching waveform. Select it again to clear the highlight. **Show water flow** reveals the impeller, supply and return pipes, and a water tank. **Start machine** runs the replay and animates the coupling and impeller. In the flow view, water circulates for the duration of the replay. The outer layout uses the Grundfos NK 80-250/270 and MG160MA datasheets in `data/original_dataset/Appendices/Other/Datasheets/`, and sensor positions follow Figure 4 in `final_project_proposal_g10.pdf`. The model and water loop are simplified. Three.js r180 is served locally and its license is included in `frontend/vendor/three/`.

Use the water flow setup selector to compare the **Test loop** with two examples for this pump type. **Irrigation** sends water from the tank to sprinklers over crop beds. **Industrial cooling** circulates water through an equipment cooler and back to the tank. The waveforms in each view come from the Motor-2 test rig. [Grundfos NK applications](https://api.grundfos.com/literature/Grundfosliterature-6859693.pdf)

## Export the replay dataset

The dataset folders live under `data/`:

```text
data/
├── original_dataset/      Original Electric and Vibration CSVs
│   └── Appendices/        Measurement overview, reports, and datasheets
├── clean_data/            Normalized train, validation, and test arrays
└── clean_original_data/   Matching arrays in g for playback
```

From the project root, with `data/original_dataset/` and `data/clean_data/` available:

```powershell
.\.venv\Scripts\python.exe -m pip install numpy pandas
.\.venv\Scripts\python.exe -B scripts/export_clean_original.py
```

The exporter reads the original channel CSVs and uses the existing manifests to keep the same accepted clips and split order. It writes `data/clean_original_data/`, with one `float32` NumPy array per split plus the matching speed, label, and sample metadata. Waveforms remain in `g`. `dataset.json` describes the clip length, sampling rate, and channel order. The export is about 5.6 GB and can be regenerated locally. To export to a fresh location, pass `--output PATH`.

## Train the models

From the project root in PowerShell, install the dependencies and open the notebook:

```powershell
.\scripts\bootstrap.ps1
python -m jupyterlab model/src/train.ipynb
```

The bootstrap activates `.venv` and selects the CUDA build of PyTorch when it detects an NVIDIA GPU. Pass `-Cpu` to install the CPU build. In JupyterLab, run all cells using the environment's **Python 3 (ipykernel)** kernel. The notebook uses `data/clean_data/` and `data/clean_original_data/`. It trains CNN, CNN+GRU, and spectrogram CNN + SVM, saves the three selected checkpoints in `model/weight/`, and exports test figures from the saved checkpoints to `model/results/`.

To run only the two-stage development experiment, run the first four code cells, then the **Validate the two-stage fault rule** section. It fits two grouped folds, chooses a healthy-versus-fault cutoff from their predictions, and reports false alarms and missed faults by recording group and speed.

## Run the website

```powershell
docker compose up --build
```

Open `http://localhost:8765`. Set `REPLAY_PORT` before starting Compose to use a different port. Compose mounts `data/clean_original_data/` read-only.

For local development without Docker:

```powershell
.\.venv\Scripts\python.exe -m pip install 'Flask~=3.1.1'
.\.venv\Scripts\python.exe -B -m flask --app backend.app run --port 8765
```

`GET /api/replays/speeds` lists the speeds available in the dataset. `POST /api/replays?speed_pct=75` selects two clips at the requested speed and returns minimum and maximum acceleration readings per 40 ms for each channel, along with the URL for a 20 kHz WAV rendered from those same clips. `frontend/` uses VanJS for the controls, Canvas for the waveforms, and Web Audio to play the mix in sync with the plots. The timed change at 12 seconds is a simulated transition between recorded conditions. VanJS 1.6.0 is included in `frontend/vendor/` with its license.

On first use at each speed, the backend screens a sample of the available recordings and caches the eligible pairs. The filter compares loudness and frequency balance over both clips and near their join, using the same sensor balancing and stereo panning as playback. Pairs that fail the limits are excluded from the demo. The WAV uses a 2 ms adjustment on either side of the join to prevent a splice click.
