import os
from functools import lru_cache
from pathlib import Path

from flask import Flask, Response, abort, jsonify, request, send_from_directory, url_for

from .replay import NoSimilarReplayError, ReplayLibrary


ROOT = Path(__file__).resolve().parents[1]


def create_app(data_directory=None):
    frontend = ROOT / "frontend"
    app = Flask(__name__, static_folder=str(frontend), static_url_path="/assets")
    data = Path(data_directory or os.environ.get("REPLAY_DATA_DIR", ROOT / "data" / "clean_original_data"))

    @lru_cache(maxsize=1)
    def library():
        return ReplayLibrary(data)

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
        except NoSimilarReplayError:
            return jsonify(error="No healthy and fault clips passed the sound similarity check for this replay."), 422
        except (OSError, ValueError, KeyError):
            return replay_data_unavailable()
        replay["audio_url"] = url_for(
            "replay_audio", speed=replay["speed_pct"], fault=replay["fault"]["id"], **replay.pop("audio_takes")
        )
        response = jsonify(replay)
        response.headers["Cache-Control"] = "no-store"
        return response

    @app.get("/api/replays/<int:speed>/<fault>/<int:healthy_take>/<int:fault_take>/audio.wav")
    def replay_audio(speed, fault, healthy_take, fault_take):
        try:
            audio = library().make_audio(speed, fault, healthy_take, fault_take)
        except IndexError:
            abort(404)
        except (OSError, ValueError, KeyError):
            app.logger.exception("Unable to render recorded vibration as audio")
            abort(503)
        return Response(audio, mimetype="audio/wav", headers={"Cache-Control": "no-store"})

    return app


app = create_app()
