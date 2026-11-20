// Audio worklet for the Audio page dynamics: a gate then a compressor, ported from ffmpeg's agate and acompressor (af_agate.c,
// af_sidechaincompress.c) in double precision, so the preview applies the same gain as the render, sample for sample.
// Settings come in processorOptions: { gate, comp } in dB / ms (null when off).
'use strict';
const hermite = (x, x0, x1, p0, p1, m0, m1) => { const w = x1 - x0, t = (x - x0) / w; m0 *= w; m1 *= w;
  const c2 = -3 * p0 - 2 * m0 + 3 * p1 - m1, c3 = 2 * p0 + m0 - 2 * p1 + m1; return c3 * t * t * t + c2 * t * t + m0 * t + p0; };
const lin = db => Math.pow(10, db / 20), KNEE = 2.828427125;
class BfDynamics extends AudioWorkletProcessor {
  constructor(o) {
    super(); const { gate, comp } = (o && o.processorOptions) || {}, coef = ms => Math.min(1, 1 / (ms * sampleRate / 4000));
    if (gate) { const thr = lin(gate.threshold) * lin(gate.threshold), ks = Math.sqrt(KNEE); // rms detection: the threshold is squared
      this.g = { ratio: gate.ratio, range: lin(gate.range), atk: coef(gate.attack), rel: coef(gate.release), thres: Math.log(thr), lks: thr / ks, lkp: thr * ks, ks: Math.log(thr / ks), kp: Math.log(thr * ks), slope: 0 }; }
    if (comp) { const t = lin(comp.threshold), knee = comp.knee || KNEE, ratio = comp.ratio, lks = t / Math.sqrt(knee), lkp = t * Math.sqrt(knee), thres = Math.log(t), ks = Math.log(lks), kp = Math.log(lkp);
      this.c = { ratio, knee, makeup: lin(comp.makeup || 0), atk: coef(comp.attack), rel: coef(comp.release), thres, ks, kp, adjKs: lks * lks, cks: (ks - thres) / ratio + thres, ckp: (kp - thres) / ratio + thres, slope: 0 }; }
  }
  gateGain(s, ls) { // af_agate.c output_gain, downward mode
    const slope = Math.log(ls); let gain = (slope - s.thres) * s.ratio + s.thres;
    if (KNEE > 1 && slope > s.ks) gain = hermite(slope, s.ks, s.kp, (s.ks - s.thres) * s.ratio + s.thres, s.kp, s.ratio, 1);
    return Math.max(s.range, Math.exp(gain - slope));
  }
  compGain(s, ls) { // af_sidechaincompress.c output_gain, downward mode, rms detection
    const slope = Math.log(ls) * 0.5; let gain = (slope - s.thres) / s.ratio + s.thres;
    if (s.knee > 1 && slope < s.kp) gain = hermite(slope, s.ks, s.kp, s.ks, s.ckp, 1, 1 / s.ratio);
    return Math.exp(gain - slope);
  }
  process(inputs, outputs) {
    const inp = inputs[0], out = outputs[0]; if (!inp || !inp.length) return true;
    const L = inp[0], R = inp[1] || inp[0], oL = out[0], oR = out[1] || out[0], g = this.g, c = this.c;
    for (let i = 0; i < L.length; i++) {
      let l = L[i], r = R[i];
      if (g) { let a = (Math.abs(l) + Math.abs(r)) / 2; a *= a; g.slope += (a - g.slope) * (a > g.slope ? g.atk : g.rel);
        const k = g.slope > 0 && g.slope < g.lkp ? this.gateGain(g, g.slope) : 1; l *= k; r *= k; }
      if (c) { let a = (Math.abs(l) + Math.abs(r)) / 2; a *= a; c.slope += (a - c.slope) * (a > c.slope ? c.atk : c.rel);
        const k = (c.slope > 0 && c.slope > c.adjKs ? this.compGain(c, c.slope) : 1) * c.makeup; l *= k; r *= k; }
      oL[i] = l; if (out[1]) oR[i] = r;
    }
    return true;
  }
}
registerProcessor('bf-dynamics', BfDynamics);
