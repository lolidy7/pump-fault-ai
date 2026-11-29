import van from "./vendor/van-1.6.0.js";
import {pumpApplications} from "./pump-applications.js";
import {sensors} from "./sensors.js";

const {button, div, h2, option, section, select, span} = van.tags;

export function pumpExplorer(selectedSensor, stage, motorSpeed) {
  const showFlow = van.state(false);
  const application = van.state("test");
  const readiness = van.state("loading");
  let scene;
  const labels = new Map();

  function labelAt(id, label) {
    const line = span({class: "model-leader", "aria-hidden": "true"});
    const node = div({class: "model-label", hidden: true}, line, label);
    labels.set(id, {node, line, label});
    return node;
  }

  const pins = sensors.map(sensor => labelAt(sensor.id, button({
    type: "button",
    class: "model-pin",
    "aria-label": `Select ${sensor.name} on the 3D model`,
    "aria-pressed": () => selectedSensor.val === sensor.id ? "true" : "false",
    onclick: () => { selectedSensor.val = selectedSensor.val === sensor.id ? null : sensor.id; },
  }, sensor.name)));

  const flowPins = [["motor", "Motor"], ["drive", "Coupling"], ["impeller", "Impeller"],
    ["inlet", "Supply"], ["outlet", "Return"], ["tank", "Water tank"], ["crops", "Crop beds"],
    ["sprinkler", "Sprinklers"], ["cooler", "Equipment cooler"], ["cooling-return", "Return to tank"]]
    .map(([id, name]) => labelAt(id, span({class: "flow-pin", "aria-hidden": "true"}, name)));

  function cameraButton(label, glyph, action) {
    return button({type: "button", class: "camera-button", "aria-label": label, title: label, onclick: action}, glyph);
  }

  const viewport = div({id: "pump-viewport", class: "pump-viewport", "aria-label": "3D illustration of the Motor-2 pump and sensors"},
    div({class: "pump-viewport-status", role: "status", hidden: () => readiness.val === "ready"},
      () => readiness.val === "loading" ? "Loading the 3D pump…" : "The 3D view is unavailable on this device."),
    div({class: "model-labels"}, ...pins, ...flowPins),
    div({class: "camera-toolbar", role: "group", "aria-label": "Camera controls", hidden: () => readiness.val !== "ready"},
      cameraButton("Rotate left", "↶", () => scene.rotate(-Math.PI / 10)),
      cameraButton("Rotate right", "↷", () => scene.rotate(Math.PI / 10)),
      cameraButton("Zoom in", "+", () => scene.zoom(.83)),
      cameraButton("Zoom out", "−", () => scene.zoom(1.2)),
      cameraButton("Reset view", "Reset", () => scene.reset()),
    ),
  );

  const panel = section({class: "pump-explorer", "aria-labelledby": "explorer-title"},
    div({class: "explorer-heading"},
      h2({id: "explorer-title"}, "Explore the pump"),
      div({class: "explorer-actions"},
        select({class: "flow-applications", "aria-label": "Water flow setup", hidden: () => !showFlow.val,
          value: application, onchange: event => { application.val = event.target.value; }},
        ...Object.entries(pumpApplications).map(([id, setup]) => option({value: id}, setup.label))),
        button({type: "button", class: "flow-toggle", "aria-controls": "pump-viewport",
          disabled: () => readiness.val !== "ready",
          "aria-pressed": () => showFlow.val ? "true" : "false",
          onclick: () => { showFlow.val = !showFlow.val; }},
        () => showFlow.val ? "Show sensor map" : "Show water flow"),
      ),
    ),
    viewport,
  );

  function syncScene() {
    const flow = showFlow.val;
    const selection = selectedSensor.val;
    const speed = stage.val === "playing" ? motorSpeed.val / 100 : 0;
    const setup = application.val;
    if (scene) scene.update(flow, selection, speed, setup);
  }

  van.derive(syncScene);
  import("./pump-scene.js").then(({createPumpScene}) => {
    scene = createPumpScene(viewport, labels);
    readiness.val = scene ? "ready" : "unavailable";
    if (scene) syncScene();
  }).catch(error => {
    console.warn("The 3D pump could not be displayed.", error);
    readiness.val = "unavailable";
  });

  return panel;
}
