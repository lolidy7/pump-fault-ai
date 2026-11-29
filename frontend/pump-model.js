import * as THREE from "three";
import {coolerLabel, cropLabel} from "./pump-application-models.js";
import {buildWaterLoop, tankLabel} from "./pump-water-loop.js";

// X follows the shaft from the motor toward the pump intake. Y is up.
// Dimensions and relative positions are based on the NK and MG datasheets
// and the bearing positions shown in Fig. 4 of the project proposal.
const shaftY = 1.59;
const casingX = 3.02;
const outletZ = .47;
const axisX = new THREE.Vector3(1, 0, 0);

export const sensorPositions = [
  {id: "ch1", point: [-4.02, 1.86, .97], axis: [0, 0, 1], offset: [-20, -35]},
  {id: "ch2", point: [-1.38, 2.52, .11], axis: [0, 1, 0], offset: [-37, -43]},
  {id: "ch3", point: [-1.08, 1.93, .57], axis: [1, 0, 0], offset: [-15, 36]},
  {id: "ch4", point: [.72, 1.79, .55], axis: [0, 0, 1], offset: [31, 31]},
  {id: "ch5", point: [2.19, 2.14, .05], axis: [0, 1, 0], offset: [2, -41]},
];

export const flowPositions = [
  {id: "motor", point: [-3.35, 2.6, 0], offset: [0, -24], inView: "test"},
  {id: "drive", point: [-.36, 1.65, .25], offset: [0, 32], inView: "test"},
  {id: "impeller", point: [3.55, 2.10, .28], offset: [43, -25]},
  {id: "inlet", point: [5.03, shaftY, 0], offset: [19, 36]},
  {id: "outlet", point: [casingX, 4.59, -.50], offset: [-32, -22], inView: "test"},
  {id: "tank", point: tankLabel, offset: [27, -24], compactOffset: [20, -22]},
  {id: "crops", point: cropLabel, offset: [-33, -26], compactOffset: [-90, -62], inView: "irrigation"},
  {id: "sprinkler", point: [-1.49, 1.21, -4.73], offset: [5, -37], inView: "irrigation"},
  {id: "cooler", point: coolerLabel, offset: [-28, -26], compactOffset: [-63, -48], inView: "cooling"},
  {id: "cooling-return", point: [.28, .97, -6.02], offset: [18, -52], compactOffset: [18, -73], inView: "cooling"},
];

function metal(color, metalness = .23, roughness = .52) {
  return new THREE.MeshStandardMaterial({color, metalness, roughness});
}

function mesh(parent, geometry, material, x, y, z) {
  const shape = new THREE.Mesh(geometry, material);
  shape.position.set(x, y, z);
  parent.add(shape);
  return shape;
}

function block(parent, material, x, y, z, width, height, depth) {
  return mesh(parent, new THREE.BoxGeometry(width, height, depth), material, x, y, z);
}

function cylinder(parent, material, x, y, z, radius, length, alongX = true, options = {}) {
  const shape = mesh(parent, new THREE.CylinderGeometry(
    options.top ?? radius, radius, length, options.segments ?? 48, 1, options.open ?? false,
  ), material, x, y, z);
  if (alongX) shape.rotation.z = -Math.PI / 2;
  return shape;
}

function extrude(parent, outline, material, x, y, z, depth, bevel = 0) {
  const shape = mesh(parent, new THREE.ExtrudeGeometry(outline, {
    depth, bevelEnabled: !!bevel, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 2, curveSegments: 26,
  }), material, x, y, z);
  shape.rotation.y = Math.PI / 2;
  return shape;
}

function flange(parent, material, x, y, z, outer, inner, width, alongX = true) {
  const profile = new THREE.Shape();
  profile.absarc(0, 0, outer, 0, Math.PI * 2, false);
  const hole = new THREE.Path();
  hole.absarc(0, 0, inner, 0, Math.PI * 2, true);
  profile.holes.push(hole);
  const ring = extrude(parent, profile, material, x, y, z, width, .016);
  if (!alongX) ring.rotation.set(-Math.PI / 2, 0, 0);
  return ring;
}

function bolts(parent, material, x, y, z, radius, count, alongX = true) {
  for (let i = 0; i < count; i++) {
    const angle = Math.PI * 2 * i / count + Math.PI / 8;
    const side = Math.cos(angle) * radius;
    const up = Math.sin(angle) * radius;
    cylinder(parent, material, x + (alongX ? 0 : side), y + (alongX ? up : 0),
      z + (alongX ? side : up), .068, .09, alongX, {segments: 6});
  }
}

function buildMotor(parent, material, dark, edge, bolt) {
  const y = shaftY;
  cylinder(parent, dark, -4.39, y, 0, .96, .55, true, {top: 1.00});
  cylinder(parent, material, -2.76, y, 0, .88, 2.79);
  cylinder(parent, edge, -4.07, y, 0, 1.00, .16);
  cylinder(parent, edge, -1.32, y, 0, .96, .27, true, {top: .83});
  cylinder(parent, material, -1.13, y, 0, .70, .18, true, {top: .51});
  cylinder(parent, dark, -1.02, y, 0, .43, .09, true, {top: .34});
  bolts(parent, bolt, -1.18, y, 0, .78, 6);

  for (let i = 0; i < 24; i++) {
    const angle = Math.PI * 2 * i / 24;
    const fin = block(parent, material, -2.77, y + Math.cos(angle) * .92,
      Math.sin(angle) * .92, 2.46, .24, .051);
    fin.rotation.x = angle;
  }
  cylinder(parent, dark, -4.69, y, 0, .81, .08);
  for (const radius of [.37, .58, .76]) {
    const vent = mesh(parent, new THREE.TorusGeometry(radius, .019, 8, 48), edge, -4.744, y, 0);
    vent.rotation.y = Math.PI / 2;
  }
  for (let i = 0; i < 10; i++) {
    const angle = Math.PI * 2 * i / 10;
    const vent = block(parent, edge, -4.751, y + Math.cos(angle) * .50,
      Math.sin(angle) * .50, .023, .50, .027);
    vent.rotation.x = angle;
  }

  block(parent, dark, -3.08, 2.61, 0, 1.34, .15, 1.04);
  block(parent, material, -3.08, 2.87, 0, 1.25, .43, .96);
  block(parent, edge, -3.08, 3.12, 0, 1.31, .09, 1.02);
  for (const z of [-.70, .70]) {
    for (const x of [-3.80, -1.91]) {
      block(parent, material, x, .59, z, .63, .88, .39);
      block(parent, dark, x, .33, z, .80, .14, .53);
      cylinder(parent, bolt, x, .45, z + Math.sign(z) * .16, .080, .14, false, {segments: 6});
    }
  }
}

function buildPump(parent, material, dark, metalEdge, bolt) {
  const y = shaftY;
  cylinder(parent, dark, .63, y, 0, .47, .29, true, {top: .53});
  cylinder(parent, material, 1.17, y, 0, .53, .84, true, {top: .47});
  cylinder(parent, material, 1.97, y, 0, .47, .80, true, {top: .61});
  cylinder(parent, dark, 2.48, y, 0, .72, .29, true, {top: .79});
  block(parent, material, 2.21, .62, 0, .62, .94, .61);
  block(parent, dark, 2.23, .32, 0, .91, .15, 1.23);

  const volute = new THREE.Shape();
  volute.moveTo(-.49, 1.45);
  volute.bezierCurveTo(.58, 1.52, 1.32, .94, 1.30, .02);
  volute.bezierCurveTo(1.27, -.80, .74, -1.17, .02, -1.20);
  volute.bezierCurveTo(-.65, -1.20, -1.22, -.82, -1.27, -.09);
  volute.bezierCurveTo(-1.31, .52, -1.03, .87, -1.01, 1.26);
  volute.lineTo(-1.01, 1.67);
  volute.lineTo(-.10, 1.67);
  volute.lineTo(-.10, 1.45);
  volute.closePath();

  const cover = extrude(parent, volute, material, 2.64, y, 0, 1.06, .10);
  const pipes = [
    cylinder(parent, material, 4.08, y, 0, .52, .79, true, {open: true, top: .46}),
    cylinder(parent, material, casingX, 3.48, outletZ, .47, .65, false, {open: true, top: .38}),
  ];
  flange(parent, dark, 3.73, y, 0, .83, .42, .145);
  flange(parent, metalEdge, 4.48, y, 0, .72, .40, .16);
  flange(parent, dark, 4.646, y, 0, .60, .40, .043);
  bolts(parent, bolt, 4.657, y, 0, .585, 8);
  bolts(parent, bolt, 3.90, y, 0, .73, 8);
  flange(parent, metalEdge, casingX, 3.78, outletZ, .59, .34, .16, false);
  bolts(parent, bolt, casingX, 3.936, outletZ, .494, 8, false);
  for (const z of [-.69, .69]) {
    block(parent, material, 3.19, .44, z, .77, .34, .41);
    cylinder(parent, bolt, 3.23, .39, z, .083, .17, false, {segments: 6});
  }

  const impeller = new THREE.Group();
  impeller.position.set(3.52, y, 0);
  const brass = metal(0xe7ae56, .38, .44);
  cylinder(impeller, brass, -.12, 0, 0, .85, .13);
  cylinder(impeller, metalEdge, .10, 0, 0, .22, .38, true, {top: .16});
  for (let i = 0; i < 6; i++) {
    const blade = new THREE.Shape();
    blade.moveTo(.21, -.07);
    blade.bezierCurveTo(.43, -.14, .62, -.08, .82, .25);
    blade.lineTo(.77, .31);
    blade.bezierCurveTo(.55, .03, .38, -.02, .21, .02);
    blade.closePath();
    const vane = new THREE.Group();
    vane.rotation.x = i * Math.PI / 3;
    extrude(vane, blade, brass, -.05, 0, 0, .28, .015);
    impeller.add(vane);
  }
  parent.add(impeller);
  return {shell: [cover, ...pipes], impeller};
}

export function buildPumpModel(scene) {
  const base = metal(0x304c5e);
  const baseTop = metal(0x647f8d);
  const motor = metal(0x3d6a80);
  const motorDark = metal(0x2c495f);
  const motorEdge = metal(0x567e91);
  const pump = metal(0x218780);
  const pumpDark = metal(0x176561);
  const flangeMetal = metal(0x96b9bc, .45);
  const bolt = metal(0xc2d0cf, .48);
  const copper = metal(0xd9974c, .5);
  const parts = new THREE.Group();

  block(parts, base, -.10, .14, 0, 10.25, .28, 3.57);
  block(parts, baseTop, -.10, .285, 0, 10.14, .09, 3.43);
  for (const side of [-1, 1]) {
    block(parts, motorDark, -.13, .105, side * 1.82, 10.20, .17, .14);
    for (const x of [-4.79, -.40, 4.58]) {
      block(parts, base, x, .075, side * 1.86, .43, .14, .43);
      cylinder(parts, bolt, x, .18, side * 1.90, .062, .11, false, {segments: 6});
    }
  }

  buildMotor(parts, motor, motorDark, motorEdge, bolt);
  const rotor = new THREE.Group();
  rotor.position.set(-.25, shaftY, 0);
  cylinder(rotor, bolt, 0, 0, 0, .15, 1.64);
  cylinder(rotor, copper, 0, 0, 0, .30, .69);
  for (const x of [-.40, .40]) {
    cylinder(rotor, flangeMetal, x, 0, 0, .41, .135);
    for (let i = 0; i < 4; i++) {
      const angle = i * Math.PI / 2;
      cylinder(rotor, bolt, x + .084, Math.cos(angle) * .302, Math.sin(angle) * .302,
        .066, .09, true, {segments: 6});
    }
  }
  block(rotor, flangeMetal, 0, .30, 0, .64, .065, .068);
  parts.add(rotor);
  const {shell, impeller} = buildPump(parts, pump, pumpDark, flangeMetal, bolt);
  const waterLoop = buildWaterLoop(parts, {shaftY, casingX, outletZ});
  const ghost = new THREE.MeshStandardMaterial({color: 0x64bab6, transparent: true, opacity: .24,
    roughness: .7, depthWrite: false, side: THREE.DoubleSide});
  const instruments = new Map();
  sensorPositions.forEach(({id, point, axis}) => {
    const vector = new THREE.Vector3(...axis);
    const location = new THREE.Vector3(...point);
    const sensor = mesh(parts, new THREE.CylinderGeometry(.086, .12, .145, 24),
      metal(0xffbe65, .15), ...point);
    sensor.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), vector);
    const arrow = new THREE.ArrowHelper(vector, location.clone().addScaledVector(vector, .09), .63, 0xaf5010, .17, .135);
    arrow.visible = false;
    parts.add(arrow);
    instruments.set(id, {sensor, arrow});
  });

  scene.add(parts);
  return {
    setView(show, running, application) {
      shell.forEach(part => { part.material = show ? ghost : pump; });
      waterLoop.setView(show, running, application);
    },
    selectSensor(id) {
      for (const [key, {sensor, arrow}] of instruments) {
        arrow.visible = key === id;
        sensor.material.emissive.setHex(key === id ? 0xb04b00 : 0x000000);
      }
    },
    animate(seconds, showFlow) {
      rotor.setRotationFromAxisAngle(axisX, -seconds * 2.4);
      impeller.setRotationFromAxisAngle(axisX, -seconds * 2.4);
      if (showFlow) waterLoop.move(seconds * 2.4);
    },
  };
}
