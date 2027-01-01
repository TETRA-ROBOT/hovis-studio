// 3D view of a robot described by a definition file (hovis_buddy/robots/<id>): draws the links from
// shape.json where core/robot-fk.js puts them. It knows no robot by name; a new robot needs no change here.
import * as THREE from '../../../../node_modules/three/build/three.module.js';
import { Stage3D } from '../stage3d.js';

const FK = globalThis.HovisRobotFk;

/**
 * Outside of a HerkuleX servo in its own frame (output axis +Z, body towards +X, origin at mid-thickness), mm.
 * Numbers from herkulex_robot_3d/source/all/kit.py (S1, S4, S6). x: [back, front], half width, half height, horn top, horn radius.
 */
const SERVO_SIZE = {
  '01': { x: [-9.8, 35.3], w: 12, d: 15.5, top: 18.1, horn: 9.5 },
  '04': { x: [-12.6, 43.4], w: 17.5, d: 18.6, top: 22.3, horn: 12.5 },
  '06': { x: [-12.6, 43.4], w: 17.5, d: 22.6, top: 26.3, horn: 12.5 },
};
const servoSize = (model) => SERVO_SIZE[/DRS-?(0[46])/.exec(String(model))?.[1] ?? '01'];

const ACCENT = 0x009d85;
const GHOST = 0x009d85;
const LIMIT = 0xe8590c;

const standard = (color, roughness = 0.62) => new THREE.MeshStandardMaterial({ color: new THREE.Color(color), roughness, metalness: 0.04 });

export class RobotView extends Stage3D {
  /** @param {HTMLElement} host */
  constructor(host) {
    super(host);
    /** Robot files are x forward, y left, z up; the stage is z to the viewer, x to the right, y up. */
    this.root = new THREE.Group();
    this.root.matrixAutoUpdate = false;
    this.root.matrix.set(0, 1, 0, 0, 0, 0, 1, 0, 1, 0, 0, 0, 0, 0, 0, 1);
    this.body = new THREE.Group();
    this.ghost = new THREE.Group();
    this.dialGroup = new THREE.Group();
    this.root.add(this.body, this.ghost, this.dialGroup);
    this.robotGroup.add(this.root);
    this.ghostMaterial = new THREE.MeshStandardMaterial({ color: GHOST, transparent: true, opacity: 0.28, depthWrite: false });
    this.def = null;
    this.angles = {};
    this.target = null;
    this.selected = null;
    /** @param {string | null} joint */
    this.onPick = (joint) => {};
  }

  pick(e) {
    this.onPick(this.hit(e, (o) => o.userData.link !== undefined)?.userData.joint ?? null);
  }

  /** @param {{ def: any, shape: any, meshes: Record<string, { positions: Float32Array, normals: Float32Array }> } | null} robot */
  setRobot(robot) {
    for (const g of [this.body, this.ghost, this.dialGroup]) this.empty(g);
    this.ghostMaterial = new THREE.MeshStandardMaterial({ color: GHOST, transparent: true, opacity: 0.28, depthWrite: false });
    this.links = new Map();
    this.ghostLinks = new Map();
    this.dial = null;
    this.selected = null;
    this.target = null;
    this.def = robot?.def ?? null;
    if (!robot) return;
    const jointOf = Object.fromEntries(robot.def.joints.map((j) => [j.child, j.name]));
    const geometry = new Map();
    for (const [link, shapes] of Object.entries(robot.shape?.links ?? {})) {
      const group = this.linkGroup(this.body, this.links, link);
      const shadow = this.linkGroup(this.ghost, this.ghostLinks, link);
      for (const shape of shapes) {
        for (const mesh of this.shapeMeshes(shape, robot.meshes ?? {}, geometry)) {
          mesh.userData = { link, joint: jointOf[link] ?? null };
          mesh.castShadow = mesh.receiveShadow = true;
          group.add(mesh);
          const twin = new THREE.Mesh(mesh.geometry, this.ghostMaterial);
          twin.matrixAutoUpdate = false;
          mesh.updateMatrix();
          twin.matrix.copy(mesh.matrix);
          shadow.add(twin);
        }
      }
    }
    this.setAngles({});
  }

  linkGroup(parent, map, link) {
    const group = new THREE.Group();
    group.matrixAutoUpdate = false;
    parent.add(group);
    map.set(link, group);
    return group;
  }

  /** @returns {THREE.Mesh[]} */
  shapeMeshes(shape, meshes, geometry) {
    const place = new THREE.Matrix4().fromArray(Array.from(FK.fromAtRpy(shape.at ?? [0, 0, 0], shape.rpy ?? [0, 0, 0])));
    const put = (g, material, local = new THREE.Matrix4()) => {
      const mesh = new THREE.Mesh(g, material);
      mesh.applyMatrix4(place.clone().multiply(local));
      return mesh;
    };
    const cylinder = (radius, length) => new THREE.CylinderGeometry(radius, radius, length, 40).rotateX(Math.PI / 2);
    switch (shape.type) {
      case 'mesh': {
        const data = meshes[shape.file];
        if (!data) return [];
        if (!geometry.has(shape.file)) {
          const g = new THREE.BufferGeometry();
          g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(data.positions), 3));
          g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(data.normals), 3));
          geometry.set(shape.file, g);
        }
        return [put(geometry.get(shape.file), standard(shape.color ?? '#d5dfe9'))];
      }
      case 'box': return [put(new THREE.BoxGeometry(...shape.size), standard(shape.color ?? '#d5dfe9'))];
      case 'cylinder': return [put(cylinder(shape.radius, shape.length), standard(shape.color ?? '#d5dfe9'))];
      case 'sphere': return [put(new THREE.SphereGeometry(shape.radius, 32, 20), standard(shape.color ?? '#d5dfe9'))];
      case 'servo': {
        const s = servoSize(shape.model);
        const at = (x, y, z) => new THREE.Matrix4().makeTranslation(x, y, z);
        const [x0, x1] = s.x;
        return [
          put(new THREE.BoxGeometry(x1 - x0, 2 * s.w, 2 * s.d), standard(shape.color ?? '#33363d', 0.5), at((x0 + x1) / 2, 0, 0)),
          put(cylinder(s.horn, s.top - s.d), standard('#d9dbe0', 0.4), at(0, 0, (s.top + s.d) / 2)),
        ];
      }
      default: return [];
    }
  }

  apply(map, deg) {
    const at = FK.linkTransforms(this.def, deg);
    for (const [link, group] of map) {
      if (!at[link]) continue;
      group.matrix.fromArray(Array.from(at[link]));
      group.matrixWorldNeedsUpdate = true;
    }
  }

  /** Where the robot is now. @param {Record<string, number>} deg joints not given are at 0 */
  setAngles(deg) {
    if (!this.def) return;
    this.angles = deg;
    this.apply(this.links, deg);
    this.showGhost();
    this.placeDial();
    this.invalidate();
  }

  /** Where it is going: a see-through twin, only while that differs. @param {Record<string, number> | null} deg */
  setTarget(deg) {
    this.target = deg;
    if (!this.def) return;
    this.showGhost();
    this.placeDial();
    this.invalidate();
  }

  showGhost() {
    const far = this.target && this.def.joints.some((j) => Math.abs((this.target[j.name] ?? 0) - (this.angles[j.name] ?? 0)) > 1.5);
    this.ghost.visible = Boolean(far);
    if (far) this.apply(this.ghostLinks, this.target);
  }

  /** Marks a joint: its part glows, and a dial shows how far it may turn. @param {string | null} joint */
  select(joint) {
    if (!this.def) return;
    this.selected = joint;
    const child = this.def.joints.find((j) => j.name === joint)?.child;
    for (const [link, group] of this.links) {
      for (const m of group.children) {
        m.material.emissive.setHex(link === child ? ACCENT : 0x000000);
        m.material.emissiveIntensity = 0.32;
      }
    }
    this.buildDial();
    this.placeDial();
    this.invalidate();
  }

  /** The dial lies in the plane the joint turns in; its needle starts at the middle of the moving part. */
  buildDial() {
    this.empty(this.dialGroup);
    this.dial = null;
    const joint = this.def.joints.find((j) => j.name === this.selected);
    if (!joint) return;
    const axis = new THREE.Vector3(...joint.axis).normalize();
    const part = new THREE.Box3();
    for (const m of this.links.get(joint.child)?.children ?? []) {
      m.geometry.computeBoundingBox();
      part.union(m.geometry.boundingBox.clone().applyMatrix4(m.matrix));
    }
    const u = part.isEmpty() ? new THREE.Vector3() : part.getCenter(new THREE.Vector3());
    u.addScaledVector(axis, -u.dot(axis));
    if (u.length() < 4) u.set(Math.abs(axis.x) < 0.9 ? 1 : 0, Math.abs(axis.x) < 0.9 ? 0 : 1, 0).addScaledVector(axis, -(Math.abs(axis.x) < 0.9 ? axis.x : axis.y));
    u.normalize();
    const v = new THREE.Vector3().crossVectors(axis, u);
    const reach = part.isEmpty() ? 60 : part.getSize(new THREE.Vector3()).length() * 0.7;
    const r = Math.max(38, Math.min(90, reach));
    const basis = new THREE.Matrix4().makeBasis(u, v, axis);
    const [min, max] = joint.limit;
    const rad = (deg) => (deg * Math.PI) / 180;
    const flat = (color, opacity) => new THREE.MeshBasicMaterial({ color, transparent: true, opacity, side: THREE.DoubleSide, depthTest: false, depthWrite: false });
    const add = (g, material, order) => {
      const mesh = new THREE.Mesh(g.applyMatrix4(basis), material);
      mesh.renderOrder = order;
      this.dialGroup.add(mesh);
      return mesh;
    };
    add(new THREE.CircleGeometry(r, 72, rad(min), rad(max - min)), flat(ACCENT, 0.13), 10);
    add(new THREE.RingGeometry(r - 1.6, r, 72, 1, rad(min), rad(max - min)), flat(ACCENT, 0.9), 11);
    for (const end of [min, max]) {
      const stop = new THREE.PlaneGeometry(9, 2.4).translate(r - 0.5, 0, 0).rotateZ(rad(end));
      add(stop, flat(LIMIT, 1), 12);
    }
    const needle = (color, opacity, order) => {
      const g = new THREE.Group();
      g.matrixAutoUpdate = false;
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(r, 2.6).translate(r / 2, 0, 0).applyMatrix4(basis), flat(color, opacity));
      mesh.renderOrder = order;
      g.add(mesh);
      this.dialGroup.add(g);
      return g;
    };
    this.dial = { joint: joint.name, axis, goal: needle(GHOST, 0.55, 13), now: needle(ACCENT, 1, 14) };
  }

  placeDial() {
    this.dialGroup.visible = Boolean(this.dial);
    if (!this.dial) return;
    const frame = FK.jointFrames(this.def, this.angles)[this.dial.joint];
    this.dialGroup.matrixAutoUpdate = false;
    this.dialGroup.matrix.fromArray(Array.from(frame.matrix));
    this.dialGroup.matrixWorldNeedsUpdate = true;
    const turn = (group, deg) => {
      group.matrix.makeRotationAxis(this.dial.axis, (deg * Math.PI) / 180);
      group.matrixWorldNeedsUpdate = true;
    };
    const now = this.angles[this.dial.joint] ?? 0;
    const goal = this.target?.[this.dial.joint] ?? now;
    turn(this.dial.now, now);
    turn(this.dial.goal, goal);
    this.dial.goal.visible = Math.abs(goal - now) > 0.5;
  }

  /** Puts the floor under the robot and the camera on it, wide enough for every given pose. @param {Record<string, number>[]} poses */
  frame(poses = []) {
    if (!this.def) return;
    const now = this.angles;
    const box = new THREE.Box3();
    this.root.updateMatrixWorld(true);
    const feet = new THREE.Box3().setFromObject(this.body).min.y;
    for (const p of [now, ...poses]) {
      this.apply(this.links, p);
      this.root.updateMatrixWorld(true);
      box.union(new THREE.Box3().setFromObject(this.body));
    }
    this.setAngles(now);
    if (box.isEmpty()) return;
    // A fixed robot stands on its base; its arm may reach below that in some poses.
    this.frameBox(box, { floor: feet, zoom: 2.15, theta: 0.62, phi: 1.22 });
  }
}
