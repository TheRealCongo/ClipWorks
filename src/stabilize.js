// Stabilization (Edit Inspector): whole-frame motion from block matching on small grey frames, a smoothed camera path, and the
// correction for each source frame as a 3x3 transform (height units, about the picture centre): a shift, a similarity or a full
// perspective (homography). The viewer samples the source through it (Engine draw, uniform sm); renders apply the same per-frame
// corners with ffmpeg's perspective filter.
'use strict';
const Stab = window.Stab = {
  defaults: () => ({ mode: 'similarity', smooth: 0.25, strength: 1, lock: false, zoom: true, crop: 0.9 }),
  MODES: [['perspective', 'Perspective'], ['similarity', 'Similarity'], ['translation', 'Translation']],
  // 3x3 row-major [a, b, c, d, e, f, g, h, i]: x' = (a x + b y + c) / (g x + h y + i), y' = (d x + e y + f) / (g x + h y + i)
  I: () => [1, 0, 0, 0, 1, 0, 0, 0, 1],
  mul: (P, Q) => [0, 1, 2].flatMap(r => [0, 1, 2].map(cl => P[r * 3] * Q[cl] + P[r * 3 + 1] * Q[3 + cl] + P[r * 3 + 2] * Q[6 + cl])),
  inv(M) {
    const [a, b, c, d, e, f, g, h, i] = M, A = e * i - f * h, B = -(d * i - f * g), C = d * h - e * g, det = a * A + b * B + c * C;
    return [A / det, -(b * i - c * h) / det, (b * f - c * e) / det, B / det, (a * i - c * g) / det, -(a * f - c * d) / det, C / det, -(a * h - b * g) / det, (a * e - b * d) / det];
  },
  apply: (M, x, y) => { const w = M[6] * x + M[7] * y + M[8]; return [(M[0] * x + M[1] * y + M[2]) / w, (M[3] * x + M[4] * y + M[5]) / w]; },
  norm: M => M.map(v => v / M[8]),
  fromParams: ([x, y, th, ls]) => { const s = Math.exp(ls), c = Math.cos(th) * s, n = Math.sin(th) * s; return [c, -n, x, n, c, y, 0, 0, 1]; },
  toParams: M => { M = Stab.norm(M); return [M[2], M[5], Math.atan2(M[3], M[0]), Math.log(Math.hypot(M[0], M[3]))]; },

  /* Analyse the clip's source frames: c.stab.path[i] is the camera motion (frame from -> frame from+i) as the 8 terms of a normalised 3x3.
     Blocks with texture in both directions are cut from an anchor frame and found again in each later frame (searched around where the
     last frame put them); the anchor is kept while most of its blocks hold (renewed when they leave or change), so errors do not pile up. */
  async analyze(c, onPct) {
    const m = App.media(c.mediaId); if (!m || m.kind !== 'video') throw new Error('Stabilization needs a video clip');
    const fps = App.fps(); let [sw, sh] = [m.width, m.height]; if (Math.abs(m.rotation || 0) % 180 === 90) [sw, sh] = [sh, sw];
    const AW = 480, AH = Math.max(2, Math.round(AW * sh / sw / 2) * 2), it = Stab.item(c), mode = c.stab.mode;
    const ends = [App.srcFrame(it, it.s), App.srcFrame(it, it.e - 1)], from = Math.max(0, Math.floor(Math.min(...ends))), to = Math.min(App.mediaFrames(m, fps) - 1, Math.ceil(Math.max(...ends)));
    const R = Math.round(7 * AW / 320), SR = Math.round(6 * AW / 320), path = []; let anchor = null, Dlast = null; // template half size and search radius scale with the analysis size
    for (let a0 = from; a0 <= to;) {
      const cnt = Math.min(60, to - a0 + 1), buf = new Uint8Array(await host.grayFrames(m.path, a0 / fps - (m.spanStart || 0), cnt, fps, AW, AH)), got = Math.floor(buf.length / (AW * AH));
      if (!got) break;
      for (let i = 0; i < got; i++) {
        const img = buf.subarray(i * AW * AH, (i + 1) * AW * AH).slice();
        if (!anchor) { anchor = Stab.anchor(img, AW, AH, R, Stab.I()); Dlast = Stab.I(); path.push(Stab.I().slice(0, 8)); continue; }
        const r = Stab.track(anchor, img, AW, AH, R, SR, Dlast, mode); let M;
        if (r) { Dlast = r.D; M = Stab.mul(r.D, anchor.M); } else M = Stab.mul(Dlast, anchor.M); // lost: hold the last motion
        M = Stab.norm(M); path.push(M.slice(0, 8).map(v => +v.toFixed(7)));
        if (!r || r.n < Math.max(8, anchor.blocks.length * 0.5)) { anchor = Stab.anchor(img, AW, AH, R, M); Dlast = Stab.I(); } // a new anchor only when too few blocks still match
      }
      a0 += got; onPct && onPct(Math.min(100, Math.round((a0 - from) / Math.max(1, to - from + 1) * 100))); if (got < cnt) break;
    }
    c.stab.from = from; c.stab.path = path; c.stab.rev = (c.stab.rev || 0) + 1;
  },
  /* Blocks worth following: on a 12 x 7 grid, the best-textured spot near each cell centre, kept if its gradients run both ways.
     reg [x0, y0, x1, y1] (fractions of the frame) limits them to a region, on a 9 x 7 grid (the Graphics page planar tracker). */
  anchor(img, AW, AH, R, M, reg) {
    const blocks = [], g = (x, y) => img[y * AW + x], [rx0, ry0, rx1, ry1] = reg || [0.08, 0.08, 0.92, 0.92], NX = reg ? 9 : 12, NY = 7;
    for (let gy = 0; gy < NY; gy++) for (let gx = 0; gx < NX; gx++) {
      const cx = Math.round(AW * (rx0 + (rx1 - rx0) * (gx + 0.5) / NX)), cy = Math.round(AH * (ry0 + (ry1 - ry0) * (gy + 0.5) / NY));
      if (cx - R - 1 < 0 || cy - R - 1 < 0 || cx + R + 1 >= AW || cy + R + 1 >= AH) continue;
      let sxx = 0, syy = 0, sxy = 0;
      for (let y = -R; y <= R; y++) for (let x = -R; x <= R; x++) { const ix = (g(cx + x + 1, cy + y) - g(cx + x - 1, cy + y)) / 2, iy = (g(cx + x, cy + y + 1) - g(cx + x, cy + y - 1)) / 2; sxx += ix * ix; syy += iy * iy; sxy += ix * iy; }
      const tr = sxx + syy, det = sxx * syy - sxy * sxy, lmin = tr / 2 - Math.sqrt(Math.max(0, tr * tr / 4 - det)); // smaller eigenvalue of the structure tensor
      if (lmin / ((2 * R + 1) ** 2) < 4) continue;
      const tpl = new Float32Array((2 * R + 1) ** 2); let k = 0; for (let y = -R; y <= R; y++) for (let x = -R; x <= R; x++) tpl[k++] = g(cx + x, cy + y);
      blocks.push({ p: [cx, cy], tpl });
    }
    return { M, blocks, n: 0 };
  },
  /* Least squares fits from point pairs [p, q] (q ~ D p): a shift, a similarity, or a homography (8 terms, i = 1). */
  fit(ps, mode) {
    const n = ps.length, m0 = [0, 0], m1 = [0, 0]; for (const [p, q] of ps) { m0[0] += p[0] / n; m0[1] += p[1] / n; m1[0] += q[0] / n; m1[1] += q[1] / n; }
    if (mode === 'translation') return [1, 0, m1[0] - m0[0], 0, 1, m1[1] - m0[1], 0, 0, 1];
    if (mode === 'perspective' && n >= 6) {
      const A = Array.from({ length: 8 }, () => new Float64Array(9)); // normal equations [AtA | Atb]
      const add = (row, rhs) => { for (let r = 0; r < 8; r++) { if (!row[r]) continue; for (let k = 0; k < 8; k++) A[r][k] += row[r] * row[k]; A[r][8] += row[r] * rhs; } };
      for (const [[x, y], [u, v]] of ps) { add([x, y, 1, 0, 0, 0, -x * u, -y * u], u); add([0, 0, 0, x, y, 1, -x * v, -y * v], v); }
      for (let col = 0; col < 8; col++) { let piv = col; for (let r = col + 1; r < 8; r++) if (Math.abs(A[r][col]) > Math.abs(A[piv][col])) piv = r; [A[col], A[piv]] = [A[piv], A[col]]; if (Math.abs(A[col][col]) < 1e-12) return Stab.fit(ps, 'similarity');
        for (let r = 0; r < 8; r++) if (r !== col) { const f = A[r][col] / A[col][col]; for (let k = col; k < 9; k++) A[r][k] -= f * A[col][k]; } }
      const h = A.map((row, r) => row[8] / row[r]); return [...h, 1];
    }
    let sa = 0, sb = 0, sd = 0; for (const [p, q] of ps) { const ax = p[0] - m0[0], ay = p[1] - m0[1], bx = q[0] - m1[0], by = q[1] - m1[1]; sa += ax * bx + ay * by; sb += ax * by - ay * bx; sd += ax * ax + ay * ay; }
    const a = sa / sd, b = sb / sd; return [a, -b, m1[0] - (a * m0[0] - b * m0[1]), b, a, m1[1] - (b * m0[0] + a * m0[1]), 0, 0, 1];
  },
  /* Where the anchor's blocks are in this frame, and the anchor -> frame motion fitted to them (outliers left out). */
  track(an, B, AW, AH, R, SR, Dprev, mode) {
    const toH = (px, py) => [(px - AW / 2) / AH, (py - AH / 2) / AH], pairs = [];
    for (const bl of an.blocks) {
      const ph = toH(bl.p[0], bl.p[1]), q = Stab.apply(Dprev, ph[0], ph[1]), qx = Math.round(q[0] * AH + AW / 2), qy = Math.round(q[1] * AH + AH / 2);
      if (qx - R - SR - 1 < 0 || qy - R - SR - 1 < 0 || qx + R + SR + 1 >= AW || qy + R + SR + 1 >= AH) continue;
      const ssd = (ox, oy, cap) => { let s = 0, k = 0; for (let y = -R; y <= R; y++) { const rb = (qy + oy + y) * AW + qx + ox; for (let x = -R; x <= R; x++) { const d = bl.tpl[k++] - B[rb + x]; s += d * d; } if (s > cap) return s; } return s; };
      let best = Infinity, bx = 0, by = 0; for (let dy = -SR; dy <= SR; dy++) for (let dx = -SR; dx <= SR; dx++) { const s = ssd(dx, dy, best); if (s < best) { best = s; bx = dx; by = dy; } }
      if (Math.abs(bx) === SR || Math.abs(by) === SR || best / bl.tpl.length > 400) continue; // at the edge of the search, or no good match
      const sub = (m1, c0, p1) => { const d = m1 - 2 * c0 + p1; return d > 0 ? Math.max(-0.5, Math.min(0.5, (m1 - p1) / (2 * d))) : 0; };
      const fx = bx + sub(ssd(bx - 1, by, Infinity), best, ssd(bx + 1, by, Infinity)), fy = by + sub(ssd(bx, by - 1, Infinity), best, ssd(bx, by + 1, Infinity));
      pairs.push([ph, toH(qx + fx, qy + fy)]);
    }
    if (pairs.length < 3) return null;
    // start from the median shift (robust to a moving subject), refit with the blocks that agree (similarity first, the mode's own model last)
    const med = v => { const s = v.slice().sort((x, y) => x - y); return s[s.length >> 1]; };
    let D = [1, 0, med(pairs.map(([p, q]) => q[0] - p[0])), 0, 1, med(pairs.map(([p, q]) => q[1] - p[1])), 0, 0, 1], use = pairs;
    for (let k = 0; k < 5; k++) {
      const err = ([p, q]) => { const r = Stab.apply(D, p[0], p[1]); return Math.hypot(r[0] - q[0], r[1] - q[1]); };
      const tol = k === 0 || (mode === 'perspective' && k < 2) ? 3 / AH : 0.8 / AH, keep = pairs.filter(pq => err(pq) < tol); if (keep.length < 3) break; use = keep; // perspective: keystoned corners stay in until its own fit
      D = Stab.fit(use, mode === 'perspective' && k < 2 ? 'similarity' : mode);
    }
    return { D, n: use.length };
  },
  item: c => (App.renderPlan ? App.renderPlan().find(x => x.clip === c) : null) || { clip: c, s: c.start, e: c.start + c.dur, srcIn: c.in || 0 },

  /* Per-frame corrections (output -> source) for the clip's settings, cached until the settings or the analysis change. */
  _cache: new WeakMap(),
  corrections(c) {
    const st = c && c.stab; if (!st || st.on === false || !st.path || st.path.length < 2) return null;
    const key = JSON.stringify([st.mode, st.smooth, st.strength, st.lock, st.zoom, st.crop, st.path.length, st.from, st.rev]), hit = Stab._cache.get(c); if (hit && hit.key === key) return hit;
    const Hs = st.path.map(p => p.length === 4 ? Stab.fromParams(p) : [...p, 1]); // (paths from before perspective held [x, y, rotation, log scale])
    const persp = st.mode === 'perspective', vec = H => persp ? Stab.norm(H).slice(0, 8) : (q => st.mode === 'translation' ? [q[0], q[1], 0, 0] : q)(Stab.toParams(H)), mat = v => persp ? [...v, 1] : Stab.fromParams(v);
    const P = Hs.map(vec), n = P.length, L = P[0].length, sg = Math.max(0.5, (st.smooth ?? 0.25) * 40), k = st.strength ?? 1, still = vec(Stab.I());
    const S = P.map((_, i) => { if (st.lock) return still; const r = Math.ceil(3 * sg), acc = new Array(L).fill(0); let ws = 0;
      for (let j = Math.max(0, i - r); j <= Math.min(n - 1, i + r); j++) { const w = Math.exp(-((j - i) ** 2) / (2 * sg * sg)); ws += w; for (let q = 0; q < L; q++) acc[q] += w * P[j][q]; } return acc.map(v => v / ws); });
    const lim = (1 - Math.max(0.5, Math.min(1, st.crop ?? 0.9))) / 2, aspect = Stab.aspect(c);
    const C = P.map((p, i) => { const s = p.map((v, q) => v + k * (S[i][q] - v)), Cm = Stab.norm(Stab.mul(mat(p), Stab.inv(mat(s))));
      if (st.crop < 1) { Cm[2] = Math.max(-lim * aspect, Math.min(lim * aspect, Cm[2])); Cm[5] = Math.max(-lim, Math.min(lim, Cm[5])); } return Cm; });
    // zoom: the smallest single scale that keeps every frame's corners inside the source
    let z = 1;
    if (st.zoom) for (const Cm of C) { let lo = 1, hi = 3; const ok = zz => [[-1, -1], [1, -1], [-1, 1], [1, 1]].every(([sx, sy]) => { const [x, y] = Stab.apply(Cm, sx * aspect / 2 / zz, sy / 2 / zz); return Math.abs(x) <= aspect / 2 + 1e-9 && Math.abs(y) <= 0.5 + 1e-9; });
      if (ok(z)) continue; for (let t = 0; t < 30; t++) { const mid = (lo + hi) / 2; if (ok(mid)) hi = mid; else lo = mid; } z = Math.max(z, hi); }
    const out = { key, from: st.from, z, C: C.map(Cm => Stab.mul(Cm, [1 / z, 0, 0, 0, 1 / z, 0, 0, 0, 1])) }; Stab._cache.set(c, out); return out;
  },
  aspect(c) { const m = App.media(c.mediaId); if (!m) return 16 / 9; return Math.abs(m.rotation || 0) % 180 === 90 ? m.height / m.width : m.width / m.height; },
  /* The correction at a source frame (output -> source, height units about the centre), or null. */
  at(c, srcF) { const k = Stab.corrections(c); if (!k) return null; const i = Math.max(0, Math.min(k.C.length - 1, Math.round(srcF) - k.from)); return k.C[i]; },
  /* For the viewer: output picture uv (0..1, y down) -> source uv (before the divide by the third row), as a column-major mat3. */
  uvMatrix(c, srcF) {
    const Cm = Stab.at(c, srcF); if (!Cm) return null; const A = Stab.aspect(c);
    const U = Stab.mul([1 / A, 0, 0.5, 0, 1, 0.5, 0, 0, 1], Stab.mul(Cm, [A, 0, -A / 2, 0, 1, -0.5, 0, 0, 1]));
    return [U[0], U[3], U[6], U[1], U[4], U[7], U[2], U[5], U[8]];
  },
  /* For renders: perspective corners per output frame on a picture padded by one transparent pixel (W+2 x H+2). */
  cornersAt(c, srcF, W, H) {
    const Cm = Stab.at(c, srcF); if (!Cm) return null;
    return [[0, 0], [W + 2, 0], [0, H + 2], [W + 2, H + 2]].flatMap(([X, Y]) => { const [x, y] = Stab.apply(Cm, (X - 1 - W / 2) / H, (Y - 1 - H / 2) / H); return [x * H + W / 2 + 1, y * H + H / 2 + 1]; });
  },
  /* ffmpeg filters for a render segment: frames 1..n of the segment (perspective counts from 1) look up their corners. */
  filters(c, it, s0, e0, W, H) {
    if (!Stab.corrections(c)) return [];
    const rows = []; for (let f = s0; f < e0; f++) rows.push(Stab.cornersAt(c, App.srcFrame(it, f), W, H));
    const tree = (q, lo, hi) => hi - lo === 1 ? rows[lo][q].toFixed(3) : (mid => `if(lt(in,${mid + 1}),${tree(q, lo, mid)},${tree(q, mid, hi)})`)((lo + hi) >> 1);
    const ex = q => `'${tree(q, 0, rows.length)}'`;
    return ['format=rgba', 'pad=iw+2:ih+2:1:1:color=black@0', `perspective=x0=${ex(0)}:y0=${ex(1)}:x1=${ex(2)}:y1=${ex(3)}:x2=${ex(4)}:y2=${ex(5)}:x3=${ex(6)}:y3=${ex(7)}:eval=frame`, 'crop=iw-2:ih-2:1:1'];
  }
};
