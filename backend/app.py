import os
from functools import lru_cache
from pathlib import Path
from threading import Lock

from flask import Flask, Response, abort, jsonify, request, send_from_directory, url_for

from .replay import CONDITIONS, ReplayLibrary


ROOT = Path(__file__).resolve().parents[1]


def create_app(data_directory=None, checkpoint_path=None):
    frontend = ROOT / "frontend"
    app = Flask(__name__, static_folder=str(frontend), static_url_path="/assets")
    data = Path(data_directory or os.environ.get("REPLAY_DATA_DIR", ROOT / "data" / "clean_original_data"))
    weights = Path(checkpoint_path or os.environ.get(
        "REPLAY_CHECKPOINT", ROOT / "model" / "weight" / "best_spectrogram_cnn_svm.pt"
    ))
    model_lock = Lock()

    @lru_cache(maxsize=1)
    def library():
        return ReplayLibrary(data)

    @lru_cache(maxsize=1)
    def predictor():
        import torch

        from .inference import HybridPredictor

        torch.set_num_threads(min(4, os.cpu_count() or 1))
        return HybridPredictor(weights, library().healthy_references())

    @app.get("/")
    def index():
        return send_from_directory(frontend, "index.html")

    def replay_data_unavailable():
        app.logger.exception("Unable to read original-scale replay data")
        return jsonify(error="Replay data is unavailable. Check that data/clean_original_data has been exported."), 503

    @app.get("/api/replays/speeds")
    def replay_speeds():
        try:
            return jsonify(speeds_pct=sorted(library().available))
        except (OSError, ValueError, KeyError):
            return replay_data_unavailable()

    @app.post("/api/replays")
    def create_replay():
        requested_speed = request.args.get("speed_pct")
        try:
            speed = int(requested_speed) if requested_speed is not None else None
        except ValueError:
            return jsonify(error="Select a valid motor speed."), 400
        try:
            replays = library()
            if speed is not None and speed not in replays.available:
                return jsonify(error="There are no replay clips at that motor speed."), 400
            replay = replays.make_replay(speed)
        except (OSError, ValueError, KeyError):
            return replay_data_unavailable()
        clip_id = replay["clip_id"]
        try:
            # Keep concurrent first requests from calibrating the same model twice.
            with model_lock:
                model = predictor()
            condition, inference_ms = model.predict(replays.waveforms[clip_id], replay["speed_pct"])
            replay["prediction"] = {
                "condition": {"id": condition, **CONDITIONS[condition]},
                "inference_ms": round(inference_ms, 2),
            }
        except (ImportError, OSError, RuntimeError, ValueError, KeyError):
            app.logger.exception("Unable to run the Spectrogram CNN + SVM")
            return jsonify(error="Pump fault inference is unavailable. Check the saved Spectrogram CNN + SVM checkpoint."), 503
        replay["audio_url"] = url_for("replay_audio", clip_id=clip_id)
        response = jsonify(replay)
        response.headers["Cache-Control"] = "no-store"
        return response

    @app.get("/api/replays/<int:clip_id>/audio.wav")
    def replay_audio(clip_id):
        try:
            audio = library().make_audio(clip_id)
        except IndexError:
            abort(404)
        except (OSError, ValueError, KeyError):
            app.logger.exception("Unable to render recorded vibration as audio")
            abort(503)
        return Response(audio, mimetype="audio/wav", headers={"Cache-Control": "no-store"})

    return app


app = create_app()
