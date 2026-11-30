'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {setTimeout: delay} = require('node:timers/promises');
const {ExportAutomation} = require('../lib/automation');

test('coalesces rapid edits, respects disabled settings and cleans up timers', async() => {
  let calls = 0;
  const automation = new ExportAutomation({enqueue: async() => { calls++; }, debounceMs: 5});
  try {
    automation.changed();
    await delay(15);
    assert.equal(calls, 0);
    automation.configure({autoPublish: true});
    automation.changed();
    automation.changed();
    automation.changed();
    await delay(30);
    assert.equal(calls, 1);
    automation.changed();
    automation.stop();
    await delay(20);
    assert.equal(calls, 1);
  } finally {
    automation.stop();
  }
});

test('validates schedules and avoids overlapping enqueue calls', async() => {
  let release;
  let calls = 0;
  const automation = new ExportAutomation({enqueue: async() => {
    calls++;
    await new Promise(resolve => { release = resolve; });
  }});
  try {
    assert.throws(() => automation.configure({schedule: 'invalid'}));
    automation.configure({schedule: '0 3 * * *', timezone: 'Asia/Shanghai'});
    const first = automation.trigger();
    const second = automation.trigger();
    await delay(0);
    assert.equal(calls, 1);
    release();
    await Promise.all([first, second]);
  } finally {
    automation.stop();
  }
});
