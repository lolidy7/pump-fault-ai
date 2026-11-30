import van from "./vendor/van-1.6.0.js";
import {pumpExplorer} from "./pump-explorer.js";
import {ReplayAudio} from "./replay-audio.js";
import {sensors} from "./sensors.js";
import {channelLimit, drawWaveform, replaySeconds} from "./waveform.js";

const {button, canvas, div, h1, h2, h3, header, label, main, option, p, progress, section, select, span} = van.tags;
const stage = van.state("ready");
const shownSeconds = van.state(0);
const motorSpeed = van.state(null);
const speedOptions = van.state([]);
const selectedSpeed = van.state("");
const loadingSpeeds = van.state(true);
const mode = van.state("normal");
const errorMessage = van.state("");
const selectedSensor = van.state(null);
const soundEnabled = van.state(true);
const soundUnavailable = van.state(false);
const audio = new ReplayAudio();
const busy = van.derive(() => ["loading", "playing"].includes(stage.val));
const modes = {normal: "Normal", technician: "Technician", ai: "Pump fault AI"};
const statusText = {
  ready: "Ready",
  loading: "Loading replay",
  playing: "Replaying",
  finished: "Complete",
  error: "Could not start",
};

let replay = null;
let elapsed = 0;
let limits = [];

const number = new Intl.NumberFormat("en", {maximumFractionDigits: 4});
const charts = sensors.map(({id, name, location, direction}) => {
  const limit = van.state(null);
  const graph = canvas({role: "img", "aria-label": `${name} waveform, acceleration in g over ${replaySeconds} seconds`});
  const chart = div({
    id: `waveform-${id}`,
    class: () => `sensor-row${selectedSensor.val === id ? " is-selected" : ""}`,
  },
    div({class: "sensor-label"},
      h3(name),
      p(location),
      span(direction),
    ),
    div({class: "sensor-scale", "aria-hidden": "true"},
      span(() => limit.val === null ? "" : `+${number.format(limit.val)}`),
      span("0"),
      span(() => limit.val === null ? "" : `−${number.format(limit.val)}`),
    ),
    graph,
  );
  return {graph, chart, limit};
});

function drawCharts() {
  if (mode.val === "normal") return;
  for (const [index, chart] of charts.entries()) {
    drawWaveform(chart.graph, replay?.channels[index], limits[index] ?? 1, replay, elapsed);
  }
}

function renderTime(seconds) {
  elapsed = seconds;
  shownSeconds.val = Math.floor(seconds * 10 + 1e-7) / 10;
  drawCharts();
}

async function loadSpeeds() {
  loadingSpeeds.val = true;
  errorMessage.val = "";
  try {
    const response = await fetch("/api/replays/speeds", {cache: "no-store"});
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "Could not load motor speeds.");
    selectedSpeed.val = "";
    speedOptions.val = data.speeds_pct;
  } catch (error) {
    errorMessage.val = error instanceof SyntaxError ? "Could not read the motor speeds response." : error.message;
  } finally {
    loadingSpeeds.val = false;
  }
}

async function startReplay() {
  if (stage.val === "loading" || stage.val === "playing") return;
  audio.unlock();
  stage.val = "loading";
  errorMessage.val = "";
  soundUnavailable.val = false;
  motorSpeed.val = null;
  replay = null;
  limits = [];
  charts.forEach(chart => { chart.limit.val = null; });
  renderTime(0);

  try {
    const query = selectedSpeed.val ? `?speed_pct=${encodeURIComponent(selectedSpeed.val)}` : "";
    const response = await fetch(`/api/replays${query}`, {method: "POST"});
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "Could not load a replay.");
    const buffer = await audio.load(data.audio_url);
    soundUnavailable.val = !buffer;
    replay = data;
    limits = replay.channels.map(channelLimit);
    charts.forEach((chart, index) => { chart.limit.val = limits[index]; });
    motorSpeed.val = replay.speed_pct;
    let start = null;
    function frame(timestamp) {
      if (start === null) {
        start = timestamp;
        if (buffer && !audio.start(buffer)) soundUnavailable.val = true;
        stage.val = "playing";
      }
      const audioTime = audio.elapsed();
      // Use the audio clock while it is running. Keep the visuals going if audio is interrupted.
      if (audioTime !== null) start = timestamp - 1000 * audioTime;
      else if (audio.stop()) soundUnavailable.val = true;
      const seconds = Math.min(replay.duration_s, Math.max(elapsed, (timestamp - start) / 1000));
      renderTime(seconds);
      if (seconds < replay.duration_s) {
        requestAnimationFrame(frame);
      } else {
        audio.stop();
        stage.val = "finished";
      }
    }
    requestAnimationFrame(frame);
  } catch (error) {
    stage.val = "error";
    errorMessage.val = error instanceof SyntaxError ? "Could not read the replay response." : error.message;
  }
}

function timeRuler() {
  return div({class: "time-ruler"},
    div({class: "ruler-caption"}, "Time"),
    div({class: "ruler-ticks", "aria-label": `Shared time axis, 0 to ${replaySeconds} seconds`},
      ...[0, 1, 2, 3, 4].map(i => span(`${i * replaySeconds / 4} s`)),
    ),
  );
}

const page = div(
  header({class: "site-header"}, div({class: "wrap header-content"},
    div({class: "brand"}, span({class: "brand-mark", "aria-hidden": "true"}), "Pump Fault Lab"),
    span({class: "header-detail"}, "Motor-2 · Recorded vibration"),
  )),
  main({class: "wrap"},
    section({class: "control-panel", "aria-labelledby": "page-title"},
      div({class: "control-main"},
        h1({id: "page-title"}, "Vibration replay"),
        div({class: "replay-actions"},
          div({class: "speed-control"},
            label({for: "motor-speed"}, "Motor speed"),
            () => {
              const speeds = speedOptions.val;
              return select({
                id: "motor-speed",
                disabled: () => busy.val || !speeds.length,
                onchange: event => { selectedSpeed.val = event.target.value; },
              }, option({value: ""}, speeds.length ? "Any speed" : "—"),
                ...speeds.map(speed => option({value: speed}, `${speed}%`)));
            },
          ),
          button({class: "start-button", type: "button", disabled: () => busy.val || loadingSpeeds.val,
            onclick: () => speedOptions.val.length ? startReplay() : loadSpeeds()},
            span({class: "play-icon", "aria-hidden": "true"}),
            span(() => {
              if (loadingSpeeds.val) return "Loading speeds…";
              if (!speedOptions.val.length) return "Retry loading speeds";
              return ({loading: "Loading…", playing: "Machine running", finished: "Start again"})[stage.val] ?? "Start machine";
            }),
          ),
          button({
            class: "sound-button",
            type: "button",
            "aria-label": "Replay sound",
            "aria-pressed": () => String(soundEnabled.val),
            onclick: () => {
              soundEnabled.val = !soundEnabled.val;
              audio.setMuted(!soundEnabled.val);
            },
          }, () => soundEnabled.val ? "Sound on" : "Sound off"),
        ),
      ),
      div({class: "replay-meta"},
        div({class: "view-switch", role: "group", "aria-label": "View mode"},
          ...Object.entries(modes).map(([value, name]) => button({
            type: "button",
            "aria-pressed": () => String(mode.val === value),
            onclick: () => { mode.val = value; },
          }, name)),
        ),
        div({class: "replay-status"},
          span({class: () => `status status-${stage.val}`, role: "status"}, () => statusText[stage.val]),
          span({hidden: () => motorSpeed.val === null || String(motorSpeed.val) === selectedSpeed.val},
            () => `Replay speed ${motorSpeed.val}%`),
          span(() => `${shownSeconds.val.toFixed(1)} / ${replaySeconds} s`),
        ),
      ),
      progress({class: "playback-progress", max: replaySeconds, value: shownSeconds, "aria-label": "Replay progress"}),
      p({class: "sound-notice", role: "status", hidden: () => !soundUnavailable.val || !soundEnabled.val}, "Sound unavailable for this replay."),
      p({class: "error", role: "alert", hidden: () => !errorMessage.val}, errorMessage),
    ),
    section({class: "condition-output", hidden: () => mode.val !== "ai", "aria-labelledby": "condition-output-title"},
      h2({id: "condition-output-title"}, "AI condition output"),
      div({role: "status"}, () => {
        if (stage.val !== "finished") return p(busy.val ? "Result shown when the replay ends." : "Start a 12-second replay to see the result.");
        const {prediction, recorded_condition: recorded} = replay;
        return div({class: "prediction-results"},
          p("Predicted condition ", span(prediction.condition.name)),
          p("Inference time ", span(`${prediction.inference_ms.toFixed(2)} ms`)),
          p("Recorded condition ", span({title: recorded.description}, recorded.name)),
        );
      }),
    ),
    div({class: () => `replay-workspace${mode.val === "normal" ? " pump-only" : ""}`},
      pumpExplorer(selectedSensor, stage, motorSpeed),
      section({class: "plots", hidden: () => mode.val === "normal", "aria-labelledby": "plots-title"},
        div({class: "plots-heading"}, h2({id: "plots-title"}, "Sensor waveforms"), p("Acceleration in g")),
        ...charts.map(chart => chart.chart),
        timeRuler(),
      ),
    ),
  ),
);

van.add(document.getElementById("app"), page);
const resize = new ResizeObserver(drawCharts);
charts.forEach(chart => resize.observe(chart.graph));
loadSpeeds();
