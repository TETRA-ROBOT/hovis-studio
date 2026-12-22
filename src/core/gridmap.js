// @ts-check
'use strict';
/**
 * Drawing a ROS map: nav_msgs/OccupancyGrid to pixels, and world (metres) to map pixels. Row 0 of
 * the grid is the bottom of the map (smallest y), so pictures are flipped to put +y at the top.
 * Runs in the page (globalThis.HovisGridMap) and in tests (require).
 */

const COLORS = Object.freeze({
  unknown: [226, 231, 240],
  free: [255, 255, 255],
  occupied: [31, 42, 68],
});

/**
 * @param {number} width @param {number} height @param {ArrayLike<number>} data -1 unknown, 0..100
 * @returns {Uint8ClampedArray} RGBA, top row first
 */
function gridToRgba(width, height, data) {
  const out = new Uint8ClampedArray(width * height * 4);
  for (let row = 0; row < height; row += 1) {
    const src = (height - 1 - row) * width;
    for (let col = 0; col < width; col += 1) {
      const v = data[src + col];
      let c;
      if (v == null || v < 0) c = COLORS.unknown;
      else if (v >= 65) c = COLORS.occupied;
      else if (v <= 25) c = COLORS.free;
      else {
        // in between: shade from white to ink
        const t = (v - 25) / 40;
        c = COLORS.free.map((f, i) => Math.round(f + (COLORS.occupied[i] - f) * t));
      }
      const o = (row * width + col) * 4;
      out[o] = c[0];
      out[o + 1] = c[1];
      out[o + 2] = c[2];
      out[o + 3] = 255;
    }
  }
  return out;
}

/**
 * Map pixel (column from the left, row from the top, both fractional) of a world point.
 * @param {{ width: number, height: number, resolution: number, origin: { x: number, y: number } }} info
 * @param {number} x @param {number} y @returns {[number, number]}
 */
function worldToPixel(info, x, y) {
  return [(x - info.origin.x) / info.resolution, info.height - (y - info.origin.y) / info.resolution];
}

/**
 * @param {{ width: number, height: number, resolution: number, origin: { x: number, y: number } }} info
 * @param {number} col @param {number} row @returns {[number, number]}
 */
function pixelToWorld(info, col, row) {
  return [info.origin.x + col * info.resolution, info.origin.y + (info.height - row) * info.resolution];
}

/**
 * Laser hits in the world frame, for a laser at the robot's pose (x, y, yaw).
 * @param {{ angle_min: number, angle_increment: number, range_min: number, range_max: number, ranges: (number | null)[] }} scan
 * @param {{ x: number, y: number, yaw: number }} pose
 * @param {number} [every] keep one hit in this many
 * @returns {[number, number][]}
 */
function scanToWorld(scan, pose, every = 1) {
  const out = [];
  const ranges = scan.ranges || [];
  for (let i = 0; i < ranges.length; i += Math.max(1, every)) {
    const r = ranges[i];
    if (r == null || !Number.isFinite(r) || r < scan.range_min || r > scan.range_max) continue;
    const a = pose.yaw + scan.angle_min + i * scan.angle_increment;
    out.push([pose.x + r * Math.cos(a), pose.y + r * Math.sin(a)]);
  }
  return out;
}

/** Yaw (radians) of a geometry_msgs quaternion. @param {{ x: number, y: number, z: number, w: number }} q */
function yawOf(q) {
  return Math.atan2(2 * (q.w * q.z + q.x * q.y), 1 - 2 * (q.y * q.y + q.z * q.z));
}

const HovisGridMap = { COLORS, gridToRgba, worldToPixel, pixelToWorld, scanToWorld, yawOf };
if (typeof module !== 'undefined') module.exports = HovisGridMap;
else globalThis.HovisGridMap = HovisGridMap;
