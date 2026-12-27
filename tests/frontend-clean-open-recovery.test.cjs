'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {fixture}=require('./protocol-harness.cjs');
function open(f,patch={}) {
 const cell={id:'A1',hex:'#123456',r:18,g:52,b:86};
 const value={gridSize:1,gridData:[[cell]],colorPalette:[cell],brand:'MARD',colorCount:1,editSourceType:'DRAW',boxId:'7',name:'Synthetic saved',isEditRevision:false,drawingRevision:'4',rawMappedPixelData:JSON.stringify([[cell]]),...patch};
 f.storage.setJSON('synthetic_clean_open',value);f.patternOp.claimHandoff('synthetic_clean_open');
 assert.equal(f.page._loadDrawData('synthetic_clean_open'),true);
}
test('opening an unchanged saved box does not occupy the recovery slot; subsequent edits do',()=>{
 const f=fixture();open(f);assert.equal(f.page._shouldKeepLocalRecoveryDraft(),false);
 f.edit();assert.equal(f.page._shouldKeepLocalRecoveryDraft(),true);
 assert.equal(f.page._checkpointDrawRecovery(),true);
});
test('opening a current saved draft does not create a redundant recovery snapshot',async()=>{
 const f=fixture();await f.loadDraft();assert.equal(f.page._shouldKeepLocalRecoveryDraft(),false);
 f.edit();assert.equal(f.page._shouldKeepLocalRecoveryDraft(),true);
});
test('imports, revision copies and local background state retain recovery protection',()=>{
 for(const patch of [{boxId:null},{isEditRevision:true},{backgroundState:{backgroundImage:'synthetic-local-path'}},{drawingRevision:null}]) {
  const f=fixture();f.page._updateBackgroundImageInfo=()=>{};open(f,patch);
  assert.equal(f.page._shouldKeepLocalRecoveryDraft(),true);
 }
});
