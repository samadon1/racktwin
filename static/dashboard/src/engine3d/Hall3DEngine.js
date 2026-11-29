// Pure WebGL2 3D Data-Center Digital Twin Engine for RackTwin
// Zero external dependencies — standard ES module with clean 2D Canvas fallback.

const CABINET_SPECS = [
  // Back Infrastructure Row (z = -3.8)
  { id: 'PDU-A', kind: 'pdu', x: -4.6, z: -3.8, w: 1.24, h: 2.12, d: 1.06, zone: 'ZONE-A' },
  { id: 'PDU-B', kind: 'pdu', x: -2.3, z: -3.8, w: 1.24, h: 2.12, d: 1.06, zone: 'ZONE-B' },
  { id: 'CRAC-01', kind: 'cdu', x: 0.2, z: -3.8, w: 1.32, h: 2.40, d: 1.14, zone: 'ZONE-A' },
  { id: 'CRAC-02', kind: 'cdu', x: 2.5, z: -3.8, w: 1.32, h: 2.40, d: 1.14, zone: 'ZONE-B' },
  { id: 'CRAC-03', kind: 'cdu', x: 4.8, z: -3.8, w: 1.32, h: 2.40, d: 1.14, zone: 'ZONE-B' },
  // Zone A Compute Aisle (H200 Inference)
  { id: 'RACK-A1', kind: 'rack', x: -4.1, z: 0.6, w: 1.12, h: 2.16, d: 1.16, zone: 'ZONE-A', uCount: 9 },
  { id: 'RACK-A2', kind: 'rack', x: -1.9, z: 0.6, w: 1.12, h: 2.16, d: 1.16, zone: 'ZONE-A', uCount: 9 },
  { id: 'RACK-A3', kind: 'rack', x: -4.1, z: 3.0, w: 1.12, h: 2.16, d: 1.16, zone: 'ZONE-A', uCount: 8 },
  { id: 'RACK-A4', kind: 'rack', x: -1.9, z: 3.0, w: 1.12, h: 2.16, d: 1.16, zone: 'ZONE-A', uCount: 8 },
  // Zone B Compute Aisle (GB200 NVL Training)
  { id: 'RACK-B1', kind: 'rack', x: 1.9, z: 0.6, w: 1.14, h: 2.28, d: 1.18, zone: 'ZONE-B', uCount: 11 },
  { id: 'RACK-B2', kind: 'rack', x: 4.1, z: 0.6, w: 1.14, h: 2.28, d: 1.18, zone: 'ZONE-B', uCount: 11 },
  { id: 'RACK-B3', kind: 'rack', x: 1.9, z: 3.0, w: 1.14, h: 2.28, d: 1.18, zone: 'ZONE-B', uCount: 11 },
  { id: 'RACK-B4', kind: 'rack', x: 4.1, z: 3.0, w: 1.14, h: 2.28, d: 1.18, zone: 'ZONE-B', uCount: 11 },
];

const CAMERA_PRESETS = {
  overview: { target: [0.1, 0.55, -0.3], yaw: 0.785, pitch: 0.61, distance: 19.5 },
  'zone-b': { target: [2.95, 0.88, 1.72], yaw: -0.38, pitch: 0.52, distance: 9.2 },
  'crac-02': { target: [2.45, 1.05, -3.15], yaw: -0.26, pitch: 0.46, distance: 8.4 },
  top: { target: [0.1, 0.15, -0.28], yaw: 0.0, pitch: 1.45, distance: 18.2 },
  'zone-a': { target: [-2.95, 0.85, 1.72], yaw: 0.38, pitch: 0.52, distance: 9.2 },
};

// ---------------------------------------------------------------------------
// Minimal Fast 4x4 Matrix & Vector Math (Column-Major Float32Array)
// ---------------------------------------------------------------------------
function mat4Identity(out = new Float32Array(16)) {
  out.fill(0);
  out[0] = 1;
  out[5] = 1;
  out[10] = 1;
  out[15] = 1;
  return out;
}

function mat4Perspective(out, fovyRad, aspect, near, far) {
  const f = 1.0 / Math.tan(fovyRad * 0.5);
  out.fill(0);
  out[0] = f / aspect;
  out[5] = f;
  out[10] = (far + near) / (near - far);
  out[11] = -1;
  out[14] = (2 * far * near) / (near - far);
  return out;
}

function mat4LookAt(out, eye, center, up) {
  let zx = eye[0] - center[0];
  let zy = eye[1] - center[1];
  let zz = eye[2] - center[2];
  let len = Math.hypot(zx, zy, zz) || 1;
  zx /= len;
  zy /= len;
  zz /= len;

  let xx = up[1] * zz - up[2] * zy;
  let xy = up[2] * zx - up[0] * zz;
  let xz = up[0] * zy - up[1] * zx;
  len = Math.hypot(xx, xy, xz);
  if (len < 1e-5) {
    xx = 1;
    xy = 0;
    xz = 0;
  } else {
    xx /= len;
    xy /= len;
    xz /= len;
  }

  const yx = zy * xz - zz * xy;
  const yy = zz * xx - zx * xz;
  const yz = zx * xy - zy * xx;

  out[0] = xx;
  out[1] = yx;
  out[2] = zx;
  out[3] = 0;
  out[4] = xy;
  out[5] = yy;
  out[6] = zy;
  out[7] = 0;
  out[8] = xz;
  out[9] = yz;
  out[10] = zz;
  out[11] = 0;
  out[12] = -(xx * eye[0] + xy * eye[1] + xz * eye[2]);
  out[13] = -(yx * eye[0] + yy * eye[1] + yz * eye[2]);
  out[14] = -(zx * eye[0] + zy * eye[1] + zz * eye[2]);
  out[15] = 1;
  return out;
}

function mat4Multiply(out, a, b) {
  const a00 = a[0], a01 = a[1], a02 = a[2], a03 = a[3];
  const a10 = a[4], a11 = a[5], a12 = a[6], a13 = a[7];
  const a20 = a[8], a21 = a[9], a22 = a[10], a23 = a[11];
  const a30 = a[12], a31 = a[13], a32 = a[14], a33 = a[15];

  for (let i = 0; i < 4; i++) {
    const idx = i * 4;
    const b0 = b[idx], b1 = b[idx + 1], b2 = b[idx + 2], b3 = b[idx + 3];
    out[idx]     = b0 * a00 + b1 * a10 + b2 * a20 + b3 * a30;
    out[idx + 1] = b0 * a01 + b1 * a11 + b2 * a21 + b3 * a31;
    out[idx + 2] = b0 * a02 + b1 * a12 + b2 * a22 + b3 * a32;
    out[idx + 3] = b0 * a03 + b1 * a13 + b2 * a23 + b3 * a33;
  }
  return out;
}

function mat4TranslateRotateY(out, tx, ty, tz, angleRad) {
  const c = Math.cos(angleRad);
  const s = Math.sin(angleRad);
  out[0] = c;   out[1] = 0; out[2] = -s;  out[3] = 0;
  out[4] = 0;   out[5] = 1; out[6] = 0;   out[7] = 0;
  out[8] = s;   out[9] = 0; out[10] = c;  out[11] = 0;
  out[12] = tx; out[13] = ty; out[14] = tz; out[15] = 1;
  return out;
}

function mat4Invert(out, m) {
  const a00 = m[0], a01 = m[1], a02 = m[2], a03 = m[3];
  const a10 = m[4], a11 = m[5], a12 = m[6], a13 = m[7];
  const a20 = m[8], a21 = m[9], a22 = m[10], a23 = m[11];
  const a30 = m[12], a31 = m[13], a32 = m[14], a33 = m[15];

  const b00 = a00 * a11 - a01 * a10;
  const b01 = a00 * a12 - a02 * a10;
  const b02 = a00 * a13 - a03 * a10;
  const b03 = a01 * a12 - a02 * a11;
  const b04 = a01 * a13 - a03 * a11;
  const b05 = a02 * a13 - a03 * a12;
  const b06 = a20 * a31 - a21 * a30;
  const b07 = a20 * a32 - a22 * a30;
  const b08 = a20 * a33 - a23 * a30;
  const b09 = a21 * a32 - a22 * a31;
  const b10 = a21 * a33 - a23 * a31;
  const b11 = a22 * a33 - a23 * a32;

  let det = b00 * b11 - b01 * b10 + b02 * b09 + b03 * b08 - b04 * b07 + b05 * b06;
  if (!det) return null;
  det = 1.0 / det;

  out[0] = (a11 * b11 - a12 * b10 + a13 * b09) * det;
  out[1] = (a02 * b10 - a01 * b11 - a03 * b09) * det;
  out[2] = (a31 * b05 - a32 * b04 + a33 * b03) * det;
  out[3] = (a22 * b04 - a21 * b05 - a23 * b03) * det;
  out[4] = (a12 * b08 - a10 * b11 - a13 * b07) * det;
  out[5] = (a00 * b11 - a02 * b08 + a03 * b07) * det;
  out[6] = (a32 * b02 - a30 * b05 - a33 * b01) * det;
  out[7] = (a20 * b05 - a22 * b02 + a23 * b01) * det;
  out[8] = (a10 * b10 - a11 * b08 + a13 * b06) * det;
  out[9] = (a01 * b08 - a00 * b10 - a03 * b06) * det;
  out[10] = (a30 * b04 - a31 * b02 + a33 * b00) * det;
  out[11] = (a21 * b02 - a20 * b04 - a23 * b00) * det;
  out[12] = (a11 * b07 - a10 * b09 - a12 * b06) * det;
  out[13] = (a00 * b09 - a01 * b07 + a02 * b06) * det;
  out[14] = (a31 * b01 - a30 * b03 - a32 * b00) * det;
  out[15] = (a20 * b03 - a21 * b01 + a22 * b00) * det;
  return out;
}

function clamp(v, min, max) {
  return v < min ? min : v > max ? max : v;
}

function mix(a, b, t) {
  return a + (b - a) * t;
}

function mixColor(c1, c2, t) {
  const k = clamp(t, 0, 1);
  return [
    c1[0] + (c2[0] - c1[0]) * k,
    c1[1] + (c2[1] - c1[1]) * k,
    c1[2] + (c2[2] - c1[2]) * k,
  ];
}

// Apple-refined scientific thermal colormap (sapphire -> sky -> mint -> warm gold -> luminous coral)
function tempToFlirRgb(tempC) {
  const stops = [
    [20.0, [0.30, 0.46, 0.84]],
    [22.5, [0.16, 0.52, 0.86]],
    [24.8, [0.22, 0.78, 0.68]],
    [27.8, [0.98, 0.74, 0.22]],
    [30.2, [1.00, 0.48, 0.20]],
    [32.6, [1.00, 0.27, 0.23]],
    [35.2, [1.00, 0.72, 0.70]],
  ];
  if (tempC <= stops[0][0]) return stops[0][1];
  for (let i = 0; i < stops.length - 1; i++) {
    const [t0, c0] = stops[i];
    const [t1, c1] = stops[i + 1];
    if (tempC <= t1) {
      return mixColor(c0, c1, (tempC - t0) / (t1 - t0));
    }
  }
  return stops[stops.length - 1][1];
}

// Ray vs AABB slab intersection
function intersectRayAABB(ro, rd, minB, maxB) {
  let tmin = -Infinity;
  let tmax = Infinity;
  for (let i = 0; i < 3; i++) {
    const invD = 1.0 / (Math.abs(rd[i]) < 1e-7 ? (rd[i] >= 0 ? 1e-7 : -1e-7) : rd[i]);
    let t0 = (minB[i] - ro[i]) * invD;
    let t1 = (maxB[i] - ro[i]) * invD;
    if (t0 > t1) {
      const tmp = t0;
      t0 = t1;
      t1 = tmp;
    }
    if (t0 > tmin) tmin = t0;
    if (t1 < tmax) tmax = t1;
    if (tmax < tmin) return null;
  }
  return tmax >= 0 ? (tmin >= 0 ? tmin : tmax) : null;
}

// ---------------------------------------------------------------------------
// Geometry Builder (16 floats per vertex: pos3, norm3, uv2, col4, emis4)
// ---------------------------------------------------------------------------
class MeshBuilder {
  constructor() {
    this.verts = [];
  }

  pushVert(px, py, pz, nx, ny, nz, u, v, r, g, b, a, er, eg, eb, ew) {
    this.verts.push(px, py, pz, nx, ny, nz, u, v, r, g, b, a, er, eg, eb, ew);
  }

  pushQuad(p0, p1, p2, p3, n, uv0, uv1, uv2, uv3, col, emis) {
    const [r, g, b, a] = col;
    const [er, eg, eb, ew] = emis;
    const [nx, ny, nz] = n;
    this.pushVert(p0[0], p0[1], p0[2], nx, ny, nz, uv0[0], uv0[1], r, g, b, a, er, eg, eb, ew);
    this.pushVert(p1[0], p1[1], p1[2], nx, ny, nz, uv1[0], uv1[1], r, g, b, a, er, eg, eb, ew);
    this.pushVert(p2[0], p2[1], p2[2], nx, ny, nz, uv2[0], uv2[1], r, g, b, a, er, eg, eb, ew);

    this.pushVert(p0[0], p0[1], p0[2], nx, ny, nz, uv0[0], uv0[1], r, g, b, a, er, eg, eb, ew);
    this.pushVert(p2[0], p2[1], p2[2], nx, ny, nz, uv2[0], uv2[1], r, g, b, a, er, eg, eb, ew);
    this.pushVert(p3[0], p3[1], p3[2], nx, ny, nz, uv3[0], uv3[1], r, g, b, a, er, eg, eb, ew);
  }

  // Axis-aligned box centered at (cx, cy, cz) with full dimensions (w, h, d)
  addBox(cx, cy, cz, w, h, d, col, emis = [0, 0, 0, 0.85], skipBottom = true) {
    const hx = w * 0.5;
    const hy = h * 0.5;
    const hz = d * 0.5;
    const x0 = cx - hx, x1 = cx + hx;
    const y0 = cy - hy, y1 = cy + hy;
    const z0 = cz - hz, z1 = cz + hz;
    const c = col.length === 4 ? col : [col[0], col[1], col[2], 1.0];
    const e = emis.length === 4 ? emis : [emis[0], emis[1], emis[2], 0.85];

    // +Z Front
    this.pushQuad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], [0, 0, 1], [0, 0], [1, 0], [1, 1], [0, 1], c, e);
    // -Z Back
    this.pushQuad([x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], [0, 0, -1], [0, 0], [1, 0], [1, 1], [0, 1], c, e);
    // +X Right
    this.pushQuad([x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [1, 0, 0], [0, 0], [1, 0], [1, 1], [0, 1], c, e);
    // -X Left
    this.pushQuad([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], [-1, 0, 0], [0, 0], [1, 0], [1, 1], [0, 1], c, e);
    // +Y Top
    this.pushQuad([x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0], [0, 1, 0], [0, 0], [1, 0], [1, 1], [0, 1], c, e);
    // -Y Bottom
    if (!skipBottom) {
      this.pushQuad([x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1], [0, -1, 0], [0, 0], [1, 0], [1, 1], [0, 1], c, e);
    }
  }

  // Oriented 3D conduit/pipe box from pA to pB with cumulative flow distance [d0..d1]
  addPipeSegment(pA, pB, radius, col, pulseCol, flowKind, distStart = 0) {
    const dx = pB[0] - pA[0];
    const dy = pB[1] - pA[1];
    const dz = pB[2] - pA[2];
    const len = Math.hypot(dx, dy, dz);
    if (len < 1e-4) return distStart;

    const dir = [dx / len, dy / len, dz / len];
    // Choose orthogonal basis vectors uVec, vVec of length `radius`
    let ref = Math.abs(dir[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0];
    let ux = dir[1] * ref[2] - dir[2] * ref[1];
    let uy = dir[2] * ref[0] - dir[0] * ref[2];
    let uz = dir[0] * ref[1] - dir[1] * ref[0];
    const uLen = Math.hypot(ux, uy, uz) || 1;
    ux = (ux / uLen) * radius;
    uy = (uy / uLen) * radius;
    uz = (uz / uLen) * radius;

    let vx = dir[1] * uz - dir[2] * uy;
    let vy = dir[2] * ux - dir[0] * uz;
    let vz = dir[0] * uy - dir[1] * ux;
    const vLen = Math.hypot(vx, vy, vz) || 1;
    vx = (vx / vLen) * radius;
    vy = (vy / vLen) * radius;
    vz = (vz / vLen) * radius;

    const nU = [ux / radius, uy / radius, uz / radius];
    const nV = [vx / radius, vy / radius, vz / radius];
    const nUneg = [-nU[0], -nU[1], -nU[2]];
    const nVneg = [-nV[0], -nV[1], -nV[2]];

    const corner = (p, su, sv) => [
      p[0] + ux * su + vx * sv,
      p[1] + uy * su + vy * sv,
      p[2] + uz * su + vz * sv,
    ];

    const a0 = corner(pA, -1, -1), a1 = corner(pA, 1, -1), a2 = corner(pA, 1, 1), a3 = corner(pA, -1, 1);
    const b0 = corner(pB, -1, -1), b1 = corner(pB, 1, -1), b2 = corner(pB, 1, 1), b3 = corner(pB, -1, 1);

    const d0 = distStart;
    const d1 = distStart + len;
    const c = [col[0], col[1], col[2], 1.0];
    const e = [pulseCol[0], pulseCol[1], pulseCol[2], flowKind];

    this.pushQuad(a2, a3, b3, b2, nV, [d0, 0], [d0, 1], [d1, 1], [d1, 0], c, e);
    this.pushQuad(a0, a1, b1, b0, nVneg, [d0, 0], [d0, 1], [d1, 1], [d1, 0], c, e);
    this.pushQuad(a1, a2, b2, b1, nU, [d0, 0], [d0, 1], [d1, 1], [d1, 0], c, e);
    this.pushQuad(a3, a0, b0, b3, nUneg, [d0, 0], [d0, 1], [d1, 1], [d1, 0], c, e);
    return d1;
  }

  addPipePath(points, radius, col, pulseCol, flowKind) {
    let dist = 0;
    for (let i = 0; i < points.length - 1; i++) {
      dist = this.addPipeSegment(points[i], points[i + 1], radius, col, pulseCol, flowKind, dist);
      // Small joint block at interior vertices so corners look welded
      if (i < points.length - 2) {
        const p = points[i + 1];
        this.addBox(p[0], p[1], p[2], radius * 2.25, radius * 2.25, radius * 2.25, col, [pulseCol[0] * 0.35, pulseCol[1] * 0.35, pulseCol[2] * 0.35, 0.4], false);
      }
    }
  }

  toFloat32() {
    return new Float32Array(this.verts);
  }
}

// ---------------------------------------------------------------------------
// WebGL2 Shaders (#version 300 es)
// ---------------------------------------------------------------------------
const SOLID_VS = `#version 300 es
precision highp float;

layout(location = 0) in vec3 aPos;
layout(location = 1) in vec3 aNormal;
layout(location = 2) in vec2 aUv;
layout(location = 3) in vec4 aColor;
layout(location = 4) in vec4 aEmissive;

uniform mat4 uViewProj;
uniform mat4 uModel;

out vec3 vWorldPos;
out vec3 vNormal;
out vec2 vUv;
out vec4 vColor;
out vec4 vEmissive;

void main() {
  vec4 wp = uModel * vec4(aPos, 1.0);
  vWorldPos = wp.xyz;
  vNormal = normalize(mat3(uModel) * aNormal);
  vUv = aUv;
  vColor = aColor;
  vEmissive = aEmissive;
  gl_Position = uViewProj * wp;
}
`;

const SOLID_FS = `#version 300 es
precision highp float;

in vec3 vWorldPos;
in vec3 vNormal;
in vec2 vUv;
in vec4 vColor;
in vec4 vEmissive;

uniform vec3 uCamPos;
uniform float uTime;

out vec4 outColor;

void main() {
  vec3 N = normalize(vNormal);
  vec3 V = normalize(uCamPos - vWorldPos);

  // Soft daylight on a white architectural model
  vec3 Lkey = normalize(vec3(0.42, 0.88, 0.54));
  vec3 Lfill = normalize(vec3(-0.70, 0.52, 0.40));
  float diffKey = max(dot(N, Lkey), 0.0);
  float diffFill = max(dot(N, Lfill), 0.0);
  float hemi = N.y * 0.5 + 0.5;

  // The dark chassis palette is remapped to matte clay; anything saturated (a thermal tint,
  // a faulted unit) keeps its colour, so colour on the model always means state.
  float lum = dot(vColor.rgb, vec3(0.30, 0.59, 0.11));
  float cmax = max(vColor.r, max(vColor.g, vColor.b));
  float sat = cmax - min(vColor.r, min(vColor.g, vColor.b));
  vec3 clay = mix(vec3(0.40, 0.405, 0.42), vec3(0.91, 0.912, 0.92), smoothstep(0.075, 0.215, lum));
  vec3 tint = clamp(vColor.rgb * 1.15 + 0.12, 0.0, 1.0);
  float redness = smoothstep(0.10, 0.34, sat);
  vec3 albedo = mix(clay, tint, redness);
  // The slab the hall stands on is a dark plinth, not part of the white model.
  albedo = mix(albedo, vec3(0.30, 0.31, 0.33), step(vWorldPos.y, 0.004));

  vec3 ambient = mix(vec3(0.19, 0.195, 0.21), vec3(0.40, 0.405, 0.42), hemi);
  // Studio falloff: units are brightest at the top and settle into shadow at the floor.
  float aoLift = mix(0.56, 1.0, smoothstep(0.0, 1.7, vWorldPos.y));
  vec3 lit = albedo * (
    ambient +
    vec3(1.00, 0.99, 0.97) * diffKey * 0.66 +
    vec3(0.90, 0.94, 1.00) * diffFill * 0.16
  ) * aoLift;

  float fresnel = pow(1.0 - max(dot(N, V), 0.0), 3.4) * 0.06;
  lit += vec3(fresnel);
  // A unit in fault glows a little from within, so it reads as lit, not painted.
  lit = mix(lit, tint * 0.96, redness * 0.38);

  float param = vEmissive.w;
  vec3 emis = vEmissive.rgb;
  float emax = max(emis.r, max(emis.g, emis.b));
  // On white, light is drawn as ink: the emissive hue is painted on, not added.
  vec3 ink = emis / max(emax, 0.001);
  // Monochrome discipline: only warm alert hues keep their colour; everything else is white light.
  float warm = smoothstep(1.15, 1.7, ink.r / max(max(ink.g, ink.b), 0.05));
  ink = mix(vec3(0.96), ink, warm);
  float eAmt = smoothstep(0.18, 0.90, emax);

  if (param < 1.5) {
    // Thin drawn edge along every box, like a line drawing of the hall
    vec2 fw = max(fwidth(vUv), vec2(0.0005));
    vec2 edgeDist = min(vUv, 1.0 - vUv);
    vec2 edgeFactor = 1.0 - smoothstep(fw * 0.55, fw * 1.85, edgeDist);
    float bevel = max(edgeFactor.x, edgeFactor.y) * clamp(param, 0.0, 1.0);
    vec3 edgeCol = mix(albedo * 0.50, ink * 0.80, eAmt > 0.3 ? 0.65 : 0.0);
    lit = mix(lit, edgeCol, bevel * 0.26);
    // Indicator lights are never perfectly steady.
    float twinkle = 0.76 + 0.24 * sin(uTime * 2.6 + vWorldPos.y * 37.0 + vWorldPos.x * 11.0 + vWorldPos.z * 7.0);
    lit = mix(lit, ink, eAmt * mix(0.42, 0.92, warm) * twinkle);
  } else {
    // Flow along pipes and busways, drawn as short dashes of light that travel
    // (vUv.x = distance along the run). Water moves slowly, power quickly, a run carrying
    // someone else's load hurries, and a unit at fault moves nothing at all.
    bool power = param > 2.2 && param < 2.7;
    bool dead = param > 2.7 && param < 3.2;
    bool stressed = param >= 3.2;
    float speed = stressed ? 2.6 : (power ? 1.9 : 1.05);
    float freq = power ? 1.25 : 0.80;
    float wave = fract(vUv.x * freq - uTime * speed * 0.35);
    float dash = smoothstep(0.0, 0.05, wave) * (1.0 - smoothstep(0.26, 0.42, wave));
    float core = 1.0 - abs(vUv.y - 0.5) * 0.6;
    float strength = clamp(emax * 1.25, 0.0, 1.0);
    lit *= 0.34;
    if (dead) {
      float breathe = 0.30 + 0.20 * sin(uTime * 2.2);
      lit = mix(lit, ink * 0.75, breathe * strength);
    } else {
      lit = mix(lit, ink, (0.10 + dash * 0.90) * core * strength);
    }
  }

  // Depth: the far side of the hall falls away into the dark.
  lit *= mix(1.0, 0.74, smoothstep(40.0, 62.0, length(uCamPos - vWorldPos)));

  lit = clamp(lit, 0.0, 1.0);
  outColor = vec4(lit, vColor.a);
}
`;

const FLOOR_VS = `#version 300 es
precision highp float;

layout(location = 0) in vec3 aPos;
uniform mat4 uViewProj;

out vec3 vWorldPos;

void main() {
  vWorldPos = aPos;
  gl_Position = uViewProj * vec4(aPos, 1.0);
}
`;

const FLOOR_FS = `#version 300 es
precision highp float;

in vec3 vWorldPos;

uniform vec3 uCamPos;
uniform float uTime;
uniform int uViewMode; // 0 = cad, 1 = thermal, 2 = power
uniform vec2 uZoneAlert; // x = Zone A alert, y = Zone B alert
uniform vec4 uUnits[13]; // xy = world xz, z = tempC, w = halfExtent

out vec4 outColor;

vec3 flirMap(float t) {
  vec3 c0 = vec3(0.86, 0.91, 0.99);
  vec3 c1 = vec3(0.62, 0.80, 0.98);
  vec3 c2 = vec3(0.60, 0.88, 0.80);
  vec3 c3 = vec3(0.99, 0.82, 0.36);
  vec3 c4 = vec3(0.99, 0.55, 0.26);
  vec3 c5 = vec3(0.94, 0.26, 0.26);
  if (t < 22.5) return mix(c0, c1, clamp((t - 20.0) / 2.5, 0.0, 1.0));
  if (t < 25.0) return mix(c1, c2, (t - 22.5) / 2.5);
  if (t < 28.0) return mix(c2, c3, (t - 25.0) / 3.0);
  if (t < 30.8) return mix(c3, c4, (t - 28.0) / 2.8);
  return mix(c4, c5, clamp((t - 30.8) / 3.0, 0.0, 1.0));
}

float sdBox2D(vec2 p, vec2 b) {
  vec2 d = abs(p) - b;
  return length(max(d, 0.0)) + min(max(d.x, d.y), 0.0);
}

void main() {
  vec2 xz = vWorldPos.xz;

  // Frosted dark slate-titanium raised-floor slab
  vec3 base = vec3(0.150, 0.158, 0.170);

  // Soft studio overhead softbox sheen near hall center
  float centerFalloff = exp(-dot(xz - vec2(0.1, -0.3), xz - vec2(0.1, -0.3)) * 0.020);
  base += vec3(0.045) * centerFalloff;

  // 0.6m raised perforated floor tile grid (anti-aliased via screen derivatives)
  vec2 tileCoord = xz / 0.60;
  vec2 tileFw = fwidth(tileCoord);
  vec2 gridDist = abs(fract(tileCoord - 0.5) - 0.5) / max(tileFw, vec2(0.0001));
  float minorGrid = 1.0 - clamp(min(gridDist.x, gridDist.y), 0.0, 1.0);

  // Major 2.4m structural grid lines
  vec2 majCoord = xz / 2.40;
  vec2 majFw = fwidth(majCoord);
  vec2 majDist = abs(fract(majCoord - 0.5) - 0.5) / max(majFw, vec2(0.0001));
  float majorGrid = 1.0 - clamp(min(majDist.x, majDist.y), 0.0, 1.0);

  // Subtle perforation micro-texture inside cold aisles
  vec2 perf = fract(xz * 8.0) - 0.5;
  float perfDot = (1.0 - smoothstep(0.12, 0.24, length(perf))) * (1.0 - smoothstep(30.0, 60.0, length(uCamPos - vWorldPos)));

  vec3 gridCol = vec3(0.175, 0.183, 0.196);
  vec3 majCol  = vec3(0.200, 0.208, 0.222);
  base = mix(base, base * 0.80, perfDot * 0.20);
  base = mix(base, gridCol, minorGrid * 0.50);
  base = mix(base, majCol, majorGrid * 0.65);

  // FLIR Thermal Vision floor heat radiance
  if (uViewMode == 1) {
    float weightedTemp = 20.6;
    float totalWeight = 1.0;
    for (int i = 0; i < 13; i++) {
      vec2 uPos = uUnits[i].xy;
      float temp = uUnits[i].z;
      float d2 = dot(xz - uPos, xz - uPos);
      float w = exp(-d2 * 0.48) * 3.8;
      weightedTemp += temp * w;
      totalWeight += w;
    }
    float localTemp = weightedTemp / totalWeight;
    vec3 heatCol = flirMap(localTemp);
    float heatMix = clamp((localTemp - 20.6) / 9.5, 0.0, 1.0);
    base = mix(base, heatCol * 0.58, 0.26 + heatMix * 0.62);
  }

  // Zone A & Zone B floor containment outlines
  // Zone A center (-3.0, 1.8), half-size (2.05, 2.25)
  float dZoneA = sdBox2D(xz - vec2(-3.0, 1.8), vec2(2.05, 2.25));
  float fwA = max(fwidth(dZoneA), 0.008);
  float lineA = 1.0 - smoothstep(0.0, fwA * 1.8, abs(dZoneA) - 0.016);
  float fillA = 1.0 - smoothstep(-0.02, 0.02, dZoneA);

  // Zone B center (3.0, 1.8), half-size (2.05, 2.25)
  float dZoneB = sdBox2D(xz - vec2(3.0, 1.8), vec2(2.05, 2.25));
  float fwB = max(fwidth(dZoneB), 0.008);
  float lineB = 1.0 - smoothstep(0.0, fwB * 1.8, abs(dZoneB) - 0.016);
  float fillB = 1.0 - smoothstep(-0.02, 0.02, dZoneB);

  float pulse = 0.78 + 0.22 * sin(uTime * 3.8);
  vec3 zACol = uZoneAlert.x > 0.5 ? vec3(1.00, 0.23, 0.19) * pulse : vec3(0.24, 0.25, 0.27);
  vec3 zBCol = uZoneAlert.y > 0.5 ? vec3(1.00, 0.23, 0.19) * pulse : vec3(0.24, 0.25, 0.27);

  if (uViewMode != 1) {
    base = mix(base, zACol, fillA * (uZoneAlert.x > 0.5 ? 0.10 : 0.025));
    base = mix(base, zBCol, fillB * (uZoneAlert.y > 0.5 ? 0.10 : 0.025));
  }
  base = mix(base, zACol, lineA * (uZoneAlert.x > 0.5 ? 0.80 : 0.50));
  base = mix(base, zBCol, lineB * (uZoneAlert.y > 0.5 ? 0.80 : 0.50));

  // Soft grounded contact shadows beneath every cabinet
  float ao = 1.0;
  for (int i = 0; i < 13; i++) {
    vec2 uPos = uUnits[i].xy;
    float ext = uUnits[i].w;
    float sd = sdBox2D(xz - uPos, vec2(ext, ext * 0.95));
    float shadow = 1.0 - smoothstep(-0.05, 0.52, sd);
    ao *= (1.0 - shadow * 0.70);
  }
  base *= ao;

  // Slab outer specular glass-bevel rim
  float dSlab = sdBox2D(xz - vec2(0.1, -0.3), vec2(6.20, 4.75));
  float fwS = max(fwidth(dSlab), 0.01);
  float slabRim = 1.0 - smoothstep(0.0, fwS * 1.9, abs(dSlab + 0.03) - 0.02);
  base = mix(base, vec3(0.46, 0.47, 0.50), slabRim * 0.85);

  outColor = vec4(base, 1.0);
}
`;

const FX_VS = `#version 300 es
precision highp float;

layout(location = 0) in vec3 aPos;
layout(location = 1) in vec3 aNormal;
layout(location = 2) in vec2 aUv;
layout(location = 3) in vec4 aColor;
layout(location = 4) in vec4 aEmissive;

uniform mat4 uViewProj;

out vec2 vUv;
out vec4 vColor;
out vec4 vParam;

void main() {
  vUv = aUv;
  vColor = aColor;
  vParam = aEmissive; // x = fxKind (1=shockwave, 2=selectionRing, 3=thermalPlume), y = phase/intensity
  gl_Position = uViewProj * vec4(aPos, 1.0);
}
`;

const FX_FS = `#version 300 es
precision highp float;

in vec2 vUv;
in vec4 vColor;
in vec4 vParam;

uniform float uTime;

out vec4 outColor;

float sdRoundBox(vec2 p, vec2 b, float r) {
  vec2 q = abs(p) - b + r;
  return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
}

void main() {
  float kind = vParam.x;

  if (kind < 1.5) {
    // 1.0: Expanding 3D Blast-Radius Floor Shockwave Rings
    vec2 p = vUv * 2.0 - 1.0;
    float r = length(p);
    if (r > 1.0) discard;

    float alpha = 0.0;
    for (int i = 0; i < 3; i++) {
      float prog = fract(uTime * 0.36 + float(i) * 0.3333 + vParam.y);
      float ringR = 0.10 + prog * 0.88;
      float dist = abs(r - ringR);
      float ring = (1.0 - smoothstep(0.0, 0.032, dist)) * pow(1.0 - prog, 1.35);
      float wake = smoothstep(ringR - 0.14, ringR, r) * (1.0 - smoothstep(ringR, ringR + 0.01, r)) * 0.28 * (1.0 - prog);
      alpha += ring + wake;
    }
    // Core warning halo right around faulted unit base
    float core = (1.0 - smoothstep(0.08, 0.24, r)) * (0.30 + 0.12 * sin(uTime * 5.0));
    float a = clamp(alpha * 0.85 + core, 0.0, 0.92) * vColor.a;
    if (a < 0.005) discard;
    outColor = vec4(vColor.rgb, a);
    return;
  }

  if (kind < 2.5) {
    // 2.0: Selection / Hover Architectural Reticle Ring on Floor
    vec2 p = vUv * 2.0 - 1.0;
    float d = sdRoundBox(p, vec2(0.76, 0.76), 0.12);
    float fw = max(fwidth(d), 0.008);
    float outerRing = 1.0 - smoothstep(0.0, fw * 1.9, abs(d) - 0.022);
    float innerGlow = (1.0 - smoothstep(-0.08, 0.18, d)) * (1.0 - smoothstep(-0.18, -0.02, -d)) * 0.32;
    // Corner bracket emphasis
    float cornerMask = smoothstep(0.32, 0.52, max(abs(p.x), abs(p.y)));
    float pulse = vParam.y > 0.5 ? (0.86 + 0.14 * sin(uTime * 4.0)) : 0.75;
    float a = clamp((outerRing * (0.55 + 0.45 * cornerMask) + innerGlow) * pulse * vColor.a, 0.0, 0.95);
    if (a < 0.005) discard;
    outColor = vec4(vColor.rgb, a);
    return;
  }

  // 3.0: 3D Rising Volumetric Thermal Aura / Heat Plume above Hot Racks
  float xFade = sin(clamp(vUv.x, 0.0, 1.0) * 3.14159265);
  xFade = pow(max(xFade, 0.0), 1.35);
  float yEnter = smoothstep(0.0, 0.20, vUv.y);
  float yExit  = pow(clamp(1.0 - vUv.y, 0.0, 1.0), 1.45);

  float wave1 = 0.72 + 0.28 * sin(vUv.y * 13.0 - uTime * 4.4 + vUv.x * 4.5 + vParam.y);
  float wave2 = 0.80 + 0.20 * cos(vUv.y * 8.5 - uTime * 2.9 - vUv.x * 3.2);
  float intensity = xFade * yEnter * yExit * wave1 * wave2;

  vec3 bottomHot = vec3(1.00, 0.32, 0.22);
  vec3 topWarm   = vec3(0.98, 0.62, 0.14);
  vec3 col = mix(bottomHot, topWarm, smoothstep(0.15, 0.88, vUv.y));
  col = mix(col, vColor.rgb, 0.45);

  float a = clamp(intensity * vColor.a, 0.0, 0.68);
  if (a < 0.004) discard;
  outColor = vec4(col, a);
}
`;

// ---------------------------------------------------------------------------
// Hall3DEngine Public Class
// ---------------------------------------------------------------------------
export class Hall3DEngine {
  constructor(canvas, options = {}) {
    this.canvas = canvas;
    this.options = options || {};

    this._destroyed = false;
    this._viewMode = 'cad'; // 'cad' | 'thermal' | 'power'
    this._selectedId = null;
    this._hoveredId = null;

    // Camera orbital state (smoothly damped toward target)
    const initPreset = CAMERA_PRESETS.overview;
    this._camTarget = [...initPreset.target];
    this._camYaw = initPreset.yaw;
    this._camPitch = initPreset.pitch;
    this._camDist = initPreset.distance;

    this._goalTarget = [...initPreset.target];
    this._goalYaw = initPreset.yaw;
    this._goalPitch = initPreset.pitch;
    this._goalDist = initPreset.distance;

    this._eye = [0, 8, 14];
    this._projMat = mat4Identity();
    this._viewMat = mat4Identity();
    this._viewProjMat = mat4Identity();
    this._invViewProjMat = mat4Identity();
    this._identMat = mat4Identity();
    this._fanMat = mat4Identity();

    this._cssWidth = 0;
    this._cssHeight = 0;
    this._dpr = 1;

    // Live facility telemetry snapshot keyed by cabinet ID
    this._units = new Map();
    for (const spec of CABINET_SPECS) {
      this._units.set(spec.id, {
        ...spec,
        status: 'nominal',
        tempC: spec.kind === 'cdu' ? 22.0 : spec.zone === 'ZONE-B' ? 24.6 : 22.2,
        deltaTempC: 0,
        powerKw: spec.kind === 'pdu' ? 260 : spec.zone === 'ZONE-B' ? 43 : 29,
        powerRedundancy: 'A+B_DUAL',
        thermalState: 'NOMINAL',
        severity: 'none',
        fanAngle: Math.random() * Math.PI * 2,
        fanSpeed: 7.2,
      });
    }
    this._zoneAlert = [0, 0];
    this._sceneDirty = true;
    this._fxDirty = true;
    this._labelsDirty = true;
    this._lastEmittedLabels = null;

    // Pointer interaction state
    this._pointerDown = false;
    this._pointerId = null;
    this._dragMode = 'orbit'; // 'orbit' | 'pan'
    this._downX = 0;
    this._downY = 0;
    this._lastX = 0;
    this._lastY = 0;
    this._wasDragged = false;

    this._startTime = performance.now();
    this._lastFrameTime = this._startTime;
    this._rafId = 0;

    this._initRenderer();
    this._bindEvents();
    this.resize();
    this._tick = this._tick.bind(this);
    this._rafId = requestAnimationFrame(this._tick);
  }

  // -------------------------------------------------------------------------
  // Public API
  // -------------------------------------------------------------------------
  setData(state, blast, selectedId = null) {
    if (this._destroyed) return;
    this._selectedId = selectedId || null;

    const impactMap = new Map();
    if (blast && Array.isArray(blast.rackImpacts)) {
      for (const imp of blast.rackImpacts) {
        impactMap.set(imp.rackId, imp);
      }
    }

    if (state) {
      if (Array.isArray(state.powerBuses)) {
        for (const p of state.powerBuses) {
          const u = this._units.get(p.id);
          if (u) {
            u.status = p.status || 'nominal';
            u.powerKw = p.ratedCapacityKw || 260;
            u.severity = u.status === 'offline' ? 'critical' : u.status !== 'nominal' ? 'warning' : 'none';
          }
        }
      }
      if (Array.isArray(state.coolingUnits)) {
        for (const c of state.coolingUnits) {
          const u = this._units.get(c.id);
          if (u) {
            u.status = c.status || 'nominal';
            u.tempC = c.status === 'offline' ? 31.4 : c.supplyTempC ?? 22.0;
            u.severity = u.status === 'offline' ? 'critical' : u.status !== 'nominal' ? 'warning' : 'none';
          }
        }
      }
      if (Array.isArray(state.racks)) {
        for (const r of state.racks) {
          const u = this._units.get(r.id);
          if (u) {
            const imp = impactMap.get(r.id);
            u.status = r.status || 'nominal';
            u.tempC = imp ? imp.projectedInletTempC : r.baseInletTempC ?? 23.0;
            u.deltaTempC = imp ? imp.deltaTempC : 0;
            u.powerKw = imp ? imp.effectivePowerKw : r.basePowerKw ?? 32;
            u.powerRedundancy = imp ? imp.powerRedundancy : 'A+B_DUAL';
            u.thermalState = imp ? imp.thermalState : 'NOMINAL';
            u.severity = imp ? imp.severity : 'none';
          }
        }
      }
    }

    let zA = 0;
    let zB = 0;
    for (const u of this._units.values()) {
      if (u.kind === 'rack' && u.severity === 'critical') {
        if (u.zone === 'ZONE-A') zA = 1;
        if (u.zone === 'ZONE-B') zB = 1;
      }
    }
    this._zoneAlert = [zA, zB];

    this._sceneDirty = true;
    this._fxDirty = true;
    this._labelsDirty = true;
  }

  setViewMode(mode) {
    if (this._destroyed) return;
    const norm = String(mode || 'cad').toLowerCase();
    const valid = norm === 'thermal' || norm === 'power' ? norm : 'cad';
    if (this._viewMode !== valid) {
      this._viewMode = valid;
      this._sceneDirty = true;
      this._fxDirty = true;
    }
  }

  setCameraPreset(preset) {
    if (this._destroyed) return;
    const key = String(preset || 'overview').toLowerCase();
    const p = CAMERA_PRESETS[key] || CAMERA_PRESETS.overview;
    this._goalTarget = [...p.target];
    this._goalYaw = p.yaw;
    this._goalPitch = p.pitch;
    this._goalDist = p.distance;
    this._labelsDirty = true;
  }

  resize() {
    if (this._destroyed || !this.canvas) return;
    const rect = this.canvas.getBoundingClientRect();
    const parent = this.canvas.parentElement;
    const cw = Math.max(1, Math.round(rect.width || (parent ? parent.clientWidth : 0) || this.canvas.clientWidth || 800));
    const ch = Math.max(1, Math.round(rect.height || (parent ? parent.clientHeight : 0) || this.canvas.clientHeight || 560));
    const dpr = Math.min(typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1, 2);

    this._cssWidth = cw;
    this._cssHeight = ch;
    this._dpr = dpr;

    const pw = Math.max(1, Math.round(cw * dpr));
    const ph = Math.max(1, Math.round(ch * dpr));
    if (this.canvas.width !== pw || this.canvas.height !== ph) {
      this.canvas.width = pw;
      this.canvas.height = ph;
    }

    if (this.gl) {
      this.gl.viewport(0, 0, pw, ph);
    }
    this._updateCameraMatrices();
    this._labelsDirty = true;
    this._emitProjectedLabels(true);
  }

  destroy() {
    if (this._destroyed) return;
    this._destroyed = true;
    if (this._rafId) cancelAnimationFrame(this._rafId);
    this._unbindEvents();

    const gl = this.gl;
    if (gl) {
      if (this._hallVao) gl.deleteVertexArray(this._hallVao);
      if (this._hallVbo) gl.deleteBuffer(this._hallVbo);
      if (this._fanNominalVao) gl.deleteVertexArray(this._fanNominalVao);
      if (this._fanNominalVbo) gl.deleteBuffer(this._fanNominalVbo);
      if (this._fanFaultVao) gl.deleteVertexArray(this._fanFaultVao);
      if (this._fanFaultVbo) gl.deleteBuffer(this._fanFaultVbo);
      if (this._floorVao) gl.deleteVertexArray(this._floorVao);
      if (this._floorVbo) gl.deleteBuffer(this._floorVbo);
      if (this._fxVao) gl.deleteVertexArray(this._fxVao);
      if (this._fxVbo) gl.deleteBuffer(this._fxVbo);
      if (this._solidProg) gl.deleteProgram(this._solidProg);
      if (this._floorProg) gl.deleteProgram(this._floorProg);
      if (this._fxProg) gl.deleteProgram(this._fxProg);
    }
  }

  // -------------------------------------------------------------------------
  // WebGL2 Initialization & 2D Fallback
  // -------------------------------------------------------------------------
  _initRenderer() {
    let gl = null;
    try {
      gl = this.canvas.getContext('webgl2', {
        antialias: true,
        alpha: true,
        premultipliedAlpha: false,
        depth: true,
        stencil: false,
        powerPreference: 'high-performance',
      });
    } catch (_) {
      gl = null;
    }

    if (!gl || typeof gl.createShader !== 'function') {
      this.gl = null;
      this.ctx2d = this.canvas.getContext('2d');
      return;
    }

    const solidProg = this._createProgram(gl, SOLID_VS, SOLID_FS);
    const floorProg = this._createProgram(gl, FLOOR_VS, FLOOR_FS);
    const fxProg = this._createProgram(gl, FX_VS, FX_FS);

    if (!solidProg || !floorProg || !fxProg) {
      this.gl = null;
      this.ctx2d = this.canvas.getContext('2d');
      return;
    }

    this.gl = gl;
    this._solidProg = solidProg;
    this._floorProg = floorProg;
    this._fxProg = fxProg;

    // Cache uniform locations
    this._uSolid = {
      viewProj: gl.getUniformLocation(solidProg, 'uViewProj'),
      model: gl.getUniformLocation(solidProg, 'uModel'),
      camPos: gl.getUniformLocation(solidProg, 'uCamPos'),
      time: gl.getUniformLocation(solidProg, 'uTime'),
    };
    this._uFloor = {
      viewProj: gl.getUniformLocation(floorProg, 'uViewProj'),
      camPos: gl.getUniformLocation(floorProg, 'uCamPos'),
      time: gl.getUniformLocation(floorProg, 'uTime'),
      viewMode: gl.getUniformLocation(floorProg, 'uViewMode'),
      zoneAlert: gl.getUniformLocation(floorProg, 'uZoneAlert'),
      units: gl.getUniformLocation(floorProg, 'uUnits[0]'),
    };
    this._uFx = {
      viewProj: gl.getUniformLocation(fxProg, 'uViewProj'),
      time: gl.getUniformLocation(fxProg, 'uTime'),
    };

    // Create VAOs & VBOs
    const hallBuf = this._createStandardVao(gl);
    this._hallVao = hallBuf.vao;
    this._hallVbo = hallBuf.vbo;
    this._hallVertCount = 0;

    const fxBuf = this._createStandardVao(gl);
    this._fxVao = fxBuf.vao;
    this._fxVbo = fxBuf.vbo;
    this._fxVertCount = 0;

    // Build reusable 3D exhaust fan rotor meshes (nominal & faulted)
    const fanNom = this._buildFanMesh(false);
    const fanNomBuf = this._createStandardVao(gl, fanNom);
    this._fanNominalVao = fanNomBuf.vao;
    this._fanNominalVbo = fanNomBuf.vbo;
    this._fanNominalCount = fanNom.length / 16;

    const fanFlt = this._buildFanMesh(true);
    const fanFltBuf = this._createStandardVao(gl, fanFlt);
    this._fanFaultVao = fanFltBuf.vao;
    this._fanFaultVbo = fanFltBuf.vbo;
    this._fanFaultCount = fanFlt.length / 16;

    // Build static floor top plane VAO (x: [-6.15, 6.35], z: [-5.10, 4.50], y: 0.002)
    const x0 = -6.15, x1 = 6.35, z0 = -5.10, z1 = 4.50, fy = 0.002;
    const floorVerts = new Float32Array([
      x0, fy, z1,  x1, fy, z1,  x1, fy, z0,
      x0, fy, z1,  x1, fy, z0,  x0, fy, z0,
    ]);
    this._floorVao = gl.createVertexArray();
    this._floorVbo = gl.createBuffer();
    gl.bindVertexArray(this._floorVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this._floorVbo);
    gl.bufferData(gl.ARRAY_BUFFER, floorVerts, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 12, 0);
    gl.bindVertexArray(null);

    this._unitUniformData = new Float32Array(13 * 4);

    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.enable(gl.CULL_FACE);
    gl.cullFace(gl.BACK);
  }

  _createShader(gl, type, src) {
    const sh = gl.createShader(type);
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
      console.error('[Hall3DEngine] Shader compile error:', gl.getShaderInfoLog(sh));
      gl.deleteShader(sh);
      return null;
    }
    return sh;
  }

  _createProgram(gl, vsSrc, fsSrc) {
    const vs = this._createShader(gl, gl.VERTEX_SHADER, vsSrc);
    const fs = this._createShader(gl, gl.FRAGMENT_SHADER, fsSrc);
    if (!vs || !fs) return null;
    const prog = gl.createProgram();
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      console.error('[Hall3DEngine] Program link error:', gl.getProgramInfoLog(prog));
      gl.deleteProgram(prog);
      return null;
    }
    return prog;
  }

  _createStandardVao(gl, initialData = null) {
    const vao = gl.createVertexArray();
    const vbo = gl.createBuffer();
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    if (initialData) {
      gl.bufferData(gl.ARRAY_BUFFER, initialData, gl.STATIC_DRAW);
    }
    const stride = 16 * 4;
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, stride, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 3, gl.FLOAT, false, stride, 12);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 2, gl.FLOAT, false, stride, 24);
    gl.enableVertexAttribArray(3);
    gl.vertexAttribPointer(3, 4, gl.FLOAT, false, stride, 32);
    gl.enableVertexAttribArray(4);
    gl.vertexAttribPointer(4, 4, gl.FLOAT, false, stride, 48);
    gl.bindVertexArray(null);
    return { vao, vbo };
  }

  _buildFanMesh(isFaulted) {
    const mb = new MeshBuilder();
    const hubCol = isFaulted ? [0.26, 0.16, 0.17] : [0.22, 0.25, 0.31];
    const hubEmis = isFaulted ? [1.00, 0.28, 0.23, 0.9] : [0.35, 0.72, 0.96, 0.7];
    const bladeCol = isFaulted ? [0.32, 0.18, 0.19] : [0.30, 0.34, 0.42];
    const bladeEmis = isFaulted ? [0.95, 0.26, 0.22, 0.8] : [0.08, 0.16, 0.26, 0.65];

    // Central rotor hub
    mb.addBox(0, 0.03, 0, 0.22, 0.08, 0.22, hubCol, hubEmis, false);
    // 4 crossed exhaust rotor blades
    mb.addBox(0.24, 0.03, 0.0, 0.34, 0.025, 0.11, bladeCol, bladeEmis, false);
    mb.addBox(-0.24, 0.03, 0.0, 0.34, 0.025, 0.11, bladeCol, bladeEmis, false);
    mb.addBox(0.0, 0.03, 0.24, 0.11, 0.025, 0.34, bladeCol, bladeEmis, false);
    mb.addBox(0.0, 0.03, -0.24, 0.11, 0.025, 0.34, bladeCol, bladeEmis, false);
    return mb.toFloat32();
  }

  // -------------------------------------------------------------------------
  // Multi-Part 3D Scene Geometry Construction
  // -------------------------------------------------------------------------
  _rebuildSceneMesh() {
    const mb = new MeshBuilder();
    const mode = this._viewMode;

    // 1. Raised Floor Slab Skirt / Plinth Edges (y = -0.26 .. 0.0)
    const slabCol = mode === 'thermal' ? [0.06, 0.08, 0.15] : [0.115, 0.128, 0.165];
    mb.addBox(0.1, -0.31, -0.3, 12.50, 0.62, 9.60, slabCol, [0, 0, 0, 0.9], false);

    // Aisle containment frame around each rack pod: four posts and a top rail. It gives the
    // hall some structure above the equipment.
    const frameGrey = [0.10, 0.10, 0.108];
    for (const cx of [-3.0, 3.0]) {
      const cz = 1.8, hx = 2.05, hz = 2.25, top = 3.05, t = 0.020;
      for (const sx of [-1, 1]) {
        for (const sz of [-1, 1]) {
          mb.addBox(cx + sx * hx, top * 0.5, cz + sz * hz, t, top, t, frameGrey, [0, 0, 0, 0.6]);
        }
        mb.addBox(cx + sx * hx, top, cz, t, t, hz * 2, frameGrey, [0, 0, 0, 0.6]);
      }
      for (const sz of [-1, 1]) {
        mb.addBox(cx, top, cz + sz * hz, hx * 2, t, t, frameGrey, [0, 0, 0, 0.6]);
      }
    }

    // 2. Build all 13 Detailed Multi-Part Cabinets
    for (const u of this._units.values()) {
      const isSel = this._selectedId === u.id;
      const isHov = this._hoveredId === u.id;
      const boost = isSel ? 0.055 : isHov ? 0.03 : 0.0;

      if (u.kind === 'pdu') {
        this._buildPduCabinet(mb, u, mode, boost);
      } else if (u.kind === 'cdu') {
        this._buildCduCabinet(mb, u, mode, boost);
      } else {
        this._buildGpuRackCabinet(mb, u, mode, boost);
      }
    }

    // 3. Build 3D Chilled-Water Trench Pipes & Overhead Power Busways
    this._buildPipesAndBusways(mb, mode);

    const data = mb.toFloat32();
    this._hallVertCount = data.length / 16;
    if (this.gl) {
      const gl = this.gl;
      gl.bindBuffer(gl.ARRAY_BUFFER, this._hallVbo);
      gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW);
    }
    this._sceneDirty = false;
  }

  _buildPduCabinet(mb, u, mode, boost) {
    const down = u.status !== 'nominal';
    const { x, z, w, h, d } = u;

    // Cohesive Space-Black / Natural Titanium switchgear finish
    let bodyCol = [0.205 + boost, 0.218 + boost, 0.252 + boost];
    let doorCol = [0.145 + boost, 0.156 + boost, 0.184 + boost];
    let copperCol = down ? [1.00, 0.28, 0.23] : [0.30, 0.30, 0.32];
    let ledEmis = down ? [1.00, 0.28, 0.23, 0.9] : [0.92, 0.92, 0.94, 0.8];

    if (down) {
      bodyCol = [0.92, 0.20, 0.17];
      doorCol = [0.16, 0.115, 0.125];
    } else if (mode === 'thermal') {
      const tc = tempToFlirRgb(23.5);
      bodyCol = [tc[0] * 0.62, tc[1] * 0.62, tc[2] * 0.72];
      doorCol = [tc[0] * 0.46, tc[1] * 0.46, tc[2] * 0.56];
    } else if (mode === 'power') {
      bodyCol = [0.16 + boost, 0.25 + boost, 0.21 + boost];
      copperCol = [0.22, 0.84, 0.48];
      ledEmis = [0.20, 0.86, 0.46, 0.92];
    }

    // Base plinth
    mb.addBox(x, 0.06, z, w + 0.08, 0.12, d + 0.08, [0.09, 0.10, 0.125], [0, 0, 0, 0.7]);
    // Main heavy switchgear enclosure
    mb.addBox(x, 0.12 + (h - 0.12) * 0.5, z, w, h - 0.12, d, bodyCol, [0, 0, 0, 0.95]);
    // Dual front switchgear doors (+Z face)
    const doorZ = z + d * 0.5 + 0.018;
    mb.addBox(x - w * 0.24, h * 0.52, doorZ, w * 0.42, h * 0.74, 0.035, doorCol, [0, 0, 0, 0.85]);
    mb.addBox(x + w * 0.24, h * 0.52, doorZ, w * 0.42, h * 0.74, 0.035, doorCol, [0, 0, 0, 0.85]);
    // Precision titanium inspection strip + status indicator
    mb.addBox(x - w * 0.24, h * 0.54, doorZ + 0.022, 0.055, h * 0.46, 0.02, copperCol, [copperCol[0] * 0.35, copperCol[1] * 0.35, copperCol[2] * 0.35, 0.5]);
    mb.addBox(x + w * 0.18, h * 0.56, doorZ + 0.024, 0.15, 0.24, 0.03, [0.10, 0.11, 0.14], ledEmis);
    // Top LED status bar
    mb.addBox(x, h - 0.06, doorZ + 0.015, w * 0.82, 0.038, 0.028, [ledEmis[0], ledEmis[1], ledEmis[2]], ledEmis);
    // Overhead busway riser collar
    const busY = u.id === 'PDU-A' ? 2.66 : 2.80;
    const riserH = busY - h;
    mb.addBox(x, h + riserH * 0.5, z - 0.12, 0.34, riserH, 0.34, bodyCol, [0, 0, 0, 0.85]);
  }

  _buildCduCabinet(mb, u, mode, boost) {
    const down = u.status !== 'nominal';
    const isDeg = u.status === 'degraded';
    const { x, z, w, h, d } = u;

    // Brushed Silver-Slate Titanium CDU tower with soft Apple Ice-Sky accents
    let bodyCol = [0.21 + boost, 0.228 + boost, 0.268 + boost];
    let louverCol = [0.13, 0.145, 0.178];
    let pipeCol = [0.30, 0.30, 0.32];
    let ledEmis = [0.92, 0.92, 0.94, 0.85];

    if (down) {
      bodyCol = [0.92, 0.20, 0.17];
      louverCol = [0.15, 0.105, 0.115];
      pipeCol = [1.00, 0.28, 0.23];
      ledEmis = [1.00, 0.28, 0.23, 0.95];
    } else if (isDeg) {
      bodyCol = [0.22 + boost, 0.215, 0.235];
      pipeCol = [1.00, 0.70, 0.24];
      ledEmis = [1.00, 0.70, 0.24, 0.9];
    } else if (mode === 'thermal') {
      const tc = tempToFlirRgb(u.tempC);
      bodyCol = [tc[0] * 0.74, tc[1] * 0.74, tc[2] * 0.84];
      louverCol = [tc[0] * 0.48, tc[1] * 0.48, tc[2] * 0.58];
    } else if (mode === 'power') {
      bodyCol = [0.16 + boost, 0.175 + boost, 0.21 + boost];
      ledEmis = [0.28, 0.58, 0.78, 0.55];
    }

    // Plinth
    mb.addBox(x, 0.06, z, w + 0.08, 0.12, d + 0.08, [0.09, 0.10, 0.125], [0, 0, 0, 0.7]);
    // Tall metallic CDU tower
    const towerH = h - 0.22;
    mb.addBox(x, 0.12 + towerH * 0.5, z, w, towerH, d, bodyCol, [0, 0, 0, 0.95]);

    // Front recessed louver grille + 6 horizontal intake louver slats
    const frontZ = z + d * 0.5 + 0.015;
    mb.addBox(x, h * 0.42, frontZ, w * 0.78, h * 0.50, 0.03, [0.075, 0.085, 0.11], [0, 0, 0, 0.5]);
    for (let i = 0; i < 6; i++) {
      const ly = h * 0.21 + i * (h * 0.078);
      mb.addBox(x, ly, frontZ + 0.018, w * 0.74, 0.030, 0.025, louverCol, down ? [0.32, 0.06, 0.06, 0.35] : [0.04, 0.08, 0.13, 0.35]);
    }

    // Glass HMI display + top status light bar
    mb.addBox(x - w * 0.20, h * 0.77, frontZ + 0.016, 0.34, 0.18, 0.025, [0.08, 0.10, 0.14], [ledEmis[0] * 0.45, ledEmis[1] * 0.45, ledEmis[2] * 0.45, 0.75]);
    mb.addBox(x, h - 0.15, frontZ + 0.02, w * 0.84, 0.040, 0.028, [ledEmis[0], ledEmis[1], ledEmis[2]], ledEmis);

    // Chilled-water supply & return header pipes descending into floor trench
    mb.addBox(x - 0.28, 0.52, frontZ + 0.045, 0.078, 0.96, 0.078, pipeCol, [pipeCol[0] * 0.28, pipeCol[1] * 0.28, pipeCol[2] * 0.28, 0.55]);
    mb.addBox(x + 0.28, 0.52, frontZ + 0.045, 0.078, 0.96, 0.078, pipeCol, [pipeCol[0] * 0.20, pipeCol[1] * 0.20, pipeCol[2] * 0.20, 0.55]);

    // Top exhaust fan shroud collar
    const shroudY = h - 0.05;
    const shroudCol = down ? [0.28, 0.16, 0.17] : [0.15, 0.17, 0.21];
    const shroudEmis = down ? [0.85, 0.22, 0.18, 0.85] : [0.10, 0.22, 0.34, 0.7];
    mb.addBox(x, shroudY, z, 0.86, 0.10, 0.09, shroudCol, shroudEmis);
    mb.addBox(x, shroudY + 0.01, z + 0.39, 0.86, 0.11, 0.08, shroudCol, shroudEmis);
    mb.addBox(x, shroudY + 0.01, z - 0.39, 0.86, 0.11, 0.08, shroudCol, shroudEmis);
    mb.addBox(x - 0.39, shroudY + 0.01, z, 0.08, 0.11, 0.70, shroudCol, shroudEmis);
    mb.addBox(x + 0.39, shroudY + 0.01, z, 0.08, 0.11, 0.70, shroudCol, shroudEmis);
    // Dark fan well interior
    mb.addBox(x, h - 0.095, z, 0.72, 0.02, 0.72, down ? [0.18, 0.06, 0.06] : [0.05, 0.065, 0.09], down ? [0.38, 0.08, 0.06, 0.2] : [0, 0, 0, 0.2]);
  }

  _buildGpuRackCabinet(mb, u, mode, boost) {
    const { x, z, w, h, d, uCount } = u;
    const isCrit = u.severity === 'critical';
    const isWarn = u.severity === 'warning';

    // Cohesive Apple Space-Black & Natural Titanium Hardware across all racks
    let frameCol = [0.205 + boost, 0.220 + boost, 0.258 + boost];
    let bayCol = [0.072, 0.080, 0.104];
    let bladeFace = [0.135, 0.148, 0.178];
    let slotGlow = [0.92, 0.92, 0.94]; // neutral white: colour on the model is reserved for state
    let manifoldCol = [0.42, 0.42, 0.44];
    let topCol = null;

    if (mode === 'cad') {
      if (isCrit) {
        // Keep sleek dark titanium chassis; illuminate LEDs & manifold in Apple Coral #ff453a
        // An impacted rack stays white. Its one red mark is the status strip along the top.
        topCol = [1.00, 0.23, 0.19];
      } else if (isWarn) {
        // Keep sleek brushed titanium chassis (never muddy olive-brown!); warm amber LEDs only
        topCol = [1.00, 0.66, 0.14];
      }
    } else if (mode === 'thermal') {
      const tc = tempToFlirRgb(u.tempC);
      const tcHot = tempToFlirRgb(u.tempC + 2.2);
      frameCol = [tc[0] * 0.82 + boost, tc[1] * 0.82 + boost, tc[2] * 0.88 + boost];
      bayCol = [tc[0] * 0.38, tc[1] * 0.38, tc[2] * 0.44];
      bladeFace = [tcHot[0] * 0.68, tcHot[1] * 0.68, tcHot[2] * 0.74];
      slotGlow = [tcHot[0] * 0.95, tcHot[1] * 0.95, tcHot[2] * 0.95];
      manifoldCol = tcHot;
    } else if (mode === 'power') {
      if (u.powerRedundancy === 'OVERLOADED' || u.powerRedundancy === 'NO_POWER') {
        frameCol = [0.225 + boost, 0.19, 0.195];
        slotGlow = [1.00, 0.28, 0.23];
      } else if (u.powerRedundancy === 'SINGLE_CORDED') {
        frameCol = [0.215 + boost, 0.215, 0.24];
        slotGlow = [1.00, 0.72, 0.24];
      } else {
        frameCol = [0.18 + boost, 0.23 + boost, 0.21 + boost];
        slotGlow = [0.22, 0.84, 0.46];
      }
    }

    // 1. Grounded plinth
    mb.addBox(x, 0.05, z, w + 0.06, 0.10, d + 0.06, [0.09, 0.10, 0.125], [0, 0, 0, 0.7]);

    // 2. Anodized Titanium outer chassis body
    const bodyH = h - 0.20;
    const bodyCy = 0.10 + bodyH * 0.5;
    mb.addBox(x, bodyCy, z - 0.04, w, bodyH, d - 0.08, frameCol, [0, 0, 0, 0.95]);

    // Front recessed server bay pillars & headers
    const fz = z + d * 0.5 - 0.04;
    mb.addBox(x - w * 0.44, bodyCy, fz, w * 0.12, bodyH, 0.09, frameCol, [0, 0, 0, 0.9]);
    mb.addBox(x + w * 0.44, bodyCy, fz, w * 0.12, bodyH, 0.09, frameCol, [0, 0, 0, 0.9]);
    mb.addBox(x, h - 0.14, fz, w, 0.09, 0.09, frameCol, [0, 0, 0, 0.9]);
    mb.addBox(x, 0.14, fz, w, 0.09, 0.09, frameCol, [0, 0, 0, 0.9]);

    // Smoked-glass recessed bay backplane
    mb.addBox(x, bodyCy, fz - 0.015, w * 0.76, bodyH - 0.14, 0.02, bayCol, [0, 0, 0, 0.2]);

    // 3. Horizontal U-blade server sleds + refined micro-LED telemetry strips
    const bayBottom = 0.23;
    const baySpan = bodyH - 0.28;
    const step = baySpan / uCount;
    const sledW = w * 0.66;
    for (let i = 0; i < uCount; i++) {
      const sy = bayBottom + (i + 0.5) * step;
      mb.addBox(x - 0.04, sy, fz + 0.01, sledW, step * 0.70, 0.035, bladeFace, [0, 0, 0, 0.55]);
      const glowScale = mode === 'thermal' ? 0.52 : isCrit ? 0.85 : isWarn ? 0.68 : 0.46;
      mb.addBox(
        x - 0.05,
        sy + step * 0.16,
        fz + 0.031,
        sledW * 0.84,
        0.014,
        0.012,
        slotGlow,
        [slotGlow[0] * glowScale, slotGlow[1] * glowScale, slotGlow[2] * glowScale, 0.28]
      );
    }

    // 4. Vertical liquid-cooling manifold bar
    mb.addBox(
      x + w * 0.32,
      bodyCy,
      fz + 0.022,
      0.044,
      bodyH - 0.22,
      0.040,
      manifoldCol,
      [manifoldCol[0] * 0.35, manifoldCol[1] * 0.35, manifoldCol[2] * 0.35, 0.55]
    );

    // 5. Top liquid manifold header block + top status micro-strip
    mb.addBox(x, h - 0.04, z - 0.04, w * 0.76, 0.11, d * 0.58, frameCol, [0, 0, 0, 0.9]);

    // Side vent slits, a rear cable chimney and a door handle: small parts that break up the
    // flat faces so a rack reads as equipment, not a block.
    for (let i = 0; i < 5; i++) {
      const vy = h * 0.30 + i * (h * 0.10);
      mb.addBox(x - w * 0.5 - 0.006, vy, z - 0.06, 0.012, 0.035, d * 0.56, bayCol, [0, 0, 0, 0.2]);
      mb.addBox(x + w * 0.5 + 0.006, vy, z - 0.06, 0.012, 0.035, d * 0.56, bayCol, [0, 0, 0, 0.2]);
    }
    mb.addBox(x, h + 0.09, z - d * 0.30, w * 0.34, 0.18, d * 0.20, frameCol, [0, 0, 0, 0.9]);
    mb.addBox(x - w * 0.40, h * 0.52, fz + 0.055, 0.03, 0.30, 0.03, bayCol, [0, 0, 0, 0.4]);
    mb.addBox(
      x,
      h - 0.08,
      fz + 0.048,
      w * 0.78,
      topCol ? 0.06 : 0.034,
      0.024,
      topCol || slotGlow,
      topCol
        ? [topCol[0], topCol[1], topCol[2], 0.75]
        : [slotGlow[0] * 0.72, slotGlow[1] * 0.72, slotGlow[2] * 0.72, 0.75]
    );
  }

  _buildPipesAndBusways(mb, mode) {
    const crac01 = this._units.get('CRAC-01');
    const crac02 = this._units.get('CRAC-02');
    const crac03 = this._units.get('CRAC-03');
    const pduA = this._units.get('PDU-A');
    const pduB = this._units.get('PDU-B');

    const c1Down = crac01 && crac01.status !== 'nominal';
    const c2Down = crac02 && crac02.status !== 'nominal';
    const c3Down = crac03 && crac03.status !== 'nominal';
    const pADown = pduA && pduA.status !== 'nominal';
    const pBDown = pduB && pduB.status !== 'nominal';

    const pipeR = mode === 'power' ? 0.034 : 0.046;
    const py = 0.048;

    // Refined titanium-silver conduits with soft Apple Sky / Coral pulses
    // Selecting a cooling unit or a power bus lights up its own runs and quiets the rest, so
    // you can see what it feeds.
    const sel = this._selectedId;
    const selIsPlant = typeof sel === 'string' && (sel.startsWith('CRAC-') || sel.startsWith('PDU-'));
    const emph = (id) => (selIsPlant ? (sel === id ? 1.0 : 0.30) : 0.72);
    const scaled = (c, k) => [c[0] * k, c[1] * k, c[2] * k];
    const coolStyle = (faulted, id) => {
      const k = emph(id);
      if (faulted) {
        return { base: [0.32, 0.12, 0.13], pulse: scaled([1.00, 0.28, 0.23], Math.max(k, 0.72)), kind: 3.0, k };
      }
      if (mode === 'power') {
        return { base: [0.12, 0.14, 0.18], pulse: scaled([0.30, 0.30, 0.32], k), kind: 2.0, k };
      }
      return { base: [0.13, 0.20, 0.28], pulse: scaled([0.95, 0.95, 0.97], k), kind: 2.0, k };
    };
    const thick = (s) => (s.k >= 1.0 ? 1.45 : 1.0);

    // CRAC-01 -> Zone A Spine (x = -3.08) + branches to RACK-A1..A4
    const s1 = coolStyle(c1Down, 'CRAC-01');
    mb.addPipePath([[0.2, py, -3.22], [0.2, py, -1.72], [-3.08, py, -1.72], [-3.08, py, 3.02]], pipeR * thick(s1), s1.base, s1.pulse, s1.kind);
    mb.addPipePath([[-3.08, py, 0.56], [-3.58, py, 0.56]], pipeR * 0.85 * thick(s1), s1.base, s1.pulse, s1.kind);
    mb.addPipePath([[-3.08, py, 0.56], [-2.42, py, 0.56]], pipeR * 0.85 * thick(s1), s1.base, s1.pulse, s1.kind);
    mb.addPipePath([[-3.08, py, 2.96], [-3.58, py, 2.96]], pipeR * 0.85 * thick(s1), s1.base, s1.pulse, s1.kind);
    mb.addPipePath([[-3.08, py, 2.96], [-2.42, py, 2.96]], pipeR * 0.85 * thick(s1), s1.base, s1.pulse, s1.kind);

    // CRAC-02 -> Zone B Primary Spine (x = 2.86) + branches to RACK-B1..B4 + spillover bridge to Zone A
    const s2 = coolStyle(c2Down, 'CRAC-02');
    const r2 = (c2Down ? pipeR * 1.15 : pipeR) * thick(s2);
    mb.addPipePath([[2.5, py, -3.22], [2.5, py, -1.24], [2.86, py, -1.24], [2.86, py, 3.04]], r2, s2.base, s2.pulse, s2.kind);
    mb.addPipePath([[2.86, py, 0.64], [2.42, py, 0.64]], r2 * 0.88, s2.base, s2.pulse, s2.kind);
    mb.addPipePath([[2.86, py, 0.64], [3.58, py, 0.64]], r2 * 0.88, s2.base, s2.pulse, s2.kind);
    mb.addPipePath([[2.86, py, 3.04], [2.42, py, 3.04]], r2 * 0.88, s2.base, s2.pulse, s2.kind);
    mb.addPipePath([[2.86, py, 3.04], [3.58, py, 3.04]], r2 * 0.88, s2.base, s2.pulse, s2.kind);
    // CRAC-02 secondary spillover bridge to Zone A
    const s2Bridge = c2Down
      ? { base: [0.28, 0.20, 0.12], pulse: [1.00, 0.70, 0.24], kind: 3.4, k: emph('CRAC-02') }
      : coolStyle(false, 'CRAC-02');
    mb.addPipePath([[2.5, py, -1.24], [-2.88, py, -1.24], [-2.88, py, 0.68]], pipeR * 0.82, s2Bridge.base, s2Bridge.pulse, s2Bridge.kind);

    // CRAC-03 -> Zone B Secondary Spine (x = 3.14)
    const s3 = coolStyle(c3Down, 'CRAC-03');
    mb.addPipePath([[4.8, py, -3.22], [4.8, py, -1.72], [3.14, py, -1.72], [3.14, py, 2.94]], pipeR * 0.92 * thick(s3), s3.base, s3.pulse, s3.kind);

    // Overhead Power Busways (Bus-A at y = 2.66, Bus-B at y = 2.80)
    const busR = mode === 'power' ? 0.054 : 0.030;
    const busStyle = (faulted, otherFaulted, id) => {
      const k = emph(id);
      if (faulted) {
        return { base: [0.32, 0.12, 0.13], pulse: scaled([1.00, 0.28, 0.23], Math.max(k, 0.72)), kind: 3.0, k };
      }
      if (otherFaulted) {
        return { base: [0.28, 0.20, 0.12], pulse: [1.00, 0.70, 0.24], kind: 3.4, k };
      }
      if (mode === 'power') {
        return { base: [0.13, 0.25, 0.19], pulse: scaled([0.22, 0.86, 0.46], k), kind: 2.4, k };
      }
      if (mode === 'thermal') {
        return { base: [0.09, 0.12, 0.20], pulse: scaled([0.30, 0.30, 0.32], k), kind: 2.4, k };
      }
      return { base: [0.18, 0.20, 0.24], pulse: scaled([0.95, 0.95, 0.97], k * 0.8), kind: 2.4, k };
    };

    const bA = busStyle(pADown, pBDown, 'PDU-A');
    const yA = 2.66;
    mb.addPipePath([[-4.6, yA, -3.8], [-4.6, yA, -2.35], [3.16, yA, -2.35]], busR * thick(bA), bA.base, bA.pulse, bA.kind);
    mb.addPipePath([[-3.16, yA, -2.35], [-3.16, yA, 3.05]], busR, bA.base, bA.pulse, bA.kind);
    mb.addPipePath([[3.16, yA, -2.35], [3.16, yA, 3.05]], busR * 0.88, bA.base, bA.pulse, bA.kind);

    const bB = busStyle(pBDown, pADown, 'PDU-B');
    const yB = 2.80;
    mb.addPipePath([[-2.3, yB, -3.8], [-2.3, yB, -2.05], [-2.84, yB, -2.05], [-2.84, yB, 3.05]], busR * 0.88, bB.base, bB.pulse, bB.kind);
    mb.addPipePath([[-2.3, yB, -2.05], [2.84, yB, -2.05], [2.84, yB, 3.05]], busR * thick(bB), bB.base, bB.pulse, bB.kind);

    // Slim overhead tap drops into every GPU rack
    for (const u of this._units.values()) {
      if (u.kind !== 'rack') continue;
      const tapX = u.zone === 'ZONE-A' ? -3.16 : 2.84;
      const tapY = u.zone === 'ZONE-A' ? yA : yB;
      const tapStyle = u.zone === 'ZONE-A' ? bA : bB;
      mb.addPipePath([[tapX, tapY, u.z - 0.12], [u.x, tapY, u.z - 0.12], [u.x, u.h, u.z - 0.12]], busR * 0.62, tapStyle.base, tapStyle.pulse, tapStyle.kind);
    }
  }

  // -------------------------------------------------------------------------
  // Dynamic Volumetric & Floor FX Mesh (Shockwaves, Selection Rings, Heat Plumes)
  // -------------------------------------------------------------------------
  _rebuildFxMesh() {
    const mb = new MeshBuilder();
    const mode = this._viewMode;

    let phaseIdx = 0;
    for (const u of this._units.values()) {
      // 2. Selection & Hover Floor Reticle Rings
      const isSel = this._selectedId === u.id;
      const isHov = this._hoveredId === u.id && !isSel;
      if (isSel || isHov) {
        const rx = u.w * 0.84;
        const rz = u.d * 0.84;
        const y = isSel ? 0.016 : 0.014;
        const isFault = u.status !== 'nominal' || u.severity === 'critical';
        const ringCol = isSel
          ? (isFault ? [1.00, 0.23, 0.19, 0.95] : [1.00, 1.00, 1.00, 0.92])
          : [0.85, 0.85, 0.88, 0.45];
        mb.pushQuad(
          [u.x - rx, y, u.z + rz],
          [u.x + rx, y, u.z + rz],
          [u.x + rx, y, u.z - rz],
          [u.x - rx, y, u.z - rz],
          [0, 1, 0],
          [0, 0], [1, 0], [1, 1], [0, 1],
          ringCol,
          [2.0, isSel ? 1.0 : 0.0, 0, 0]
        );
      }

      // 3. 3D Rising Thermal Aura / Volumetric Heat Column above hot racks (>= 29.5°C)
      if (u.kind === 'rack' && u.tempC >= 29.5) {
        const heatFactor = clamp((u.tempC - 29.0) / 5.5, 0.30, 1.0);
        const alpha = (mode === 'thermal' ? 0.56 : 0.42) * heatFactor;
        const col = u.tempC >= 31.5 ? [1.00, 0.29, 0.23, alpha] : [1.00, 0.56, 0.22, alpha];
        const y0 = u.h * 0.55;
        const y1 = u.h + 1.15 + heatFactor * 0.45;
        const hw = u.w * 0.64;
        const hd = u.d * 0.64;
        const seed = (u.x * 1.7 + u.z * 2.3);

        // Three crossed vertical plume sheets so plume looks volumetric from every orbital angle
        const addPlumeQuad = (p0, p1, p2, p3, phaseOff = 0) => {
          mb.pushQuad(p0, p1, p2, p3, [0, 1, 0], [0, 0], [1, 0], [1, 1], [0, 1], col, [3.0, seed + phaseOff, 0, 0]);
        };

        addPlumeQuad([u.x - hw, y0, u.z], [u.x + hw, y0, u.z], [u.x + hw * 1.18, y1, u.z], [u.x - hw * 1.18, y1, u.z], 0.0);
        addPlumeQuad([u.x, y0, u.z - hd], [u.x, y0, u.z + hd], [u.x, y1, u.z + hd * 1.18], [u.x, y1, u.z - hd * 1.18], 1.1);
        const dg = hw * 0.82;
        addPlumeQuad([u.x - dg, y0, u.z - dg], [u.x + dg, y0, u.z + dg], [u.x + dg * 1.15, y1, u.z + dg * 1.15], [u.x - dg * 1.15, y1, u.z - dg * 1.15], 2.2);
      }
    }

    const data = mb.toFloat32();
    this._fxVertCount = data.length / 16;
    if (this.gl) {
      const gl = this.gl;
      gl.bindBuffer(gl.ARRAY_BUFFER, this._fxVbo);
      gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW);
    }
    this._fxDirty = false;
  }

  // -------------------------------------------------------------------------
  // Camera Update, Projection & Raycasting
  // -------------------------------------------------------------------------
  _updateCameraMatrices() {
    const w = Math.max(1, this._cssWidth);
    const h = Math.max(1, this._cssHeight);
    const aspect = w / h;

    // Aspect-aware distance scaling so full hall never clips horizontally on narrow panes
    const aspectScale = aspect < 1.32 ? clamp(1.32 / Math.max(aspect, 0.58), 1.0, 1.72) : 1.0;
    // The lens is narrow (16 degrees) and the camera far back, which gives a near-isometric
    // view. LENS_PULLBACK keeps the presets' distances meaning what they meant at 38 degrees.
    const LENS_PULLBACK = 2.45;
    const effDist = this._camDist * aspectScale * LENS_PULLBACK;

    const cosP = Math.cos(this._camPitch);
    const sinP = Math.sin(this._camPitch);
    const sinY = Math.sin(this._camYaw);
    const cosY = Math.cos(this._camYaw);

    this._eye[0] = this._camTarget[0] + effDist * cosP * sinY;
    this._eye[1] = this._camTarget[1] + effDist * sinP;
    this._eye[2] = this._camTarget[2] + effDist * cosP * cosY;

    mat4Perspective(this._projMat, (16 * Math.PI) / 180, aspect, 1.0, 220.0);
    mat4LookAt(this._viewMat, this._eye, this._camTarget, [0, 1, 0]);
    mat4Multiply(this._viewProjMat, this._projMat, this._viewMat);
    mat4Invert(this._invViewProjMat, this._viewProjMat);
  }

  _projectPoint(wx, wy, wz) {
    const m = this._viewProjMat;
    const cx = m[0] * wx + m[4] * wy + m[8] * wz + m[12];
    const cy = m[1] * wx + m[5] * wy + m[9] * wz + m[13];
    const cz = m[2] * wx + m[6] * wy + m[10] * wz + m[14];
    const cw = m[3] * wx + m[7] * wy + m[11] * wz + m[15];
    if (cw <= 0.1) {
      return { x: -9999, y: -9999, visible: false, depth: 9999 };
    }
    const ndcX = cx / cw;
    const ndcY = cy / cw;
    const ndcZ = cz / cw;
    const x = (ndcX * 0.5 + 0.5) * this._cssWidth;
    const y = (0.5 - ndcY * 0.5) * this._cssHeight;
    const visible =
      ndcZ >= -1.0 &&
      ndcZ <= 1.0 &&
      x >= -10 &&
      x <= this._cssWidth + 10 &&
      y >= -10 &&
      y <= this._cssHeight + 10;
    return { x, y, visible, depth: cw };
  }

  _emitProjectedLabels(force = false) {
    const cb = this.options.onProjectLabels;
    if (typeof cb !== 'function' || this._cssWidth <= 0 || this._cssHeight <= 0) return;

    const labels = [];
    for (const spec of CABINET_SPECS) {
      const u = this._units.get(spec.id);
      const p = this._projectPoint(u.x, u.h + 0.35, u.z);
      labels.push({
        id: u.id,
        x: Math.round(p.x * 10) / 10,
        y: Math.round(p.y * 10) / 10,
        visible: p.visible,
        depth: Math.round(p.depth * 100) / 100,
      });
    }

    // Capsule-aware vertical de-collision so neighboring 3D pins never touch
    const byDepth = [...labels].filter((l) => l.visible).sort((a, b) => a.depth - b.depth);
    for (let pass = 0; pass < 2; pass++) {
      for (let i = 0; i < byDepth.length; i++) {
        for (let j = i + 1; j < byDepth.length; j++) {
          const front = byDepth[i];
          const back = byDepth[j];
          const dx = Math.abs(front.x - back.x);
          const dy = Math.abs(front.y - back.y);
          if (dx < 114 && dy < 24) {
            const push = (24 - dy) * 0.92;
            if (back.y <= front.y) back.y = Math.round((back.y - push) * 10) / 10;
            else back.y = Math.round((back.y + push) * 10) / 10;
          }
        }
      }
    }

    if (!force && this._lastEmittedLabels) {
      let maxDiff = 0;
      for (let i = 0; i < labels.length; i++) {
        const a = labels[i];
        const b = this._lastEmittedLabels[i];
        if (a.visible !== b.visible) {
          maxDiff = 999;
          break;
        }
        maxDiff = Math.max(maxDiff, Math.abs(a.x - b.x), Math.abs(a.y - b.y));
      }
      if (maxDiff < 0.2) {
        this._labelsDirty = false;
        return;
      }
    }

    this._lastEmittedLabels = labels;
    this._labelsDirty = false;
    cb(labels);
  }

  _raycastCabinet(clientX, clientY) {
    if (!this.canvas || this._cssWidth <= 0 || this._cssHeight <= 0) return null;
    const rect = this.canvas.getBoundingClientRect();
    const mx = clientX - rect.left;
    const my = clientY - rect.top;
    if (mx < 0 || my < 0 || mx > rect.width || my > rect.height) return null;

    const ndcX = (mx / rect.width) * 2.0 - 1.0;
    const ndcY = 1.0 - (my / rect.height) * 2.0;

    const inv = this._invViewProjMat;
    const unproj = (nz) => {
      const x = inv[0] * ndcX + inv[4] * ndcY + inv[8] * nz + inv[12];
      const y = inv[1] * ndcX + inv[5] * ndcY + inv[9] * nz + inv[13];
      const z = inv[2] * ndcX + inv[6] * ndcY + inv[10] * nz + inv[14];
      const w = inv[3] * ndcX + inv[7] * ndcY + inv[11] * nz + inv[15] || 1;
      return [x / w, y / w, z / w];
    };

    const nearPt = unproj(-1.0);
    const farPt = unproj(1.0);
    let rdx = farPt[0] - nearPt[0];
    let rdy = farPt[1] - nearPt[1];
    let rdz = farPt[2] - nearPt[2];
    const rLen = Math.hypot(rdx, rdy, rdz) || 1;
    const rd = [rdx / rLen, rdy / rLen, rdz / rLen];

    let closestId = null;
    let closestT = Infinity;

    for (const u of this._units.values()) {
      const hw = u.w * 0.54;
      const hd = u.d * 0.54;
      const hitT = intersectRayAABB(
        nearPt,
        rd,
        [u.x - hw, 0.0, u.z - hd],
        [u.x + hw, u.h + 0.08, u.z + hd]
      );
      if (hitT !== null && hitT < closestT) {
        closestT = hitT;
        closestId = u.id;
      }
    }
    return closestId;
  }

  // -------------------------------------------------------------------------
  // Pointer & Wheel Event Handling
  // -------------------------------------------------------------------------
  _bindEvents() {
    this._onPointerDown = (e) => {
      if (this._destroyed) return;
      this._pointerDown = true;
      this._lastInputAt = performance.now() / 1000;
      this._pointerId = e.pointerId;
      this._downX = e.clientX;
      this._downY = e.clientY;
      this._lastX = e.clientX;
      this._lastY = e.clientY;
      this._wasDragged = false;
      this._dragMode = e.button === 2 || e.button === 1 || e.shiftKey ? 'pan' : 'orbit';
      try {
        this.canvas.setPointerCapture(e.pointerId);
      } catch (_) {}
      this.canvas.style.cursor = 'grabbing';
    };

    this._onPointerMove = (e) => {
      if (this._destroyed) return;
      if (this._pointerDown && e.pointerId === this._pointerId) {
        const dx = e.clientX - this._lastX;
        const dy = e.clientY - this._lastY;
        this._lastX = e.clientX;
        this._lastY = e.clientY;

        if (Math.hypot(e.clientX - this._downX, e.clientY - this._downY) > 4) {
          this._wasDragged = true;
        }

        if (this._dragMode === 'orbit') {
          this._goalYaw -= dx * 0.0065;
          this._goalPitch = clamp(this._goalPitch + dy * 0.0058, 0.18, 1.48);
        } else {
          const panScale = this._camDist * 0.0014;
          const cosY = Math.cos(this._camYaw);
          const sinY = Math.sin(this._camYaw);
          // Pan along ground plane right & forward vectors
          this._goalTarget[0] = clamp(this._goalTarget[0] - (dx * cosY + dy * sinY) * panScale, -6.5, 6.5);
          this._goalTarget[2] = clamp(this._goalTarget[2] - (-dx * sinY + dy * cosY) * panScale, -5.5, 5.5);
        }
        this._labelsDirty = true;
        return;
      }

      const hit = this._raycastCabinet(e.clientX, e.clientY);
      if (hit !== this._hoveredId) {
        this._hoveredId = hit;
        this._sceneDirty = true;
        this._fxDirty = true;
        this.canvas.style.cursor = hit ? 'pointer' : 'grab';
        if (typeof this.options.onHover === 'function') {
          this.options.onHover(hit);
        }
      }
    };

    this._onPointerUp = (e) => {
      if (this._destroyed) return;
      if (this._pointerDown && e.pointerId === this._pointerId) {
        const wasClick = !this._wasDragged && e.button === 0;
        this._pointerDown = false;
        this._pointerId = null;
        try {
          this.canvas.releasePointerCapture(e.pointerId);
        } catch (_) {}

        if (wasClick) {
          const hit = this._raycastCabinet(e.clientX, e.clientY);
          if (hit && typeof this.options.onSelect === 'function') {
            this.options.onSelect(hit);
          }
        }
        this.canvas.style.cursor = this._hoveredId ? 'pointer' : 'grab';
      }
    };

    this._onPointerLeave = () => {
      if (this._destroyed || this._pointerDown) return;
      if (this._hoveredId !== null) {
        this._hoveredId = null;
        this._sceneDirty = true;
        this._fxDirty = true;
        this.canvas.style.cursor = 'grab';
        if (typeof this.options.onHover === 'function') {
          this.options.onHover(null);
        }
      }
    };

    this._onWheel = (e) => {
      if (this._destroyed) return;
      e.preventDefault();
      const factor = Math.exp(clamp(e.deltaY, -120, 120) * 0.0011);
      this._goalDist = clamp(this._goalDist * factor, 4.8, 28.0);
      this._labelsDirty = true;
    };

    this._onContextMenu = (e) => e.preventDefault();
    this._onWindowResize = () => this.resize();

    this.canvas.style.cursor = 'grab';
    this.canvas.style.touchAction = 'none';
    this.canvas.addEventListener('pointerdown', this._onPointerDown);
    this.canvas.addEventListener('pointermove', this._onPointerMove);
    this.canvas.addEventListener('pointerup', this._onPointerUp);
    this.canvas.addEventListener('pointercancel', this._onPointerUp);
    this.canvas.addEventListener('pointerleave', this._onPointerLeave);
    this.canvas.addEventListener('wheel', this._onWheel, { passive: false });
    this.canvas.addEventListener('contextmenu', this._onContextMenu);
    if (typeof window !== 'undefined') {
      window.addEventListener('resize', this._onWindowResize);
    }
  }

  _unbindEvents() {
    if (!this.canvas) return;
    this.canvas.removeEventListener('pointerdown', this._onPointerDown);
    this.canvas.removeEventListener('pointermove', this._onPointerMove);
    this.canvas.removeEventListener('pointerup', this._onPointerUp);
    this.canvas.removeEventListener('pointercancel', this._onPointerUp);
    this.canvas.removeEventListener('pointerleave', this._onPointerLeave);
    this.canvas.removeEventListener('wheel', this._onWheel);
    this.canvas.removeEventListener('contextmenu', this._onContextMenu);
    if (typeof window !== 'undefined') {
      window.removeEventListener('resize', this._onWindowResize);
    }
  }

  // -------------------------------------------------------------------------
  // Main 60fps Render Loop
  // -------------------------------------------------------------------------
  _tick(now) {
    if (this._destroyed) return;
    this._rafId = requestAnimationFrame(this._tick);

    const dt = Math.min((now - this._lastFrameTime) * 0.001, 0.06);
    this._lastFrameTime = now;
    const elapsed = (now - this._startTime) * 0.001;

    // Auto-sync canvas layout dimensions if container resized
    const cw = this.canvas.clientWidth;
    const ch = this.canvas.clientHeight;
    if (cw > 0 && ch > 0 && (cw !== this._cssWidth || ch !== this._cssHeight)) {
      this.resize();
    }

    // A slow drift while nobody is steering, so the hall is never a still image.
    if (this._stillMotion === undefined) {
      this._stillMotion =
        typeof window !== 'undefined' &&
        !!window.matchMedia &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    }
    if (!this._pointerDown && !this._stillMotion) {
      const nowS = performance.now() / 1000;
      if (nowS - (this._lastInputAt || 0) > 3.5) {
        const sway = Math.sin(nowS * 0.17) * 0.035;
        this._goalYaw += sway - (this._idleSway || 0);
        this._idleSway = sway;
      }
    }

    // Smooth critically-damped camera interpolation
    const ease = 1.0 - Math.exp(-4.2 * dt);
    let camMoved = false;
    const dYaw = this._goalYaw - this._camYaw;
    const dPitch = this._goalPitch - this._camPitch;
    const dDist = this._goalDist - this._camDist;
    const dTx = this._goalTarget[0] - this._camTarget[0];
    const dTy = this._goalTarget[1] - this._camTarget[1];
    const dTz = this._goalTarget[2] - this._camTarget[2];

    if (
      Math.abs(dYaw) > 1e-4 ||
      Math.abs(dPitch) > 1e-4 ||
      Math.abs(dDist) > 1e-4 ||
      Math.abs(dTx) > 1e-4 ||
      Math.abs(dTy) > 1e-4 ||
      Math.abs(dTz) > 1e-4
    ) {
      this._camYaw += dYaw * ease;
      this._camPitch += dPitch * ease;
      this._camDist += dDist * ease;
      this._camTarget[0] += dTx * ease;
      this._camTarget[1] += dTy * ease;
      this._camTarget[2] += dTz * ease;
      this._updateCameraMatrices();
      camMoved = true;
    }

    // Update CDU top exhaust fan rotor velocities & angles (grinds to a halt when offline!)
    for (const id of ['CRAC-01', 'CRAC-02', 'CRAC-03']) {
      const cdu = this._units.get(id);
      const targetSpeed = cdu.status === 'nominal' ? 7.4 : cdu.status === 'degraded' ? 2.2 : 0.0;
      cdu.fanSpeed = mix(cdu.fanSpeed, targetSpeed, 1.0 - Math.exp(-3.8 * dt));
      cdu.fanAngle = (cdu.fanAngle + cdu.fanSpeed * dt) % (Math.PI * 2);
    }

    if (this.gl) {
      this._renderWebGL2(elapsed);
    } else if (this.ctx2d) {
      this._renderFallback2D();
    }

    if (camMoved || this._labelsDirty) {
      this._emitProjectedLabels(false);
    }
  }

  _renderWebGL2(elapsed) {
    const gl = this.gl;
    if (this._sceneDirty) this._rebuildSceneMesh();
    if (this._fxDirty) this._rebuildFxMesh();

    // Update per-unit uniform array for floor contact shadows + FLIR floor heat map
    let idx = 0;
    for (const spec of CABINET_SPECS) {
      const u = this._units.get(spec.id);
      this._unitUniformData[idx * 4 + 0] = u.x;
      this._unitUniformData[idx * 4 + 1] = u.z;
      this._unitUniformData[idx * 4 + 2] = u.tempC;
      this._unitUniformData[idx * 4 + 3] = u.w * 0.5;
      idx++;
    }

    // Transparent canvas clear so Apple Studio radial backdrop shines around the floating 3D slab
    gl.clearColor(0.0, 0.0, 0.0, 0.0);
    gl.depthMask(true);
    gl.disable(gl.BLEND);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

    // Pass 1: Raised Perforated Architectural Floor Top Plane
    gl.useProgram(this._floorProg);
    gl.uniformMatrix4fv(this._uFloor.viewProj, false, this._viewProjMat);
    gl.uniform3fv(this._uFloor.camPos, this._eye);
    gl.uniform1f(this._uFloor.time, elapsed);
    gl.uniform1i(this._uFloor.viewMode, this._viewMode === 'thermal' ? 1 : this._viewMode === 'power' ? 2 : 0);
    gl.uniform2fv(this._uFloor.zoneAlert, this._noZoneAlert || (this._noZoneAlert = new Float32Array(2)));
    gl.uniform4fv(this._uFloor.units, this._unitUniformData);
    gl.bindVertexArray(this._floorVao);
    gl.drawArrays(gl.TRIANGLES, 0, 6);

    // Pass 2: Opaque Multi-Part Cabinets, Pipes, Overhead Busways & Spinning CDU Fans
    gl.useProgram(this._solidProg);
    gl.uniformMatrix4fv(this._uSolid.viewProj, false, this._viewProjMat);
    gl.uniformMatrix4fv(this._uSolid.model, false, this._identMat);
    gl.uniform3fv(this._uSolid.camPos, this._eye);
    gl.uniform1f(this._uSolid.time, elapsed);

    gl.bindVertexArray(this._hallVao);
    gl.drawArrays(gl.TRIANGLES, 0, this._hallVertCount);

    // Draw 3D spinning top exhaust fan rotors for CRAC-01..03
    for (const id of ['CRAC-01', 'CRAC-02', 'CRAC-03']) {
      const cdu = this._units.get(id);
      const isFault = cdu.status !== 'nominal';
      mat4TranslateRotateY(this._fanMat, cdu.x, cdu.h - 0.075, cdu.z, cdu.fanAngle);
      gl.uniformMatrix4fv(this._uSolid.model, false, this._fanMat);
      gl.bindVertexArray(isFault ? this._fanFaultVao : this._fanNominalVao);
      gl.drawArrays(gl.TRIANGLES, 0, isFault ? this._fanFaultCount : this._fanNominalCount);
    }

    // Pass 3: Translucent Volumetric & Floor FX (Shockwaves, Selection Rings, Heat Plumes)
    if (this._fxVertCount > 0) {
      gl.disable(gl.CULL_FACE);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      gl.depthMask(false);
      gl.useProgram(this._fxProg);
      gl.uniformMatrix4fv(this._uFx.viewProj, false, this._viewProjMat);
      gl.uniform1f(this._uFx.time, elapsed);
      gl.bindVertexArray(this._fxVao);
      gl.drawArrays(gl.TRIANGLES, 0, this._fxVertCount);
      gl.depthMask(true);
      gl.disable(gl.BLEND);
      gl.enable(gl.CULL_FACE);
    }

    gl.bindVertexArray(null);
  }

  // Clean 2D Canvas Perspective Fallback if WebGL2 is unavailable
  _renderFallback2D() {
    const ctx = this.ctx2d;
    const w = this.canvas.width;
    const h = this.canvas.height;
    ctx.save();
    ctx.scale(this._dpr, this._dpr);
    ctx.fillStyle = '#050506';
    ctx.fillRect(0, 0, this._cssWidth, this._cssHeight);

    const poly = (pts3d, fill, stroke) => {
      const p2 = pts3d.map((p) => this._projectPoint(p[0], p[1], p[2]));
      if (p2.some((p) => p.depth >= 999)) return;
      ctx.beginPath();
      p2.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
      ctx.closePath();
      if (fill) {
        ctx.fillStyle = fill;
        ctx.fill();
      }
      if (stroke) {
        ctx.strokeStyle = stroke;
        ctx.lineWidth = 1;
        ctx.stroke();
      }
    };

    // Floor slab
    poly([[-6.15, 0, 4.50], [6.35, 0, 4.50], [6.35, 0, -5.10], [-6.15, 0, -5.10]], '#0e0e10', '#34343a');

    // Depth-sorted cabinets
    const sorted = [...this._units.values()].sort((a, b) => {
      const da = Math.hypot(a.x - this._eye[0], a.z - this._eye[2]);
      const db = Math.hypot(b.x - this._eye[0], b.z - this._eye[2]);
      return db - da;
    });

    for (const u of sorted) {
      const hw = u.w * 0.5, hd = u.d * 0.5;
      const crit = u.status !== 'nominal' || u.severity === 'critical';
      const stroke = crit ? '#ff3b30' : this._selectedId === u.id ? '#ffffff' : '#6f6f79';
      poly([[u.x - hw, 0, u.z + hd], [u.x + hw, 0, u.z + hd], [u.x + hw, u.h, u.z + hd], [u.x - hw, u.h, u.z + hd]], crit ? '#3a1210' : '#d4d4d8', stroke);
      poly([[u.x - hw, u.h, u.z + hd], [u.x + hw, u.h, u.z + hd], [u.x + hw, u.h, u.z - hd], [u.x - hw, u.h, u.z - hd]], crit ? '#5a1a16' : '#f4f4f5', stroke);
    }
    ctx.restore();
  }
}
