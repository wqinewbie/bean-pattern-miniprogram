'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

// Controlled clock only; real DevTools transport-delay evidence is separate.
function fixture() {
  let definition, sequence = 0;
  const timers = new Map(), routes = [];
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../pages/result/result.js'), 'utf8'), {
    Page(value) { definition = value; },
    require(name) {
      if (name.endsWith('/pattern-operation')) return { withOwner: value => value };
      if (name.endsWith('/flow-navigation')) return { open: route => routes.push(route) };
      if (name.endsWith('/flow-pattern-actions')) return { panelMethods: () => ({}) };
      return {};
    },
    setTimeout(callback, milliseconds) { const id = ++sequence; timers.set(id, {callback, milliseconds}); return id; },
    clearTimeout(id) { timers.delete(id); }
  });
  const page = {...definition, data: {...definition.data, showGeneratingOverlay: true},
    setData(values) { Object.assign(this.data, values); }};
  function tick() {
    assert.equal(timers.size, 1);
    const [id, timer] = [...timers][0];
    assert.equal(timer.milliseconds, 12000);
    timers.delete(id); timer.callback();
  }
  return {page, timers, routes, tick};
}

test('continue waiting repeatedly returns the actions without scheduling duplicate timers', () => {
  const f = fixture();
  f.page._armGeneratingWaitTimer(); f.tick();
  for (let repeat = 0; repeat < 3; repeat++) {
    assert.equal(f.page.data.generatingTimeout, true);
    f.page.onKeepWaiting(); f.page.onKeepWaiting();
    assert.equal(f.page.data.generatingTimeout, false);
    f.tick();
  }
});

test('completion or exit cancels waiting and a late timer cannot reopen the overlay', () => {
  for (const exit of [false, true]) {
    const f = fixture(); f.page.onKeepWaiting();
    const late = [...f.timers.values()][0].callback;
    if (exit) f.page.onGoMyPatterns(); else f.page._finishGeneratingOverlay();
    assert.equal(f.timers.size, 0);
    f.page.onKeepWaiting(); late();
    assert.equal(f.timers.size, 0);
    assert.equal(f.page.data.showGeneratingOverlay, false);
    assert.equal(f.page.data.generatingTimeout, false);
    assert.deepEqual(f.routes, exit ? ['/pages/my-patterns/my-patterns'] : []);
  }
});
