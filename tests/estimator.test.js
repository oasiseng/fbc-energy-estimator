// Run: node --test
// Expected numbers are hard-coded from a separate Python calculation, not from the page.
const test = require('node:test');
const assert = require('node:assert/strict');
const { openPage } = require('./page.js');

// One 40 ft container footprint, Climate Zone 2, every value at the 8th Edition baseline
const E0 = {
  climateZone: 2, cfa: 320, ceilingHeight: 8, wallArea: 768, roofArea: 320, bedrooms: 1,
  wallType: 'frame', framing: 'nonsteel', wallRValue: 13, ceilingRValue: 38, windowArea: 48, windowUValue: 0.40,
  windowSHGC: 0.25, windowOrientation: 'even', doorArea: 21, doorUValue: 0.40, floorType: 'raised', floorRValue: 13,
  ach50: 5, ventCFM: 0, ductLocation: 'attic', coolCapacity: 9000, seer2: 14.3, hspf2: 7.5, waterHeaterEF: 0.95
};
const GOOD = { seer2: 18, hspf2: 9.5, waterHeaterEF: 1.0 };
const run = (change = {}) => openPage().set({ ...E0, ...change }).calculate();
const near = (got, want, tol = 0.001) => assert.ok(Math.abs(got - want) <= tol, `${got} is not ${want}`);
const ratioOf = change => { const p = openPage(); return p.engine.evaluate({ ...E0, ...change }).epl; };

test('control: proposed peak loads and annual energy match the hand calculation', () => {
  const p = run();
  assert.equal(p.row('cool-table', 'Total cooling load')[0], 6122);
  assert.equal(p.row('heat-table', 'Total heating load')[0], 4942);
  assert.deepEqual(['Cooling', 'Heating', 'Hot water'].map(l => p.row('energy-table', l)[0]), [856, 395, 842]);
});
test('control: better equipment passes', () => assert.equal(run(GOOD).verdict, 'Pass'));
test('control: SHGC 0.40 fails', () => assert.equal(run({ windowSHGC: 0.40 }).verdict, 'Fail'));
test('control: windows + doors larger than the walls are refused by the form', () => {
  const p = run({ windowArea: 800 });
  assert.match(p.error, /exceeds gross wall area/);
  assert.equal(p.shown, false);
});
test('control: the address is shown as text, not markup', () => {
  const p = run({ address: '<img src=x onerror=alert(1)>' });
  assert.ok(!p.els['r-address'].innerHTML.includes('<img'));
});
test('control: a saved project loads back with the same inputs', () => {
  const data = run(GOOD).save();
  const q = openPage().load(data);
  assert.equal(q.els.seer2.value, '18');
  assert.equal(q.verdict, 'Pass');
});

test('ratio: a design equal to the baseline is 100.0 and fails', () => {
  const p = run();
  assert.equal(p.ratio, '100.0');
  assert.equal(p.verdict, 'Fail');
});
test('ratio: heating + cooling + hot water only', () => {
  near(ratioOf(GOOD), 85.605);
  assert.equal(run(GOOD).ratio, '85.7'); // rounded up
  assert.deepEqual(run(GOOD).row('energy-table', 'Subtotal used for the ratio'), [1792, 2093, -301]);
});
test('ratio: 95.0 or less passes, just above fails and never displays as 95.0', () => {
  // SEER2 alone, from the same hand arithmetic: 16.4 gives 94.762, 16.1 gives 95.427
  assert.deepEqual([run({ seer2: 16.4 }).verdict, run({ seer2: 16.4 }).ratio], ['Pass', '94.8']);
  assert.deepEqual([run({ seer2: 16.1 }).verdict, run({ seer2: 16.1 }).ratio], ['Fail', '95.5']);
  // 95.038 would normally round to 95.0
  const p = run({ seer2: 16.274 });
  assert.deepEqual([p.verdict, p.ratio], ['Fail', '95.1']);
});
test('ratio: shipped defaults fail at 95.9; with an R-38 ceiling they pass at 94.1', () => {
  assert.deepEqual((p => [p.verdict, p.ratio])(openPage().calculate()), ['Fail', '95.9']);
  assert.deepEqual((p => [p.verdict, p.ratio])(openPage().set({ ceilingRValue: 38 }).calculate()), ['Pass', '94.1']);
});
test('ceiling: under R-19 fails whatever the ratio; R-19 itself is accepted', () => {
  const strong = { seer2: 30, hspf2: 14, waterHeaterEF: 4.5 };
  const p = run({ ...strong, ceilingRValue: 10 });
  assert.deepEqual([p.verdict, p.ratio], ['Fail', '42.4']);
  assert.match(p.text('epl-margin'), /R-19 minimum/);
  assert.equal(run({ ...strong, ceilingRValue: 18.9 }).verdict, 'Fail');
  assert.equal(run({ ...strong, ceilingRValue: 19 }).verdict, 'Pass');
});

for (const [name, change, want] of [
  ['glazing 96 ft2', { windowArea: 96 }, 112.945], ['glazing 300 ft2', { windowArea: 300 }, 167.959],
  ['glazing 747 ft2', { windowArea: 747 }, 288.506], ['east/west glazing', { windowOrientation: 'eastwest' }, 103.688],
  ['north glazing', { windowOrientation: 'north' }, 96.773], ['ceiling R-30 in zone 2', { ceilingRValue: 30 }, 100.902],
  ['zone 1, ceiling R-30', { climateZone: 1, ceilingRValue: 30 }, 98.848]
]) test(`baseline: ${name} gives ${want}`, () => {
  near(ratioOf(change), want);
  assert.equal(run(change).verdict, 'Fail');
});
test('baseline: glazing is the proposed area up to 15% of floor area', () => {
  // 0.25 x 48 x 90 = 1080 whatever is proposed above 48 ft2; 0.25 x 30 x 90 = 675 below it
  assert.equal(run({ windowArea: 300 }).row('cool-table', 'Solar gain')[1], 1080);
  assert.equal(run({ windowArea: 30 }).row('cool-table', 'Solar gain')[1], 675);
});
test('baseline: more glass makes the shipped defaults worse, not better', () => {
  const p = openPage().set({ windowArea: 1100 }).calculate();
  assert.deepEqual([p.verdict, p.ratio], ['Fail', '166.2']);
});
test('geometry: the engine itself refuses windows + doors larger than the walls', () => {
  assert.throws(() => openPage().engine.evaluate({ ...E0, windowArea: 800 }), /exceeds gross wall/);
});

test('inputs: raised-floor insulation outside R-0 to R-40 is refused', () => {
  for (const floorRValue of [-10, -3.6, 1e9, '']) {
    const p = run({ ...GOOD, floorRValue });
    assert.equal(p.shown, false, `R-${floorRValue}`);
    assert.match(p.error, /floor/i);
  }
  assert.equal(run({ ...GOOD, floorRValue: 40 }).verdict, 'Pass');
});
test('inputs: 2e2 square feet of window is read as 200, not 2', () => {
  assert.equal(run({ windowArea: '2e2' }).ratio, run({ windowArea: 200 }).ratio);
  assert.notEqual(run({ windowArea: '2e2' }).ratio, run({ windowArea: 2 }).ratio);
});
test('framing: the HVAC sizing check is not green when framing is steel or not stated', () => {
  const sizing = framing => { const p = run({ ...GOOD, framing }); return [p.text('hvac-alert').split('.')[0], p.els['hvac-alert'].className]; };
  assert.deepEqual(sizing('nonsteel'), ['HVAC sizing: OK', 'alert ok']);
  for (const framing of ['steel', '']) assert.deepEqual(sizing(framing), ['HVAC sizing: not verified', 'alert warn']);
});

test('framing: steel is never a Pass, and a Fail stays a Fail', () => {
  const p = run({ ...GOOD, framing: 'steel' });
  assert.equal(p.verdict, 'Not verified');
  assert.match(p.text('framing-alert'), /Steel framing: not verified/);
  assert.equal(run({ framing: 'steel' }).verdict, 'Fail');
});
test('saved files: one without a framing entry loads but does not pass until framing is chosen', () => {
  const { framing, ...old } = { _meta: { version: '2.0' }, ...E0, ...GOOD };
  const p = openPage().load(old);
  assert.equal(p.els.seer2.value, '18');
  assert.equal(p.verdict, 'Not verified');
  assert.match(p.text('framing-alert'), /Framing not stated/);
  assert.equal(p.set({ framing: 'nonsteel' }).calculate().verdict, 'Pass');
  assert.equal(openPage().load({ ...old, framing: 'wood?' }).verdict, 'Not verified');
});
test('saved files: a refused file does not leave the earlier report showing', () => {
  const p = run(GOOD);
  assert.equal(p.shown, true);
  p.load({ ...E0, windowArea: 800 });
  assert.equal(p.shown, false);
  p.load({ ...E0, climateZone: 9 });
  assert.match(p.error, /Climate zone/);
  assert.equal(p.shown, false);
});

test('report: criterion, edition and baseline are stated in printed parts', () => {
  const p = run({ windowArea: 300 });
  assert.match(p.text('criterion-note'), /8th Edition \(2023\), R405\.3.*95% or less.*R-19/);
  assert.match(p.text('edition-alert'), /9th Edition \(2026\) takes effect December 31, 2026.*limit is 85/);
  assert.match(p.text('assumptions-note'), /ceiling R-38, 48 ft² of glazing evenly oriented/);
  assert.doesNotMatch(p.text('assumptions-note'), /2021 IECC/);
  for (const id of ['criterion-note', 'edition-alert', 'framing-alert']) {
    assert.doesNotMatch(p.html.match(new RegExp(`<[^>]*id="${id}"[^>]*>`))[0], /no-print/);
  }
  assert.doesNotMatch(p.html, /conservative default values/);
});
