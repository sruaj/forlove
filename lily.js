(() => {
  "use strict";

  const canvas = document.getElementById("lilyCanvas");
  const ctx = canvas.getContext("2d", { alpha: false });

  // --- Deterministic PRNG ---
  function mulberry32(seed) {
    let t = seed >>> 0;
    return () => {
      t += 0x6d2b79f5;
      let r = Math.imul(t ^ (t >>> 15), 1 | t);
      r ^= r + Math.imul(r ^ (r >>> 7), 61 | r);
      return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
    };
  }

  const rand = mulberry32(20261129);

  // --- 3D Helpers ---
  function rotateEuler(x, y, z, rx, ry, rz) {
    const cx = Math.cos(rx), sx = Math.sin(rx);
    const cy = Math.cos(ry), sy = Math.sin(ry);
    const cz = Math.cos(rz), sz = Math.sin(rz);

    // X
    let y1 = y * cx - z * sx;
    let z1 = y * sx + z * cx;
    // Y
    let x2 = x * cy + z1 * sy;
    let z2 = -x * sy + z1 * cy;
    // Z
    let x3 = x2 * cz - y1 * sz;
    let y3 = x2 * sz + y1 * cz;

    return [x3, y3, z2];
  }

  function lerp(a, b, t) {
    return a + (b - a) * t;
  }

  function clamp(v, lo, hi) {
    return v < lo ? lo : v > hi ? hi : v;
  }

  function rgb(r, g, b, a = 1) {
    return `rgba(${r | 0},${g | 0},${b | 0},${a.toFixed(3)})`;
  }

  function mixColor(c1, c2, t) {
    const k = clamp(t, 0, 1);
    return [
      lerp(c1[0], c2[0], k),
      lerp(c1[1], c2[1], k),
      lerp(c1[2], c2[2], k)
    ];
  }

  // --- Geometry Collections ---
  // Each primitive is transformed every frame into screen space and depth-sorted.
  // Types: "line" (short directional stroke), "cilia" (fuzzy edge hair), "anther" (pollen pod), "dot"
  const primitives = [];
  const bridgeAnchors = []; // Candidate points for horizontal point-line streaks
  const horizontalBridges = []; // { aIdx, bIdx, alpha } or { anchorIdx, len, alpha }

  // Store bloom metadata so each bloom sways cohesively with slight phase lag
  const blooms = [];

  function addPrimitive(p) {
    const idx = primitives.length;
    primitives.push(p);
    return idx;
  }

  // Build one Stargazer Lily head in local coordinates, then attach to a bloom node
  function buildStargazerLily(spec) {
    const bloomIndex = blooms.length;
    blooms.push({
      cx: spec.x,
      cy: spec.y,
      cz: spec.z,
      rx: spec.rx,
      ry: spec.ry,
      rz: spec.rz,
      scale: spec.scale,
      phase: spec.phase,
      swayAmp: spec.swayAmp || 1.0,
      breathAmp: spec.breathAmp ?? 0.045,
      isDrooping: !!spec.isDrooping
    });

    const isDroop = !!spec.isDrooping;
    const petalCount = isDroop ? 5 : 6;
    const uSteps = isDroop ? 24 : 36;
    const vSteps = isDroop ? 15 : 24;
    const petalLen = isDroop ? 92 : 140;
    const petalMaxW = isDroop ? 24 : 43;

    // Color palette
    const cThroat = isDroop ? [168, 198, 56] : [188, 224, 52];
    const cMid = isDroop ? [196, 178, 72] : [214, 14, 78];
    const cDeep = isDroop ? [132, 118, 44] : [148, 8, 52];
    const cRim = isDroop ? [238, 232, 168] : [255, 226, 240];
    const cSpot = [48, 2, 18];

    for (let p = 0; p < petalCount; p++) {
      const baseAngle = (p / petalCount) * Math.PI * 2 + (isDroop ? 0.3 : 0.12);
      const isOuter = p % 2 === 0;
      const tiltOut = isDroop
        ? 0.24 + (rand() - 0.5) * 0.08
        : (isOuter ? 0.96 : 0.86) + (rand() - 0.5) * 0.06;

      // Deterministic spot centers on each petal
      const spots = [];
      const spotCount = isDroop ? 8 : 26;
      for (let s = 0; s < spotCount; s++) {
        spots.push({
          u: 0.16 + rand() * 0.54,
          v: (rand() - 0.5) * 1.25,
          r: 0.028 + rand() * 0.036
        });
      }

      const cosA = Math.cos(baseAngle);
      const sinA = Math.sin(baseAngle);

      function evalPetalPoint(u, v) {
        // Width envelope: narrow throat -> lush mid-petal -> pointed tip
        const widthEnv =
          Math.pow(Math.sin(Math.pow(u, 0.72) * Math.PI), 0.82) *
          (1 - 0.12 * u) *
          (isOuter ? 0.94 : 1.06);
        const halfW = petalMaxW * widthEnv;
        const localW = v * halfW;

        // Radial curve + outward reflex near tip + ruffled edge waves
        const reach = u * petalLen;
        const cupCurve = Math.sin(u * Math.PI * 0.78) * (isDroop ? 16 : 26);
        const reflex = u > 0.58 ? -Math.pow((u - 0.58) / 0.42, 1.85) * (isDroop ? 10 : 34) : 0;
        const midribFold = (1 - Math.abs(v)) * 6.5 * Math.sin(u * Math.PI);
        const ruffle =
          Math.sin(u * 18.5 + p * 2.1) * Math.pow(Math.abs(v), 1.7) * (isDroop ? 3.5 : 6.2);

        // Local petal coords before rotating around flower axis
        const rDist = Math.sin(tiltOut) * reach + cupCurve * 0.35 + reflex * 0.45;
        const zElev =
          Math.cos(tiltOut) * reach +
          cupCurve +
          reflex +
          midribFold +
          ruffle -
          Math.abs(v) * halfW * 0.18;

        const px = rDist * cosA - localW * sinA;
        const py = rDist * sinA + localW * cosA;
        const pz = -zElev;
        return [px, py, pz];
      }

      for (let iu = 1; iu <= uSteps; iu++) {
        const u = iu / uSteps;
        for (let iv = 0; iv <= vSteps; iv++) {
          const v = (iv / vSteps) * 2 - 1;
          // Jitter slightly so there is no rigid grid look
          const ju = clamp(u + (rand() - 0.5) * (0.65 / uSteps), 0.02, 1);
          const jv = clamp(v + (rand() - 0.5) * (0.7 / vSteps), -1, 1);

          const [px, py, pz] = evalPetalPoint(ju, jv);
          const [px2, py2, pz2] = evalPetalPoint(clamp(ju + 0.055, 0, 1), jv);

          // Determine organic color
          const absV = Math.abs(jv);
          let col;
          if (ju < 0.30) {
            const k = clamp((ju - 0.06) / 0.24, 0, 1);
            col = mixColor(cThroat, cMid, k * k);
          } else {
            const shade = 0.25 + 0.45 * absV + 0.25 * Math.sin(ju * 10 + p);
            col = mixColor(cMid, cDeep, clamp(shade * 0.65, 0, 1));
          }

          // Bright white-pink midrib highlight & luminous ruffled rim
          const rimMix = clamp((absV - 0.72) / 0.28, 0, 1);
          const tipMix = clamp((ju - 0.84) / 0.16, 0, 1);
          const edgeGlow = Math.max(rimMix, tipMix * 0.85);
          col = mixColor(col, cRim, edgeGlow * (isDroop ? 0.6 : 0.88));

          // Central vein glow near midrib
          if (absV < 0.12 && ju > 0.18 && ju < 0.86) {
            col = mixColor(col, isDroop ? [230, 224, 140] : [255, 165, 200], 0.28);
          }

          // Dark Stargazer spots
          let isSpot = false;
          for (let s = 0; s < spots.length; s++) {
            const sp = spots[s];
            const du = ju - sp.u;
            const dv = (jv - sp.v) * 0.55;
            if (du * du + dv * dv < sp.r * sp.r) {
              isSpot = true;
              break;
            }
          }
          if (isSpot) {
            col = mixColor(col, cSpot, isDroop ? 0.55 : 0.88);
          }

          const primIdx = addPrimitive({
            kind: "line",
            bloomIndex,
            x1: px,
            y1: py,
            z1: pz,
            x2: px2,
            y2: py2,
            z2: pz2,
            r: col[0],
            g: col[1],
            b: col[2],
            a: isSpot ? 0.88 : 0.52 + (1 - absV) * 0.26 + edgeGlow * 0.22,
            w: isSpot ? 2.1 : 1.15 + (1 - absV) * 0.75,
            glow: edgeGlow > 0.62,
            petalIdx: p,
            u: ju
          });

          if (rand() < 0.08 && !isSpot) {
            bridgeAnchors.push(primIdx);
          }

          // Fuzzy luminous white hair-lines ("point-lines" cilia) along margins
          if (absV > 0.83 || (ju > 0.90 && rand() < 0.65)) {
            const outSign = jv >= 0 ? 1 : -1;
            const hairLen = (isDroop ? 4.5 : 7.5) + rand() * 8.5;
            const hx = -sinA * outSign * hairLen + (rand() - 0.5) * 4;
            const hy = cosA * outSign * hairLen + (rand() - 0.5) * 4;
            const hz = -(rand() - 0.35) * 5;
            addPrimitive({
              kind: "cilia",
              bloomIndex,
              x1: px,
              y1: py,
              z1: pz,
              x2: px + hx,
              y2: py + hy,
              z2: pz + hz,
              r: isDroop ? 235 : 255,
              g: isDroop ? 230 : 235,
              b: isDroop ? 195 : 246,
              a: 0.24 + rand() * 0.34,
              w: 0.85,
              glow: true,
              petalIdx: p,
              u: ju
            });
          }
        }
      }
    }

    // 6 Stamens + 1 Central Pistil for open blooms
    if (!isDroop) {
      const stamenCount = 6;
      for (let s = 0; s < stamenCount; s++) {
        const ang = (s / stamenCount) * Math.PI * 2 + 0.42;
        const spread = 0.42 + (rand() - 0.5) * 0.14;
        const len = 76 + rand() * 14;
        const segs = 12;
        const ca = Math.cos(ang);
        const sa = Math.sin(ang);

        let prev = [0, 0, -4];
        for (let k = 1; k <= segs; k++) {
          const t = k / segs;
          const r = Math.sin(spread) * t * len + Math.sin(t * Math.PI) * 10;
          const z = -(Math.cos(spread) * t * len + t * t * 14);
          const cur = [r * ca, r * sa, z];
          const fCol = mixColor([168, 224, 58], [250, 215, 198], t);
          addPrimitive({
            kind: "line",
            bloomIndex,
            x1: prev[0],
            y1: prev[1],
            z1: prev[2],
            x2: cur[0],
            y2: cur[1],
            z2: cur[2],
            r: fCol[0],
            g: fCol[1],
            b: fCol[2],
            a: 0.86,
            w: 1.65 - t * 0.45,
            glow: true,
            petalIdx: -1,
            u: t
          });
          prev = cur;
        }

        // Anther pod at filament tip (T-shaped dusty rust/amber)
        const tip = prev;
        const ax = -sa * 8.5 + ca * 2.5;
        const ay = ca * 8.5 + sa * 2.5;
        addPrimitive({
          kind: "anther",
          bloomIndex,
          x1: tip[0] - ax,
          y1: tip[1] - ay,
          z1: tip[2] - 2,
          x2: tip[0] + ax,
          y2: tip[1] + ay,
          z2: tip[2] + 2,
          r: 238,
          g: 108,
          b: 34,
          a: 0.96,
          w: 4.4,
          glow: true,
          petalIdx: -1,
          u: 1
        });

        // Pollen sparkles around anther
        for (let g = 0; g < 6; g++) {
          addPrimitive({
            kind: "dot",
            bloomIndex,
            x1: tip[0] + (rand() - 0.5) * 14,
            y1: tip[1] + (rand() - 0.5) * 14,
            z1: tip[2] + (rand() - 0.5) * 10,
            x2: tip[0],
            y2: tip[1],
            z2: tip[2],
            r: 255,
            g: 185,
            b: 70,
            a: 0.72,
            w: 1.5 + rand() * 1.1,
            glow: true,
            petalIdx: -1,
            u: 1
          });
        }
      }

      // Central Pistil
      let pPrev = [0, 0, -4];
      for (let k = 1; k <= 10; k++) {
        const t = k / 10;
        const pCur = [Math.sin(t * 2) * 3, -t * 8, -(4 + t * 88)];
        const col = mixColor([154, 212, 48], [220, 232, 130], t);
        addPrimitive({
          kind: "line",
          bloomIndex,
          x1: pPrev[0],
          y1: pPrev[1],
          z1: pPrev[2],
          x2: pCur[0],
          y2: pCur[1],
          z2: pCur[2],
          r: col[0],
          g: col[1],
          b: col[2],
          a: 0.88,
          w: 2.1,
          glow: true,
          petalIdx: -1,
          u: t
        });
        pPrev = pCur;
      }
    }
  }

  // Build upright ribbed green bud (top right)
  function buildBud(spec) {
    const bloomIndex = blooms.length;
    blooms.push({
      cx: spec.x,
      cy: spec.y,
      cz: spec.z,
      rx: spec.rx,
      ry: spec.ry,
      rz: spec.rz,
      scale: spec.scale,
      phase: spec.phase,
      swayAmp: 1.05,
      breathAmp: 0.015,
      isDrooping: false
    });

    const ribs = 16;
    const steps = 20;
    const height = 84;

    for (let r = 0; r < ribs; r++) {
      const ang = (r / ribs) * Math.PI * 2;
      const ca = Math.cos(ang);
      const sa = Math.sin(ang);

      for (let k = 0; k < steps; k++) {
        const t1 = k / steps;
        const t2 = (k + 1) / steps;
        const rad1 = Math.sin(Math.pow(t1, 0.68) * Math.PI) * 19 * (1 - t1 * 0.25);
        const rad2 = Math.sin(Math.pow(t2, 0.68) * Math.PI) * 19 * (1 - t2 * 0.25);

        const col = mixColor([92, 146, 38], [198, 224, 96], t1 * 0.85 + Math.abs(ca) * 0.2);

        const idx = addPrimitive({
          kind: "line",
          bloomIndex,
          x1: rad1 * ca,
          y1: -t1 * height,
          z1: rad1 * sa,
          x2: rad2 * ca,
          y2: -t2 * height,
          z2: rad2 * sa,
          r: col[0],
          g: col[1],
          b: col[2],
          a: 0.72,
          w: 1.4,
          glow: false,
          petalIdx: r % 3,
          u: t1
        });
        if (rand() < 0.2) bridgeAnchors.push(idx);

        // Soft outer cilia on bud edge
        if (Math.abs(ca) > 0.75 && rand() < 0.5) {
          addPrimitive({
            kind: "cilia",
            bloomIndex,
            x1: rad1 * ca,
            y1: -t1 * height,
            z1: rad1 * sa,
            x2: (rad1 + 5) * ca,
            y2: -t1 * height - 2,
            z2: (rad1 + 4) * sa,
            r: 230,
            g: 245,
            b: 205,
            a: 0.28,
            w: 0.8,
            glow: true,
            petalIdx: 0,
            u: t1
          });
        }
      }
    }
  }

  // Build curved 3D stems and leaves attached to a parent bloom/base
  function buildStem(p0, p1, p2, bloomIndex, thickness = 3.2) {
    const segs = 34;
    function evalQuad(t) {
      const mt = 1 - t;
      return [
        mt * mt * p0[0] + 2 * mt * t * p1[0] + t * t * p2[0],
        mt * mt * p0[1] + 2 * mt * t * p1[1] + t * t * p2[1],
        mt * mt * p0[2] + 2 * mt * t * p1[2] + t * t * p2[2]
      ];
    }

    // Multiple parallel fiber strokes per stem for organic fibrous texture
    for (let strand = -2; strand <= 2; strand++) {
      let prev = evalQuad(0);
      let prevT = 0;
      for (let i = 1; i <= segs; i++) {
        const t = i / segs;
        const cur = evalQuad(t);
        const col = mixColor([48, 96, 30], [116, 168, 54], t * 0.75 + (strand === 0 ? 0.2 : 0));
        const idx = addPrimitive({
          kind: "stem",
          bloomIndex,
          stemT1: prevT,
          stemT2: t,
          x1: prev[0] + strand * 1.4,
          y1: prev[1],
          z1: prev[2] + strand * 0.9,
          x2: cur[0] + strand * 1.4,
          y2: cur[1],
          z2: cur[2] + strand * 0.9,
          r: col[0],
          g: col[1],
          b: col[2],
          a: strand === 0 ? 0.78 : 0.36,
          w: thickness * (strand === 0 ? 1.0 : 0.65),
          glow: false,
          petalIdx: -1,
          u: t
        });
        if (strand === 0 && rand() < 0.45) {
          bridgeAnchors.push(idx);
        }
        prev = cur;
        prevT = t;
      }
    }
  }

  function buildLeaf(origin, dirX, dirY, dirZ, length, width, bloomIndex, stemT) {
    const uSteps = 18;
    const vSteps = 7;
    for (let iu = 0; iu < uSteps; iu++) {
      const u1 = iu / uSteps;
      const u2 = (iu + 1) / uSteps;
      for (let iv = 0; iv <= vSteps; iv++) {
        const v = (iv / vSteps) * 2 - 1;
        const w1 = Math.sin(u1 * Math.PI) * width * v;
        const w2 = Math.sin(u2 * Math.PI) * width * v;

        const arch1 = Math.sin(u1 * Math.PI * 0.8) * 14 - u1 * u1 * 18;
        const arch2 = Math.sin(u2 * Math.PI * 0.8) * 14 - u2 * u2 * 18;

        const x1 = origin[0] + dirX * length * u1 + -dirY * w1 * 0.4;
        const y1 = origin[1] + dirY * length * u1 + arch1 + dirX * w1 * 0.4;
        const z1 = origin[2] + dirZ * length * u1 + w1 * 0.5;

        const x2 = origin[0] + dirX * length * u2 + -dirY * w2 * 0.4;
        const y2 = origin[1] + dirY * length * u2 + arch2 + dirX * w2 * 0.4;
        const z2 = origin[2] + dirZ * length * u2 + w2 * 0.5;

        const col = mixColor([34, 78, 22], [114, 168, 52], u1 * 0.6 + (1 - Math.abs(v)) * 0.35);
        addPrimitive({
          kind: "stem",
          bloomIndex,
          stemT1: stemT,
          stemT2: stemT,
          x1,
          y1,
          z1,
          x2,
          y2,
          z2,
          r: col[0],
          g: col[1],
          b: col[2],
          a: 0.46 + (1 - Math.abs(v)) * 0.22,
          w: 1.15,
          glow: false,
          petalIdx: -1,
          u: u1
        });
      }
    }
  }

  // --- Assemble the Bouquet Matching the Screenshot ---
  // Bloom 0: Top-Left Stargazer Lily (facing camera, tilted slightly left & up)
  buildStargazerLily({
    x: -98,
    y: -136,
    z: 20,
    rx: -0.22,
    ry: 0.36,
    rz: -0.35,
    scale: 1.0,
    phase: 0.2
  });

  // Bloom 1: Top-Right Stargazer Lily (facing camera, tilted slightly right)
  buildStargazerLily({
    x: 108,
    y: -50,
    z: 36,
    rx: 0.14,
    ry: -0.42,
    rz: 0.44,
    scale: 1.04,
    phase: 1.7
  });

  // Bloom 2: Bottom-Left Stargazer Lily (facing camera, tilted left & upward)
  buildStargazerLily({
    x: -76,
    y: 112,
    z: 52,
    rx: -0.18,
    ry: 0.32,
    rz: -0.68,
    scale: 0.96,
    phase: 3.1
  });

  // Bloom 3: Top-Right Upright Green Bud
  buildBud({
    x: 52,
    y: -210,
    z: -28,
    rx: 0.08,
    ry: 0.12,
    rz: 0.16,
    scale: 1.0,
    phase: 2.3
  });

  // Bloom 4: Bottom-Right Drooping Pale Gold-Green Bloom (cup pointing downward)
  buildStargazerLily({
    x: 120,
    y: 116,
    z: -14,
    rx: 1.35,
    ry: -0.18,
    rz: 0.22,
    scale: 0.86,
    phase: 4.2,
    isDrooping: true
  });

  // Stems & Leaves (bloomIndex -1 uses global stem origin -> bloom tip interpolation)
  // Using bloom indices so each stem bends smoothly with its attached flower
  buildStem([-4, 320, -18], [-55, 80, -10], [-98, -136, 20], 0, 3.0);
  buildStem([2, 320, -18], [42, 110, 6], [108, -50, 36], 1, 3.0);
  buildStem([-8, 320, -18], [-45, 220, 15], [-76, 112, 52], 2, 2.8);
  buildStem([4, 320, -24], [18, 40, -26], [52, -210, -28], 3, 2.5);
  buildStem([8, 320, -18], [62, 210, -16], [120, 116, -14], 4, 2.3);

  // Leaves along stems
  buildLeaf([-20, 110, -5], -0.95, -0.32, 0.15, 118, 16, 0, 0.55);
  buildLeaf([18, 52, -8], 0.92, -0.45, 0.1, 106, 15, 1, 0.65);
  buildLeaf([-18, -18, -10], -0.88, -0.48, -0.1, 98, 14, 0, 0.78);
  buildLeaf([16, 185, -10], 0.86, -0.25, 0.22, 92, 13, 4, 0.48);
  buildLeaf([-34, 215, 8], -0.92, 0.12, 0.25, 86, 12, 2, 0.45);

  // Pre-generate the signature horizontal "Point-Lines" connecting across nearby Y positions
  // (This recreates the ethereal horizontal scan-fiber streaks between flowers and stems)
  for (let i = 0; i < bridgeAnchors.length; i++) {
    const idxA = bridgeAnchors[i];
    const pA = primitives[idxA];
    const bA = pA.bloomIndex;
    const worldYA = pA.kind === "stem" ? pA.y1 : blooms[bA].cy + pA.y1;

    // Pair with another anchor at a similar vertical height
    for (let tries = 0; tries < 5; tries++) {
      const idxB = bridgeAnchors[(rand() * bridgeAnchors.length) | 0];
      if (idxA === idxB) continue;
      const pB = primitives[idxB];
      const bB = pB.bloomIndex;
      const worldYB = pB.kind === "stem" ? pB.y1 : blooms[bB].cy + pB.y1;
      if (Math.abs(worldYA - worldYB) < 28) {
        horizontalBridges.push({
          idxA,
          idxB,
          alpha: 0.045 + rand() * 0.085,
          w: 0.65 + rand() * 0.55
        });
        break;
      }
    }
  }

  // --- Ambient Floating Pollen & Interactive Burst Particles ---
  const ambientParticles = [];
  for (let i = 0; i < 65; i++) {
    ambientParticles.push({
      x: (rand() - 0.5) * 620,
      y: (rand() - 0.5) * 640,
      z: (rand() - 0.5) * 180,
      vy: -(0.14 + rand() * 0.28),
      vx: (rand() - 0.5) * 0.14,
      size: 0.8 + rand() * 1.8,
      phase: rand() * Math.PI * 2,
      pink: rand() < 0.65
    });
  }

  const burstParticles = [];
  let ripplePower = 0;

  // --- Interaction State ---
  let width = 0;
  let height = 0;
  let dpr = 1;
  let targetMouseX = 0;
  let targetMouseY = 0;
  let smoothMouseX = 0;
  let smoothMouseY = 0;

  function resize() {
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    width = window.innerWidth;
    height = window.innerHeight;
    canvas.width = Math.floor(width * dpr);
    canvas.height = Math.floor(height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  window.addEventListener("resize", resize);
  resize();

  window.addEventListener("pointermove", (e) => {
    targetMouseX = (e.clientX / Math.max(width, 1) - 0.5) * 2;
    targetMouseY = (e.clientY / Math.max(height, 1) - 0.5) * 2;
  });

  window.addEventListener("pointerleave", () => {
    targetMouseX = 0;
    targetMouseY = 0;
  });

  function getSceneMetrics() {
    return {
      sceneScale: Math.min(width / 540, height / 690) * 0.82,
      centerX: width * 0.5,
      centerY: height * 0.415
    };
  }

  canvas.addEventListener("pointerdown", (e) => {
    ripplePower = 1.0;
    const rect = canvas.getBoundingClientRect();
    const { sceneScale, centerX, centerY } = getSceneMetrics();
    const wx = (e.clientX - rect.left - centerX) / sceneScale;
    const wy = (e.clientY - rect.top - centerY) / sceneScale;
    for (let i = 0; i < 24; i++) {
      const ang = rand() * Math.PI * 2;
      const spd = 0.6 + rand() * 2.2;
      burstParticles.push({
        x: wx,
        y: wy,
        z: 40,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd - 0.6,
        life: 1.0,
        size: 1.2 + rand() * 2.2,
        pink: rand() < 0.7
      });
    }
  });

  // Reusable projected buffers to minimize GC pressure at 60fps
  const projX1 = new Float32Array(primitives.length);
  const projY1 = new Float32Array(primitives.length);
  const projZ1 = new Float32Array(primitives.length);
  const projX2 = new Float32Array(primitives.length);
  const projY2 = new Float32Array(primitives.length);
  const projScale = new Float32Array(primitives.length);
  const sortOrder = new Int32Array(primitives.length);
  for (let i = 0; i < primitives.length; i++) sortOrder[i] = i;

  const bloomTransforms = blooms.map(() => ({
    dx: 0,
    dy: 0,
    dz: 0,
    rx: 0,
    ry: 0,
    rz: 0,
    breath: 1
  }));

  // --- Render Loop ---
  const FOV = 760;
  const CAM_Z = 760;

  function render(nowMs) {
    const t = nowMs * 0.001;

    smoothMouseX += (targetMouseX - smoothMouseX) * 0.06;
    smoothMouseY += (targetMouseY - smoothMouseY) * 0.06;
    ripplePower *= 0.94;

    // Clear with pure velvet black
    ctx.globalCompositeOperation = "source-over";
    ctx.fillStyle = "#000000";
    ctx.fillRect(0, 0, width, height);

    // Responsive scene scale so bouquet stays framed nicely above the dedication
    const { sceneScale, centerX, centerY } = getSceneMetrics();

    // Subtle atmospheric radial aura behind the blooms
    const aura = ctx.createRadialGradient(
      centerX,
      centerY - 20 * sceneScale,
      10,
      centerX,
      centerY,
      280 * sceneScale
    );
    aura.addColorStop(0, "rgba(180, 14, 72, 0.12)");
    aura.addColorStop(0.55, "rgba(95, 8, 42, 0.05)");
    aura.addColorStop(1, "rgba(0, 0, 0, 0)");
    ctx.fillStyle = aura;
    ctx.fillRect(0, 0, width, height);

    // Global gentle camera sway + cursor parallax
    const camRotY = smoothMouseX * 0.18 + Math.sin(t * 0.38) * 0.045;
    const camRotX = -smoothMouseY * 0.12 + Math.cos(t * 0.31) * 0.03;

    // Update each bloom's organic wind sway & breathing
    for (let b = 0; b < blooms.length; b++) {
      const bl = blooms[b];
      const bt = bloomTransforms[b];
      const wind =
        Math.sin(t * 1.15 + bl.phase) * 9.5 +
        Math.sin(t * 2.35 + bl.phase * 1.7) * 3.2 +
        ripplePower * Math.sin(t * 9 + bl.phase) * 7.5;
      const windY = Math.cos(t * 0.95 + bl.phase) * 4.5;

      bt.dx = wind * bl.swayAmp + smoothMouseX * 14;
      bt.dy = windY * bl.swayAmp + smoothMouseY * 8;
      bt.dz = Math.sin(t * 0.85 + bl.phase) * 6;
      bt.rx = bl.rx + Math.sin(t * 1.05 + bl.phase) * 0.055;
      bt.ry = bl.ry + Math.cos(t * 1.2 + bl.phase) * 0.065 + smoothMouseX * 0.08;
      bt.rz = bl.rz + Math.sin(t * 0.9 + bl.phase) * 0.045;
      bt.breath = 1 + Math.sin(t * 1.35 + bl.phase) * bl.breathAmp;
    }

    function projectPoint(wx, wy, wz) {
      const [rx, ry, rz] = rotateEuler(wx, wy, wz, camRotX, camRotY, 0);
      const depth = CAM_Z + rz;
      const persp = FOV / Math.max(depth, 120);
      return [
        centerX + rx * persp * sceneScale,
        centerY + ry * persp * sceneScale,
        rz,
        persp * sceneScale
      ];
    }

    // Transform all primitives
    for (let i = 0; i < primitives.length; i++) {
      const p = primitives[i];
      const bl = blooms[p.bloomIndex];
      const bt = bloomTransforms[p.bloomIndex];

      let wx1, wy1, wz1, wx2, wy2, wz2;
      if (p.kind === "stem") {
        // Stems anchor at bottom (stemT=0) and sway progressively toward tip (stemT=1)
        const s1 = p.stemT1 * p.stemT1;
        const s2 = p.stemT2 * p.stemT2;
        wx1 = p.x1 + bt.dx * s1;
        wy1 = p.y1 + bt.dy * s1;
        wz1 = p.z1 + bt.dz * s1;
        wx2 = p.x2 + bt.dx * s2;
        wy2 = p.y2 + bt.dy * s2;
        wz2 = p.z2 + bt.dz * s2;
      } else {
        // Petal / stamen / bud points breathe & rotate around their bloom center
        const flutter =
          p.petalIdx >= 0
            ? 1 + Math.sin(t * 2.1 + bl.phase + p.petalIdx * 1.05) * 0.025 * p.u
            : 1;
        const sc = bl.scale * bt.breath * flutter;

        const [lx1, ly1, lz1] = rotateEuler(
          p.x1 * sc,
          p.y1 * sc,
          p.z1 * sc,
          bt.rx,
          bt.ry,
          bt.rz
        );
        const [lx2, ly2, lz2] = rotateEuler(
          p.x2 * sc,
          p.y2 * sc,
          p.z2 * sc,
          bt.rx,
          bt.ry,
          bt.rz
        );

        wx1 = bl.cx + bt.dx + lx1;
        wy1 = bl.cy + bt.dy + ly1;
        wz1 = bl.cz + bt.dz + lz1;
        wx2 = bl.cx + bt.dx + lx2;
        wy2 = bl.cy + bt.dy + ly2;
        wz2 = bl.cz + bt.dz + lz2;
      }

      const [sx1, sy1, sz1, sc1] = projectPoint(wx1, wy1, wz1);
      const [sx2, sy2, sz2] = projectPoint(wx2, wy2, wz2);

      projX1[i] = sx1;
      projY1[i] = sy1;
      projZ1[i] = (sz1 + sz2) * 0.5;
      projX2[i] = sx2;
      projY2[i] = sy2;
      projScale[i] = sc1;
    }

    // 1) Draw horizontal "Point-Lines" atmospheric streaks behind/between stems & blooms
    ctx.globalCompositeOperation = "lighter";
    ctx.lineCap = "round";
    for (let i = 0; i < horizontalBridges.length; i++) {
      const h = horizontalBridges[i];
      const ax = projX1[h.idxA];
      const ay = projY1[h.idxA];
      const bx = projX1[h.idxB];
      const by = projY1[h.idxB];
      const grad = ctx.createLinearGradient(ax, ay, bx, by);
      grad.addColorStop(0, "rgba(255, 255, 255, 0)");
      grad.addColorStop(0.5, `rgba(245, 232, 238, ${h.alpha})`);
      grad.addColorStop(1, "rgba(255, 255, 255, 0)");
      ctx.strokeStyle = grad;
      ctx.lineWidth = h.w * sceneScale;
      ctx.beginPath();
      ctx.moveTo(ax, ay);
      ctx.lineTo(bx, by);
      ctx.stroke();
    }

    // 2) Sort primitives back-to-front (largest Z = furthest from camera)
    sortOrder.sort((a, b) => projZ1[b] - projZ1[a]);

    // 3) Draw base petals, stems, and buds back-to-front
    ctx.globalCompositeOperation = "source-over";
    for (let k = 0; k < sortOrder.length; k++) {
      const idx = sortOrder[k];
      const p = primitives[idx];
      if (p.kind === "cilia" || p.kind === "dot") continue;

      const x1 = projX1[idx];
      const y1 = projY1[idx];
      const x2 = projX2[idx];
      const y2 = projY2[idx];
      const lw = p.w * projScale[idx];

      ctx.strokeStyle = rgb(p.r, p.g, p.b, p.a);
      ctx.lineWidth = lw;
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
    }

    // 4) Additive luminous pass for fuzzy edge cilia, glowing rims, anthers & pollen
    ctx.globalCompositeOperation = "lighter";
    for (let k = 0; k < sortOrder.length; k++) {
      const idx = sortOrder[k];
      const p = primitives[idx];
      if (!p.glow && p.kind !== "cilia" && p.kind !== "dot") continue;

      const x1 = projX1[idx];
      const y1 = projY1[idx];
      if (p.kind === "dot") {
        const rad = p.w * projScale[idx] * 0.7;
        ctx.fillStyle = rgb(p.r, p.g, p.b, p.a);
        ctx.beginPath();
        ctx.arc(x1, y1, rad, 0, Math.PI * 2);
        ctx.fill();
      } else {
        const x2 = projX2[idx];
        const y2 = projY2[idx];
        ctx.strokeStyle = rgb(p.r, p.g, p.b, p.kind === "cilia" ? p.a : p.a * 0.36);
        ctx.lineWidth = p.w * projScale[idx];
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.stroke();
      }
    }

    // 5) Ambient drifting fireflies / pollen dust
    for (let i = 0; i < ambientParticles.length; i++) {
      const pt = ambientParticles[i];
      pt.y += pt.vy;
      pt.x += pt.vx + Math.sin(t * 0.9 + pt.phase) * 0.16;
      if (pt.y < -340) {
        pt.y = 340;
        pt.x = (rand() - 0.5) * 620;
      }
      const [sx, sy, , sc] = projectPoint(pt.x, pt.y, pt.z);
      const twinkle = 0.25 + 0.55 * (0.5 + 0.5 * Math.sin(t * 2.2 + pt.phase));
      ctx.fillStyle = pt.pink
        ? `rgba(255, 175, 210, ${twinkle.toFixed(3)})`
        : `rgba(255, 238, 175, ${twinkle.toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(sx, sy, pt.size * sc, 0, Math.PI * 2);
      ctx.fill();
    }

    // 6) Interactive tap burst sparks
    for (let i = burstParticles.length - 1; i >= 0; i--) {
      const bp = burstParticles[i];
      bp.x += bp.vx;
      bp.y += bp.vy;
      bp.vy += 0.015;
      bp.life -= 0.018;
      if (bp.life <= 0) {
        burstParticles.splice(i, 1);
        continue;
      }
      const [sx, sy, , sc] = projectPoint(bp.x, bp.y, bp.z);
      ctx.fillStyle = bp.pink
        ? `rgba(255, 130, 185, ${bp.life.toFixed(3)})`
        : `rgba(255, 210, 120, ${bp.life.toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(sx, sy, bp.size * sc * bp.life, 0, Math.PI * 2);
      ctx.fill();
    }

    requestAnimationFrame(render);
  }

  requestAnimationFrame(render);
})();
