/* Chatterbox-Turbo speaks here, on a thread of its own, so ClipWorks' window stays usable while a line is made (the first line also
   loads 1.4 GB of model onto the graphics card, which took the window away for a minute when it ran on the page). The page (ai.js
   speakChatterbox) does the checks, the reference clip and the tokens, then posts one 'speak' job: the runtime's folder, each model
   file's URL (ClipWorks' media scheme, so the catalogue's files and nothing else), the constants, the text's token ids and the voice as
   24 kHz samples. This worker answers with 'phase' (loading, voice, speaking, decoding), one 'step' per speech token, then 'done' with
   the samples, or 'error'. A 'stop' message ends the line at the next token. The model sessions stay loaded for the next line. */
'use strict';
let dist = null, stop = false; const sessions = new Map();
const say = m => postMessage(m);
// half floats, as the fp16 / q4f16 graphs take and give them
const f16to32 = d => { if (!(d instanceof Uint16Array)) return Float32Array.from(d); const out = new Float32Array(d.length);
  for (let i = 0; i < d.length; i++) { const h = d[i], s = h & 0x8000 ? -1 : 1, e = (h >> 10) & 31, m = h & 1023; out[i] = e === 0 ? s * m * 2 ** -24 : e === 31 ? (m ? NaN : s * Infinity) : s * (1 + m / 1024) * 2 ** (e - 15); }
  return out; };
const f32to16 = a => { const out = new Uint16Array(a.length), f = new Float32Array(1), u = new Uint32Array(f.buffer);
  for (let i = 0; i < a.length; i++) { f[0] = a[i]; const x = u[0], s = (x >>> 16) & 0x8000, e = ((x >>> 23) & 255) - 112, m = x & 0x7fffff;
    out[i] = e <= 0 ? (e < -10 ? s : s | ((m | 0x800000) >> (1 - e + 13))) : e >= 31 ? s | 0x7c00 : s | (e << 10) | (m >> 13); }
  return out; };
const runtime = d => { if (!self.ort) { importScripts(d + 'ort.webgpu.min.js'); ort.env.wasm.wasmPaths = d; ort.env.wasm.numThreads = 1; ort.env.logLevel = 'error'; } return self.ort; };
const bytes = async url => { const r = await fetch(url); if (!r.ok) throw new Error(`A model file could not be read (${r.status})`); return new Uint8Array(await r.arrayBuffer()); };
// a session once per model file; external: [the model's name for its weights file, that file's URL]; options: more session options
const session = (urls, file, external, options = {}) => {
  if (!sessions.has(file)) sessions.set(file, (async () => ort.InferenceSession.create(await bytes(urls[file]), { executionProviders: ['webgpu', 'wasm'], logSeverityLevel: 3, ...options,
    externalData: [{ path: external[0], data: await bytes(urls[external[1]]) }] }))().catch(e => { sessions.delete(file); throw e; }));
  return sessions.get(file);
};
// one speech token from the scores: the top-k by score, softmax at the temperature, the smallest set reaching top-p, one drawn from it
const sample = (sc, C) => {
  const idx = Array.from(sc.keys()).sort((a, b) => sc[b] - sc[a]).slice(0, C.TOP_K), top = sc[idx[0]] / C.TEMP, p = idx.map(i => Math.exp(sc[i] / C.TEMP - top)), z = p.reduce((a, b) => a + b, 0);
  let n = 0, cum = 0; while (n < idx.length) { cum += p[n++] / z; if (cum >= C.TOP_P) break; }
  let r = Math.random() * cum * z; for (let j = 0; j < n; j++) { r -= p[j]; if (r <= 0) return idx[j]; } return idx[n - 1];
};
const stopped = () => Object.assign(new Error('Stopped'), { stopped: true });
async function speak({ urls, C, ids, wav, limit }) {
  say({ type: 'phase', phase: 'loading' });
  const o = self.ort, typeOf = (s, n) => ((s.inputMetadata || []).find(x => x.name === n) || {}).type || 'float32', i64 = a => new o.Tensor('int64', BigInt64Array.from(a, BigInt), [1, a.length]);
  const enc = await session(urls, 'cbt_speech_encoder_fp16.onnx', ['speech_encoder_fp16.onnx_data', 'cbt_speech_encoder_fp16.onnx_data']), emb = await session(urls, 'cbt_embed_tokens_q4f16.onnx', ['embed_tokens_q4f16.onnx_data', 'cbt_embed_tokens_q4f16.onnx_data']);
  const lm = await session(urls, 'cbt_language_model_q4f16.onnx', ['language_model_q4f16.onnx_data', 'cbt_language_model_q4f16.onnx_data'], { preferredOutputLocation: 'gpu-buffer' }), dec = await session(urls, 'cbt_conditional_decoder.onnx', ['conditional_decoder.onnx_data', 'cbt_conditional_decoder.onnx_data']);
  if (stop) throw stopped();
  // the voice: the reference clip through the speech encoder
  say({ type: 'phase', phase: 'voice' });
  const av = typeOf(enc, 'audio_values') === 'float16' ? new o.Tensor('float16', f32to16(wav), [1, wav.length]) : new o.Tensor('float32', wav, [1, wav.length]);
  const v = await enc.run({ audio_values: av }), [cond, prompt, spkEmb, spkFeat] = enc.outputNames.map(n => v[n]);
  // the first step: the voice's conditioning, then the text
  const txt = (await emb.run({ input_ids: i64(ids) }))[emb.outputNames[0]], H = txt.dims[2], d0 = cond.data, d1 = txt.data, cat = new d0.constructor(d0.length + d1.length); cat.set(d0); cat.set(d1, d0.length);
  let x = new o.Tensor(txt.type, cat, [1, cond.dims[1] + txt.dims[1], H]), L = x.dims[1], total = L;
  const pastNames = lm.inputNames.filter(n => n.includes('past_key_values')), kvType = typeOf(lm, pastNames[0]) === 'float32' ? 'float32' : 'float16';
  let past = Object.fromEntries(pastNames.map(n => [n, new o.Tensor(kvType, kvType === 'float16' ? new Uint16Array(0) : new Float32Array(0), [1, C.HEADS, 0, C.DIM])]));
  const gen = [C.START];
  say({ type: 'phase', phase: 'speaking' });
  try {
    for (let i = 0; i < Math.min(limit || C.MAX, C.MAX); i++) { // limit: the page's allowance for these words; a line that runs on is cut there
      if (stop) throw stopped();
      const r = await lm.run({ inputs_embeds: x, attention_mask: new o.Tensor('int64', new BigInt64Array(total).fill(1n), [1, total]), position_ids: i64(Array.from({ length: L }, (_, k) => total - L + k)), ...past });
      const lg = r[lm.outputNames[0]], V = lg.dims[2], rows = lg.dims[1], all = await lg.getData(); lg.dispose();
      const row = all.subarray((rows - 1) * V, rows * V), sc = lg.type === 'float16' ? f16to32(row) : Float32Array.from(row);
      for (const t of new Set(gen)) sc[t] = sc[t] < 0 ? sc[t] * C.PENALTY : sc[t] / C.PENALTY;
      const best = sample(sc, C);
      for (const n of pastNames) past[n].dispose(); past = Object.fromEntries(pastNames.map((n, j) => [n, r[lm.outputNames[j + 1]]]));
      gen.push(best); say({ type: 'step', n: gen.length - 1 }); if (best === C.STOP) break;
      x = (await emb.run({ input_ids: i64([best]) }))[emb.outputNames[0]]; L = 1; total++;
    }
  } finally { for (const n of pastNames) past[n].dispose(); }
  // the decoder: the voice's prompt tokens, the new speech tokens (without the start and the last), three silences
  say({ type: 'phase', phase: 'decoding' });
  const toks = BigInt64Array.from([...prompt.data, ...gen.slice(1, -1).map(BigInt), ...Array(3).fill(BigInt(C.SILENCE))]);
  const w = await dec.run({ speech_tokens: new o.Tensor('int64', toks, [1, toks.length]), speaker_embeddings: spkEmb, speaker_features: spkFeat }), y = w[dec.outputNames[0]];
  return { pcm: y.type === 'float16' ? f16to32(y.data) : Float32Array.from(y.data), cut: gen[gen.length - 1] !== C.STOP }; // cut: the allowance ran out before the voice stopped
}
self.onmessage = async e => {
  const m = e.data;
  if (m.type === 'stop') { stop = true; return; }
  if (m.type !== 'speak') return;
  stop = false;
  try { if (!dist) { dist = m.dist; runtime(dist); } const { pcm, cut } = await speak(m); say({ type: 'done', pcm, cut }); }
  catch (err) { say({ type: 'error', message: String((err && err.message) || err), stopped: !!(err && err.stopped) }); }
};
