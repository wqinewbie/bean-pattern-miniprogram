'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {fixture, flush} = require('./protocol-harness.cjs');
const beta = require('../utils/ai-beta');

const task = {
  status:'SUCCESS', resultKind:beta.RESULT_KIND, patternReady:false,
  patternStatus:beta.PATTERN_READY, experiencePatternReady:true, patternKind:'EXPERIENCE_PATTERN',
  experiencePattern:{patternKind:'EXPERIENCE_PATTERN', gridSha256:'b'.repeat(64), width:2, height:1,
    mappedPixelData:[[{id:'H1', r:255, g:255, b:255}, {id:'H7', r:0, g:0, b:0}]]}
};

test('a saved, versioned rectangular grid is independent of its optional reference', () => {
  assert.equal(beta.aiPreviewReady(task), false);
  assert.equal(beta.experienceGridReady(task), true);
  for (const patch of [{width:1}, {height:2}, {gridSha256:''}, {mappedPixelData:[[]]}, {patternKind:'OTHER'}]) {
    assert.equal(beta.experienceGridReady({...task, experiencePattern:{...task.experiencePattern, ...patch}}), false);
  }
  // The task's terminal status takes precedence over delayed preview polling flags.
  for (const aiPreviewStatus of [beta.AI_PREVIEW_PENDING,beta.AI_PREVIEW_GENERATING]) {
    assert.equal(beta.experienceGridReady({...task,aiPreviewStatus}), true);
    assert.equal(beta.experienceGridReady({...task,status:'PROCESSING',aiPreviewStatus}), false);
  }
  for (const patch of [{resultKind:'OTHER'},
    {experiencePatternReady:false}, {patternReady:true}, {patternCompilationDeferred:true}]) {
    assert.equal(beta.experienceGridReady({...task, ...patch}), false);
  }
});

test('an identity change or rejected profile must remove the previously displayed snapshot', async () => {
  for (const rejection of ['identity', 'profile']) {
    const f = fixture(), p = f.tempBetaResult();
    p.setData({aiImageUrl:'wxfile://previous-ref', resultImageUrl:'wxfile://previous-effect', colorNumberImageUrl:'wxfile://previous-codes'});
    const load = p.loadBetaResult(); await flush();
    const route = '/ai/task/Synthetic_Existing_Task';
    if (rejection === 'identity') {
      f.identity.clear();
      f.respond(route, task);
    } else {
      // The request module surfaces this 403 as PROFILE_INCOMPLETE, without statusCode.
      f.respond(route, null, 403, {code:10010});
    }
    await load;
    assert.equal(p.data.resultImageUrl, '');
    assert.equal(p.data.aiImageUrl, '');
    assert.equal(p._betaGridSha256, '');
    assert.equal(p.data.boxId, null);
    assert.equal(p.betaFlowReady(), false);
    assert.equal(f.state.routes.length, 0);
  }
});
