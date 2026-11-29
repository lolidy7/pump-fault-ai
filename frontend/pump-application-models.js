import * as THREE from "three";

export const fieldZ = -4.73;
export const sprinklers = [[-4.92, 1.21, fieldZ], [-1.49, 1.21, fieldZ]];
const coolerX = -2.25;
const coolerZ = -4.30;
export const coolerIn = [coolerX + 1.82, 1.95, coolerZ + .23];
export const coolerOut = [coolerX - 1.82, .97, coolerZ -.17];
export const cropLabel = [-3.48, .57, -5.82];
export const coolerLabel = [coolerX, 2.43, coolerZ];

function material(color, metalness = 0) {
  return new THREE.MeshStandardMaterial({color, metalness, roughness: .63});
}

function mesh(parent, geometry, surface, x, y, z) {
  const part = new THREE.Mesh(geometry, surface);
  part.position.set(x, y, z);
  parent.add(part);
  return part;
}

function block(parent, surface, x, y, z, width, height, depth) {
  return mesh(parent, new THREE.BoxGeometry(width, height, depth), surface, x, y, z);
}

export function buildCropBeds(parent) {
  const earth = material(0x5b4531);
  const ridge = material(0x886646);
  const border = material(0x709458);
  const fieldX = -3.16;
  block(parent, border, fieldX, .04, fieldZ, 7.14, .12, 4.73);
  block(parent, earth, fieldX, .12, fieldZ, 6.77, .13, 4.39);

  const rows = 6;
  const plantCount = 12;
  const leavesPerPlant = 4;
  const foliage = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 8, 5), material(0xffffff),
    rows * plantCount * leavesPerPlant);
  const pivot = new THREE.Object3D();
  const greens = [0x397940, 0x529742, 0x82ac46].map(hex => new THREE.Color(hex));
  let leaf = 0;
  for (let row = 0; row < rows; row++) {
    const z = fieldZ + (row - (rows - 1) / 2) * .70;
    block(parent, ridge, fieldX, .20, z, 6.50, .10, .44);
    for (let col = 0; col < plantCount; col++) {
      const x = fieldX + (col - (plantCount - 1) / 2) * .52;
      for (let i = 0; i < leavesPerPlant; i++) {
        const angle = i * Math.PI / 2 + ((col + row) % 5) * .28;
        pivot.position.set(x + .10 * Math.cos(angle), .36 + (i % 2) * .035, z + .11 * Math.sin(angle));
        pivot.rotation.set(0, -angle, .48, "YXZ");
        pivot.scale.set(.19, .060, .069);
        pivot.updateMatrix();
        foliage.setMatrixAt(leaf, pivot.matrix);
        foliage.setColorAt(leaf++, greens[(col + row + i) % greens.length]);
      }
    }
  }
  parent.add(foliage);
}

export function buildSprinklers(parent, water) {
  const housing = material(0x3b5960, .26);
  const cap = material(0x69b4b1, .16);
  const spray = new THREE.LineBasicMaterial({color: 0x60c5e2, transparent: true, opacity: .42});
  const droplets = new THREE.InstancedMesh(new THREE.SphereGeometry(.040, 8, 6),
    new THREE.MeshBasicMaterial({color: 0x55d5f6}), sprinklers.length * 16);
  droplets.frustumCulled = false;
  droplets.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  water.add(droplets);

  const sprayHeight = .76;
  function jetPoint([x,y,z], angle, t, point) {
    const radius = t * 1.61;
    return point.set(x + radius * Math.cos(angle), y + Math.sin(t * Math.PI) * sprayHeight - t * .91,
      z + radius * Math.sin(angle));
  }

  const point = new THREE.Vector3();
  const matrix = new THREE.Matrix4();
  const fans = [];
  for (const origin of sprinklers) {
    const [x, y, z] = origin;
    mesh(parent, new THREE.CylinderGeometry(.13,.11,.18,16), cap, x, y, z);
    block(parent, housing, x, .22, z, .42, .15, .39);
    const jets = [];
    const points = [];
    for (let i = 0; i < 16; i++) {
      const angle = i * Math.PI / 8;
      jets.push(angle);
      if (i % 2) continue;
      for (let step = 0; step < 16; step++) {
        points.push(jetPoint(origin, angle, step / 16, point).clone(), jetPoint(origin, angle, (step+1) / 16, point).clone());
      }
    }
    const sprayLines = new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(points), spray);
    water.add(sprayLines);
    fans.push({origin, jets});
  }
  return distance => {
    let index = 0;
    for (const {origin, jets} of fans) {
      for (const angle of jets) {
        const t = (distance * .9 + index * .217) % 1;
        jetPoint(origin, angle, t, point);
        droplets.setMatrixAt(index++, matrix.makeTranslation(point.x, point.y, point.z));
      }
    }
    droplets.instanceMatrix.needsUpdate = true;
  };
}

export function buildEquipmentCooler(parent) {
  const frame = material(0x2d4d5b, .24);
  const cabinet = material(0x8aaeb0, .27);
  const trim = material(0x426775, .34);
  const grille = material(0x1d3e4c);
  block(parent, frame, coolerX, .14, coolerZ, 3.77, .27, 1.97);
  block(parent, cabinet, coolerX, 1.36, coolerZ, 3.37, 2.09, 1.58);
  block(parent, trim, coolerX, 2.45, coolerZ, 3.55, .14, 1.73);
  block(parent, trim, coolerX, 1.32, coolerZ + .79, 3.24, 1.83, .10);

  for (const dx of [-.78, .78]) {
    const x = coolerX + dx;
    const y = 1.39;
    const z = coolerZ + .891;
    const fanPanel = mesh(parent, new THREE.CylinderGeometry(.57,.57,.064,32), grille, x, y, z);
    fanPanel.rotation.x = Math.PI / 2;
    mesh(parent, new THREE.TorusGeometry(.57,.041,8,36), frame, x, y, z + .041);
    for (let i = 0; i < 7; i++) {
      const theta = i * Math.PI * 2 / 7 + .15;
      const blade = block(parent, cabinet, x + Math.cos(theta) * .24, y + Math.sin(theta) * .24,
        z + .047, .39, .105, .051);
      blade.rotation.z = theta + .51;
    }
    const hub = mesh(parent, new THREE.CylinderGeometry(.13,.13,.076,24), trim, x, y, z + .067);
    hub.rotation.x = Math.PI / 2;
  }
  for (const [x, y, z] of [coolerIn, coolerOut]) {
    const port = mesh(parent, new THREE.CylinderGeometry(.20,.20,.30,28), trim, x, y, z);
    port.rotation.z = Math.PI / 2;
  }
  for (let i = 0; i < 7; i++) {
    block(parent, grille, coolerX, .54 + .052 * i, coolerZ - .80, 2.66, .019, .033);
  }
}
