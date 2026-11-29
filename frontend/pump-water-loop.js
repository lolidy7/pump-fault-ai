import * as THREE from "three";
import {buildCropBeds, buildEquipmentCooler, buildSprinklers, coolerIn, coolerOut, fieldZ, sprinklers} from "./pump-application-models.js";

const tankX = 3.08;
const tankZ = -3.65;
const tankTop = 2.48;
const tankWidth = 3.04;
const tankDepth = 2.30;
const waterLevel = 2.06;
export const tankLabel = [tankX + .82, tankTop - .12, tankZ - .66];

function block(parent, material, width, height, depth, x, y, z) {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(width, height, depth), material);
  mesh.position.set(x, y, z);
  parent.add(mesh);
  return mesh;
}

function pipePath(coordinates) {
  const points = coordinates.map(point => new THREE.Vector3(...point));
  const path = new THREE.CurvePath();
  let previous = points[0];
  for (let index = 1; index < points.length - 1; index++) {
    const corner = points[index];
    const incoming = points[index - 1].clone().sub(corner);
    const outgoing = points[index + 1].clone().sub(corner);
    const bend = Math.min(.38, incoming.length() / 2, outgoing.length() / 2);
    const start = corner.clone().add(incoming.setLength(bend));
    const end = corner.clone().add(outgoing.setLength(bend));
    path.add(new THREE.LineCurve3(previous, start));
    path.add(new THREE.QuadraticBezierCurve3(start, corner, end));
    previous = end;
  }
  path.add(new THREE.LineCurve3(previous, points.at(-1)));
  return path;
}

function tube(parent, path, radius, material) {
  const mesh = new THREE.Mesh(new THREE.TubeGeometry(path, 100, radius, 14, false), material);
  parent.add(mesh);
}

function reservoir(parent, water) {
  const steel = new THREE.MeshStandardMaterial({color: 0x587983, metalness: .25, roughness: .6});
  const trim = new THREE.MeshStandardMaterial({color: 0x294957, metalness: .2, roughness: .55});
  const tankBottom = .20;
  const tankHeight = tankTop - tankBottom;
  const centerY = tankBottom + tankHeight / 2;
  const wall = .16;
  block(parent, trim, tankWidth + .36, .19, tankDepth + .32, tankX, .105, tankZ);
  block(parent, steel, tankWidth, .18, tankDepth, tankX, tankBottom + .06, tankZ);
  for (const side of [-1, 1]) {
    const x = tankX + side * (tankWidth - wall) / 2;
    const z = tankZ + side * (tankDepth - wall) / 2;
    block(parent, steel, tankWidth, tankHeight, wall, tankX, centerY, z);
    block(parent, steel, wall, tankHeight, tankDepth, x, centerY, tankZ);
    block(parent, trim, tankWidth + .10, .16, wall + .12, tankX, tankTop, z);
    block(parent, trim, wall + .12, .16, tankDepth + .10, x, tankTop, tankZ);
    for (const corner of [-1, 1]) {
      block(parent, trim, .18, tankHeight + .08, .18, x, centerY, tankZ + corner * tankDepth / 2);
    }
    block(parent, trim, tankWidth + .06, .065, .10, tankX, 1.22, z);
  }
  const surface = new THREE.MeshStandardMaterial({color: 0x238bb6, metalness: .08, roughness: .27});
  block(water, surface, tankWidth - wall * 2, .04, tankDepth - wall * 2, tankX, waterLevel, tankZ);
}

export function buildWaterLoop(parent, {shaftY, casingX, outletZ}) {
  const environment = new THREE.Group();
  const water = new THREE.Group();
  const pipeMaterial = new THREE.MeshStandardMaterial({color: 0x2b839b, metalness: .18,
    roughness: .55, transparent: true, opacity: .36, depthWrite: false});
  const stream = new THREE.MeshBasicMaterial({color: 0x04a6dc});
  const particle = new THREE.MeshBasicMaterial({color: 0x1563ac});
  const beadGeometry = new THREE.SphereGeometry(.07, 12, 8);
  const point = new THREE.Vector3();
  const matrix = new THREE.Matrix4();

  function track(group, path, arrowAt = .49) {
    tube(group, path, .030, stream);
    const length = path.getLength();
    const count = Math.max(4, Math.round(length * 2.25));
    const beads = new THREE.InstancedMesh(beadGeometry, particle, count);
    beads.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    beads.frustumCulled = false;
    group.add(beads);
    group.add(new THREE.ArrowHelper(path.getTangentAt(arrowAt), path.getPointAt(arrowAt), .38, 0x0675ad, .22, .16));
    return distance => {
      for (let index = 0; index < count; index++) {
        path.getPointAt((index / count + distance / length) % 1, point);
        beads.setMatrixAt(index, matrix.makeTranslation(point.x, point.y, point.z));
      }
      beads.instanceMatrix.needsUpdate = true;
    };
  }

  function application(segments, addEquipment) {
    const equipment = new THREE.Group();
    const flowing = new THREE.Group();
    const motions = segments.map(({points, radius = .20, arrowAt}) => {
      const route = pipePath(points);
      tube(equipment, route, radius, pipeMaterial);
      return track(flowing, route, arrowAt);
    });
    const extraMotion = addEquipment?.(equipment, flowing);
    if (extraMotion) motions.push(extraMotion);
    environment.add(equipment);
    water.add(flowing);
    return {equipment, flowing, motions};
  }

  const supply = pipePath([
    [tankX + tankWidth / 2 - .06, shaftY, tankZ], [5.69, shaftY, tankZ],
    [5.69, shaftY, 0], [4.68, shaftY, 0],
  ]);
  const pump = new THREE.CatmullRomCurve3([
    [4.69, shaftY, 0], [4.08, shaftY, 0], [3.54, shaftY, 0],
    [3.28, 1.99, .36], [casingX, 2.69, outletZ], [casingX, 3.90, outletZ],
  ].map(point => new THREE.Vector3(...point)));
  tube(environment, supply, .24, pipeMaterial);
  reservoir(environment, water);

  const support = new THREE.MeshStandardMaterial({color: 0x4e6c76, roughness: .65});
  block(environment, support, .60, .12, .66, 5.69, .07, -1.65);
  block(environment, support, .10, 1.35, .12, 5.69, .72, -1.65);
  block(environment, support, .62, .09, .18, 5.69, 1.39, -1.65);

  const commonMotions = [track(water, supply), track(water, pump, .65)];
  const discharge = [casingX, 3.90, outletZ];
  const returnToTank = [casingX, waterLevel, tankZ - .26];
  const fieldPipeY = .33;
  const variants = {
    test: application([{points: [discharge, [casingX, 4.60, outletZ],
      [casingX, 4.60, tankZ - .26], returnToTank]}]),
    irrigation: application([
      {points: [discharge, [casingX, 4.43, outletZ], [casingX, 4.43, -1.59],
        [casingX, fieldPipeY, -1.59], [casingX, fieldPipeY, fieldZ],
        [sprinklers[0][0], fieldPipeY, fieldZ]], arrowAt: .72},
      ...sprinklers.map(([x, y, z]) => ({points: [[x, fieldPipeY, z], [x, y, z]], radius: .082})),
    ], (equipment, flowing) => {
      buildCropBeds(equipment);
      return buildSprinklers(equipment, flowing);
    }),
    cooling: application([
      {points: [discharge, [casingX, 4.47, outletZ], [casingX, 4.47, coolerIn[2]],
        [casingX, coolerIn[1], coolerIn[2]], coolerIn], arrowAt: .77},
      {points: [coolerOut, [coolerOut[0] - .62, coolerOut[1], coolerOut[2]],
        [coolerOut[0] - .62, coolerOut[1], -6.02], [casingX, coolerOut[1], -6.02],
        [casingX, 2.74, -6.02], [casingX, 2.74, returnToTank[2]], returnToTank], radius: .15},
    ], buildEquipmentCooler),
  };

  const ripple = new THREE.Mesh(new THREE.RingGeometry(.3, .323, 36),
    new THREE.MeshBasicMaterial({color: 0xace8f4, transparent: true, opacity: .7, side: THREE.DoubleSide}));
  ripple.rotation.x = -Math.PI / 2;
  ripple.position.set(casingX, waterLevel + .028, tankZ - .26);
  water.add(ripple);
  environment.visible = false;
  water.visible = false;
  parent.add(environment, water);
  let current = variants.test;

  return {
    setView(showEnvironment, running, applicationName) {
      current = variants[applicationName];
      environment.visible = showEnvironment;
      water.visible = showEnvironment && running;
      for (const variant of Object.values(variants)) {
        variant.equipment.visible = variant === current;
        variant.flowing.visible = variant === current;
      }
      ripple.visible = applicationName !== "irrigation";
    },
    move(distance) {
      commonMotions.forEach(move => move(distance));
      current.motions.forEach(move => move(distance));
      const wave = (distance * .6) % 1;
      ripple.scale.setScalar(.65 + 1.8 * wave);
      ripple.material.opacity = .72 * (1 - wave);
    },
  };
}
