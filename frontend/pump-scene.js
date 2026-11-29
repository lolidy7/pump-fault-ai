import * as THREE from "three";
import {OrbitControls} from "./vendor/three/OrbitControls.js";
import {pumpApplications} from "./pump-applications.js";
import {buildPumpModel, flowPositions, sensorPositions} from "./pump-model.js";

export function createPumpScene(viewport, labels) {
  const canvas = document.createElement("canvas");
  const context = canvas.getContext("webgl2", {antialias: true});
  if (!context) return null;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0xe9f3f3);
  scene.fog = new THREE.Fog(0xe9f3f3, 22, 43);
  const camera = new THREE.PerspectiveCamera(35, 1, .1, 70);
  const renderer = new THREE.WebGLRenderer({canvas, context, antialias: true});
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  canvas.className = "pump-canvas";
  canvas.setAttribute("aria-hidden", "true");
  viewport.prepend(canvas);

  const controls = new OrbitControls(camera, canvas);
  controls.enablePan = false;
  controls.minDistance = 8;
  controls.maxDistance = 28;
  controls.maxPolarAngle = Math.PI / 2 - .025;

  scene.add(new THREE.HemisphereLight(0xf1fbff, 0x647986, 2.35));
  const key = new THREE.DirectionalLight(0xfff1df, 2.3);
  key.position.set(-3, 9, 5);
  scene.add(key);
  const fill = new THREE.DirectionalLight(0xb8efff, 1.25);
  fill.position.set(6, 4, -7);
  scene.add(fill);

  const grid = new THREE.GridHelper(38, 38, 0xb1cbd0, 0xc7dee1);
  grid.position.y = -.025;
  scene.add(grid);
  const pad = new THREE.Mesh(new THREE.BoxGeometry(11.3, .025, 4.64),
    new THREE.MeshLambertMaterial({color: 0xb7ccce}));
  pad.position.set(-.08, -.024, 0);
  scene.add(pad);

  const rig = buildPumpModel(scene);
  function marker(position, isFlow) {
    return {...position, coordinate: new THREE.Vector3(...position.point), isFlow, ...labels.get(position.id)};
  }
  const markers = [
    ...sensorPositions.map(position => marker(position, false)),
    ...flowPositions.map(position => marker(position, true)),
  ];
  const projected = new THREE.Vector3();
  const direction = new THREE.Vector3();
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  let width = 0;
  let height = 0;
  let showFlow = false;
  let application = "test";
  let speed = 0;
  let visible = true;
  let runStart = 0;
  let pendingFrame = 0;

  function placeLabels() {
    const scale = width < 510 ? .72 : 1;
    for (const marker of markers) {
      projected.copy(marker.coordinate).project(camera);
      const x = (projected.x + 1) * width / 2;
      const y = (1 - projected.y) * height / 2;
      marker.node.hidden = marker.isFlow !== showFlow || (marker.inView && marker.inView !== application)
        || projected.z > 1 || x < 0 || y < 0 || x > width || y > height;
      if (marker.node.hidden) continue;

      const margin = marker.isFlow ? 51 : 25;
      const [offsetX, offsetY] = (scale < 1 && marker.compactOffset) || marker.offset;
      const dx = THREE.MathUtils.clamp(x + offsetX * scale, margin, width - margin) - x;
      const dy = THREE.MathUtils.clamp(y + offsetY * scale, 64, height - 33) - y;
      marker.node.style.transform = `translate(${x}px, ${y}px)`;
      marker.line.style.width = `${Math.hypot(dx, dy)}px`;
      marker.line.style.transform = `rotate(${Math.atan2(dy, dx)}rad)`;
      marker.label.style.transform = `translate(${dx}px, ${dy}px) translate(-50%, -50%)`;
    }
  }

  function render() {
    if (width && height) renderer.render(scene, camera);
  }

  function drawView() {
    render();
    if (width && height) placeLabels();
  }

  function animate(now) {
    pendingFrame = 0;
    if (!speed || !visible || reducedMotion.matches) return;
    const seconds = Math.max(0, (now - runStart) / 1000) * speed;
    rig.animate(seconds, showFlow);
    render();
    scheduleMotion();
  }

  function scheduleMotion() {
    if (speed && visible && !reducedMotion.matches && !pendingFrame) {
      pendingFrame = requestAnimationFrame(animate);
    }
  }

  function resize() {
    width = viewport.clientWidth;
    height = viewport.clientHeight;
    if (!width || !height) return;
    camera.aspect = width / height;
    camera.zoom = Math.min(1.12, .35 + .47 * camera.aspect);
    camera.updateProjectionMatrix();
    renderer.setSize(width, height, false);
    drawView();
  }

  function frameModel() {
    if (showFlow) {
      const view = pumpApplications[application];
      controls.target.set(...view.target);
      camera.position.set(...view.camera);
    } else {
      controls.target.set(.12, 1.60, 0);
      camera.position.set(5.25, 5.58, 13.65);
    }
    controls.update();
    drawView();
  }

  controls.addEventListener("change", drawView);
  new ResizeObserver(resize).observe(viewport);
  new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    scheduleMotion();
  }).observe(viewport);
  reducedMotion.addEventListener("change", scheduleMotion);
  frameModel();
  resize();

  return {
    update(flow, selected, replaySpeed, newApplication) {
      const changedView = flow !== showFlow || (flow && newApplication !== application);
      const started = replaySpeed > 0 && !speed;
      showFlow = flow;
      application = newApplication;
      speed = replaySpeed;
      if (started) runStart = performance.now();
      rig.setView(flow, speed > 0, application);
      if (speed && (started || changedView)) {
        const seconds = reducedMotion.matches ? 0 : (performance.now() - runStart) / 1000 * speed;
        rig.animate(seconds, showFlow);
      }
      rig.selectSensor(flow ? null : selected);
      if (changedView) frameModel();
      else drawView();
      scheduleMotion();
    },
    rotate(radians) {
      direction.copy(camera.position).sub(controls.target).applyAxisAngle(camera.up, radians);
      camera.position.copy(controls.target).add(direction);
      controls.update();
    },
    zoom(factor) {
      direction.copy(camera.position).sub(controls.target);
      direction.setLength(THREE.MathUtils.clamp(direction.length() * factor, controls.minDistance, controls.maxDistance));
      camera.position.copy(controls.target).add(direction);
      controls.update();
    },
    reset: frameModel,
  };
}
