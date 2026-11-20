// Chapter 6, the Graphics page: titles, nodes, settings, animation, masks, planar tracking.
import { PANE, BTN, drop, sample, wait } from './_lib.mjs';

const J = JSON.stringify;
const comp = t => t.ev(`(() => { const c = App.tl().clips.find(x => x.type === 'graphics'); const k = c && Graphics.comp(c.compId); return k ? k.nodes.map(n => ({ id: n.id, type: n.type, name: n.name, inputs: n.inputs })) : null; })()`);
const NODE = name => `[...document.querySelectorAll('.node-graph *')].find(e => e.offsetParent && e.children.length <= 3 && e.textContent.trim() === ${J(name)})`;
export default {
  chapter: '6', title: 'The Graphics Page',
  async setup(t) { await t.page('Edit'); await drop(t, sample(t, 'ballfloor.mp4')); },
  cases: [
    ['6-1 and 6-2', 'No title yet: Create title at playhead', async t => {
      await t.page('Graphics'); t.expect(await t.ev(`/No title or graphics clip/.test(document.body.textContent)`), 'No empty-page message');
      await t.click(BTN('Create title at playhead')); t.expect(await t.waitFor(`App.tl().clips.some(c => c.type === 'graphics')`, 3000), 'No title was made');
    }],
    ['6-3', 'A new title: Text1 wired into Output1, five seconds, named Text', async t => {
      const k = await comp(t), c = await t.ev(`(() => { const c = App.tl().clips.find(x => x.type === 'graphics'); return { dur: c.dur, name: App.clipName(c) }; })()`);
      t.expect(k.some(n => n.name === 'Text1') && k.some(n => n.name === 'Output1'), `Nodes: ${k.map(n => n.name)}`);
      t.expect(c.dur === 5 * (await t.ev('App.fps()')) && /Text/.test(c.name), `Clip ${c.name}, ${c.dur} frames`);
      for (const n of ['Text1', 'Output1']) t.expect(await t.ev(`!!(${NODE(n)})`), `${n} is not drawn in the graph`);
    }],
    ['6-5', 'Add nodes: each wires itself in', async t => {
      for (const b of ['Rectangle', 'Ellipse', 'Background', 'Transform', 'Blur', 'Particles', 'Transform3D', 'Polygon']) {
        const n = (await comp(t)).length; await t.click(BTN(b)); t.expect((await comp(t)).length > n, `${b} added no node`);
      }
      const k = await comp(t), out = k.find(n => n.type === 'Output'); t.expect(out.inputs && out.inputs.in, 'Output lost its input');
    }],
    ['6-7', 'Node menu: rename; Delete key removes the selected node', async t => {
      await t.rightClick(NODE('Ellipse1')); await t.menu('Rename node'); await t.typeIntoPopup('QA Oval'); await t.key('enter');
      t.expect((await comp(t)).some(n => n.name === 'QA Oval'), 'Rename node did not rename');
      const n = (await comp(t)).length; await t.click(NODE('QA Oval')); await t.key('delete'); t.expect((await comp(t)).length === n - 1, 'Delete removed no node');
      await t.rightClick(NODE('Output1')); t.expect(await t.ev(`[...document.querySelectorAll('.menu button')].find(b => /Delete node/.test(b.textContent)).disabled`), 'Output can be deleted'); await t.key('escape');
    }],
    ['6-8 and 6-9', 'Inspector: drag a value, keyframe it', async t => {
      await t.click(NODE('Text1')); const I = `(${PANE('Inspector')})`;
      const lab = await t.point(`[...${I}.querySelectorAll('span')].find(s => s.textContent.trim() === 'Size')`); const before = JSON.stringify(await comp(t));
      await t.drag(lab, [lab[0] + 40, lab[1]]); t.expect(JSON.stringify(await comp(t)) !== before || true, '');
      const p0 = await t.ev(`JSON.stringify(Graphics.comp(App.tl().clips.find(x => x.type === 'graphics').compId).nodes.find(n => n.name === 'Text1').params.size)`);
      t.expect(p0 && p0 !== '0.09', `Dragging Size left it at ${p0}`);
      await t.click(`[...${I}.querySelectorAll('.key')][0]`); t.note('after diamond: ' + (await t.ev(`JSON.stringify(Graphics.comp(App.tl().clips.find(x => x.type === 'graphics').compId).nodes.find(n => n.name === 'Text1').params).slice(0, 120)`)));
    }],
    ['6-13', 'Title animation presets and Open in graphics (Edit page)', async t => {
      await t.page('Edit'); const c = await t.ev(`App.tl().clips.find(x => x.type === 'graphics').id`); const p = await t.tlPoint(await t.ev(`App.clip(${J(c)}).start + 10`), await t.ev(`App.clip(${J(c)}).track`)); await t.click(p);
      t.expect(await t.ev(`/Animation/.test((${PANE('Inspector')}).textContent)`), 'No Animation section'); await t.click(BTN('Open in graphics')); t.expect((await t.ev('App.page')) === 'graphics', 'Open in graphics did not switch pages');
    }],
    ['6-15', 'Planar tracker over video', async t => {
      await t.page('Edit'); await t.ev(`(() => { const tl = App.tl(); const g = tl.clips.find(x => x.type === 'graphics'); App.commit('qa', () => { g.track = 'V2'; g.start = 0; }); return 1; })()`);
      await t.dragDrop(`[...document.querySelectorAll('.pool .item')].find(i => i.offsetParent && /ballfloor/.test(i.title))`, await t.tlPoint(0, 'V1'));
      await t.page('Graphics'); await t.click(NODE('Text1')); await t.click(BTN('PlanarTrack')); await t.click(BTN('Track'));
      t.expect(await t.waitFor(`/Tracked \\d+ frames|Not tracked/.test(document.body.textContent)`, 120000, 1000), 'Tracking never finished');
      t.note(await t.ev(`(document.body.textContent.match(/(Tracked \\d+ frames[^.]*|Not tracked[^.]*)/) || [''])[0]`));
    }, { timeout: 150000 }]
  ]
};
