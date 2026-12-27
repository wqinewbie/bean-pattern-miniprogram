'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(process.env.SOURCE_ROOT || path.join(__dirname, '..'));
const IDENTITY_A = '11111111-1111-4111-8111-111111111111';
const IDENTITY_B = '22222222-2222-4222-8222-222222222222';
const OWNER_A = 'draw_local_recovery_v3_user_101_identity_' + IDENTITY_A;
const OWNER_B = 'draw_local_recovery_v3_user_101_identity_' + IDENTITY_B;
const IDENTITY_CAP = {identityHeader:'X-Account-Identity',identityBinding:'ACCOUNT_IDENTITY_V1'};
const unboundCapabilities = base => [
  ['legacy capability',{...base,identityHeader:undefined,identityBinding:undefined}],
  ['missing identity header',{...base,identityHeader:undefined}],
  ['missing identity binding',{...base,identityBinding:undefined}],
  ['wrong identity header',{...base,identityHeader:'X-Open-Id'}],
  ['wrong identity binding',{...base,identityBinding:'OPEN_ID_ONLY'}]
];
const clone = value => value === undefined ? undefined : JSON.parse(JSON.stringify(value));
const flush = async () => { for (let i = 0; i < 48; i++) await Promise.resolve(); };
function fixture(options = {}) {
  const values = options.values || new Map();
  if (!options.guest) values.set('sessionId', options.session || 'SYNTHETIC_OWNER_A');
  const state = { requests: [], writes: [], removals: [], toasts: [], modals: [], sheets: [], routes: [], analytics: [], timers: [], loginCallbacks: [], events: [], randomCalls: 0 };
  const wx = {
    getStorageSync: key => clone(values.get(key)) || '',
    getStorageInfoSync: () => ({keys:Array.from(values.keys())}),
    setStorageSync(key, value) { if (state.diskFull) throw Error('synthetic disk full'); if (state.discardWrites) return; values.set(key, clone(value)); state.writes.push({key, value: clone(value)}); state.events.push({type:'write',key,value:clone(value)}); },
    removeStorageSync(key) { state.removals.push(key); values.delete(key); },
    setStorage(o) { wx.setStorageSync(o.key, o.data); if (o.success) o.success(); },
    request(o) {
      assert.match(o.url, /^https:\/\/synthetic\.invalid\/api\//, 'only synthetic request URL');
      state.requests.push({...o, body: clone(o.data), settled: false}); state.events.push({type:'request',url:o.url,method:o.method,body:clone(o.data)});
      return { abort() { state.aborts = (state.aborts || 0) + 1; } };
    },
    uploadFile() { assert.fail('upload is outside this harness'); },
    showToast: o => state.toasts.push(clone(o)),
    showModal: o => state.modals.push(o),
    showActionSheet: o => state.sheets.push(o),
    getSystemInfoSync: () => ({windowWidth:390,windowHeight:844,pixelRatio:2}),
    getMenuButtonBoundingClientRect: () => null,
    getRandomValues(o) { state.randomCalls++; if(state.randomFail) {o.fail({errMsg:'synthetic random unavailable'});return;} const bytes=Uint8Array.from({length:o.length},(_,i)=>(i+state.randomCalls)%256);const deliver=()=>o.success({randomValues:bytes.buffer});if(state.deferRandom)state.releaseRandom=deliver;else deliver(); },
    enableAlertBeforeUnload: o => { if (o.complete) o.complete(); },
    disableAlertBeforeUnload: o => { if (o.complete) o.complete(); },
    nextTick: callback => queueMicrotask(callback),
    navigateTo: o => state.routes.push(o.url),
  };
  const sourceModules = new Set([
    'utils/storage.js', 'utils/request.js', 'utils/pattern-operation.js', 'utils/account-identity.js', 'utils/pattern-recovery.js', 'utils/drawing-storage-codec.js', 'utils/flow-pattern-actions.js', 'utils/original-image.js', 'utils/save-image.js',
    'utils/color-matcher.js', 'utils/material-color.js', 'utils/material-kits.js', 'utils/saved-thumbnail.js', 'utils/ai-beta.js', 'utils/style-credits.js', 'utils/flow-library.js', 'mixins/temp-beta-result.js', 'utils/canvas2d/HistoryManager.js',
    'utils/ai-export-label.js', 'utils/ai-export-png.js',
    'utils/draw-box-save.js', 'utils/draw-box-receipt.js', 'utils/pattern-canvas.js', 'utils/save-protocol.js', 'utils/save-protocol-storage.js', 'utils/trusted-box-save.js', 'utils/stable-pattern.js',
    'utils/pattern-edit-guard.js', 'utils/focus-progress-recovery.js', 'pages/draw/module/pixelStore.js',
    'utils/workbench-direct.js', 'utils/workbench-entry.js', 'utils/crop-gesture.js', 'mixins/preview-gesture.js',
    'mixins/temp-beta-generating.js', 'mixins/temp-beta-generate.js', 'utils/beta-crop-source.js', 'utils/ai-pass-submission.js',
  ]);
  const stubs = {
    'utils/config.js': {API_BASE_URL:'https://synthetic.invalid', TOOLS_ONLY_RELEASE:options.toolsOnlyRelease !== false},
    'utils/profile-guard.js': {hasSession:()=>!!values.get('sessionId'), ensureProfileComplete: async () => { state.profileChecks=(state.profileChecks || 0)+1; return state.profileHandler ? state.profileHandler() : state.profileAllowed !== false; }},
    'utils/flow-navigation.js': {open: (url, opts) => { if (state.routeFail) { if (opts && opts.fail) opts.fail(); return false; } state.routes.push(url); return true; }},
    'utils/login-trigger.js': {showLogin: callback => state.loginCallbacks.push(callback)},
    'utils/analytics.js': {track: (...args) => state.analytics.push(clone(args))},
    'utils/capacity-toast.js': {
      showCapacityFullIfNeeded: value => { state.capacityReceipt=clone(value); },
      showRequestErrorToast: (error, fallback) => state.toasts.push({title: error && error.message || fallback, icon:'none'})
    },
    'utils/canvas2d/renderers/boardRenderer.js': {},
    'utils/canvas2d/renderScheduler.js': {getScheduler:()=>({schedule(){},cancel(){}})},
    'utils/canvas2d/renderers/immersiveRenderer.js': {getTextColor:()=> '#FFFFFF'},
    'utils/canvas2d/core.js': {getDpr: () => 2},
    'utils/canvas2d/export.js': {},
    'utils/safe-area.js': {},
    'utils/name-helper.js': {generatePatternName:()=> 'Synthetic result'},
    'utils/path-helper.js': {},
    'utils/watermark-helper.js': {},
    'utils/canvas2d/renderers/resultRenderer.js': {},
    'utils/canvas2d/controller.js': {},
    'utils/canvas2d/size-strategies.js': {},
    'pages/draw/module/canvasRenderer.js': require(path.join(root, 'pages/draw/module/canvasRenderer.js')),
    'pages/draw/module/colorBarManager.js': require(path.join(root, 'pages/draw/module/colorBarManager.js')),
    'pages/draw/module/magnifier.js': require(path.join(root, 'pages/draw/module/magnifier.js')),
    'pages/draw/module/toolEngine.js': require(path.join(root, 'pages/draw/module/toolEngine.js')),
  };
  const cache = new Map();
  const globals = {wx, Uint16Array, Uint8Array, ArrayBuffer, TextEncoder, Map, Set, Date, Math, JSON, Promise, console,
    setTimeout: callback => { state.timers.push(callback); return state.timers.length; }, clearTimeout() {},
    getCurrentPages: () => [{},{}], getApp: () => ({globalData:{}}), queueMicrotask};
  function load(relative) {
    relative = relative.replaceAll('\\','/');
    assert.ok(!relative.startsWith('../') && !path.isAbsolute(relative), 'source stays in selected root');
    if (Object.hasOwn(stubs,relative)) return stubs[relative];
    assert.ok(sourceModules.has(relative), 'unapproved module: '+relative);
    if (cache.has(relative)) return cache.get(relative).exports;
    const module={exports:{}}; cache.set(relative,module);
    vm.runInNewContext(fs.readFileSync(path.join(root,relative),'utf8'), {...globals, module, exports:module.exports,
      require: name => resolve(relative,name)}, {filename:path.join(root,relative)});
    return module.exports;
  }
  function resolve(from,name) {
    assert.ok(name.startsWith('.'), 'no external module allowed');
    let relative=path.posix.normalize(path.posix.join(path.posix.dirname(from),name));
    if (!relative.endsWith('.js')) relative+='.js';
    return load(relative);
  }
  function makePage(relative) {
    let definition;
    vm.runInNewContext(fs.readFileSync(path.join(root,relative),'utf8'), {...globals,
      Page: value => {definition=value;}, require: name => resolve(relative,name)
    },{filename:path.join(root,relative)});
    return {...definition,data:clone(definition.data),setData(patch,done){Object.assign(this.data,patch);if(done)done();}};
  }
  const identity=load('utils/account-identity.js');
  if(!options.guest && !options.noIdentity) identity.acceptProfile({id:options.userId || 101,accountIdentity:options.accountIdentity || IDENTITY_A},values.get('sessionId'));
  const page=makePage('pages/draw/draw.js');
  const patternOp=load('utils/pattern-operation.js'), storage=load('utils/storage.js'), PixelStore=load('pages/draw/module/pixelStore.js');
  // Use the real ownership/request wrapper; skip unrelated onLoad palette and native renderer initialization.
  patternOp.withOwner({onLoad(){}}).onLoad.call(page);
  page._recoveryStorageKey=options.recoveryKey !== undefined ? options.recoveryKey : (options.guest ? 'draw_local_recovery_v2_guest' : options.noIdentity ? '' : identity.ownerKey(identity.current()));
  page._pixelStore=PixelStore.fromGridData([['#FFFFFF','#ABCDEF',null],['#123456','#123456','#ABCDEF']]);
  Object.assign(page.data,{gridSize:3,gridRows:2,source:'blank',brand:'MARD',colorsWithCode:[{hex:'#FFFFFF',code:'W1'},{hex:'#123456',code:'A1'},{hex:'#ABCDEF',code:'A2'}]});
  page._hexCodeMap={'#FFFFFF':'W1','#123456':'A1','#ABCDEF':'A2'}; page._hasUnsavedChanges=true;
  // Native rendering and viewport geometry are unrelated to persistence assertions.
  for (const name of ['_updateColorRows','_updateUsedColors','_updateAxisLabels','_drawFullGrid','_updateCanvasRect','_updateCanvasAreaRect','_updateCurrentColorUsage','_syncCanUndoRedo']) page[name]=()=>{};
  page._getSnappedCanvasLayout=(cols,rows)=>({canvasSize:cols*10,canvasWidth:cols*10,canvasHeight:rows*10,cellSize:10,coordinateCellSize:10,boardInset:10,boardCanvasWidth:cols*10+20,boardCanvasHeight:rows*10+20,renderDpr:2});
  function requests(route,method) { return state.requests.filter(r=>r.url.endsWith(route) && (!method || r.method===method)); }
  function pending(route) { const r=state.requests.find(r=>!r.settled && r.url.endsWith(route)); assert.ok(r,'pending request '+route); return r; }
  function respond(r,data,status=200,extra={}) { if(typeof r==='string')r=pending(r); assert.equal(r.settled,false);r.settled=true;r.success({statusCode:status,data:{code:0,data,...extra}}); }
  function error(r,key,status=409,data=null,code=40912) {respond(r,data,status,{code,message:key,errorKey:key});}
  function reject(r,message='request:fail timeout') {if(typeof r==='string')r=pending(r);assert.equal(r.settled,false);r.settled=true;r.fail({errMsg:message});}
  function edit(hex='#654321') {page._pixelStore.setPixelHex(0,Math.min(2,page._pixelStore.gridSize-1),hex);page._hasUnsavedChanges=true;page._recoverySavedClean=false;}
  function modal(confirm=true,content='Synthetic work') {const o=state.modals.at(-1);assert.ok(o,'modal exists');if(o.success)o.success({confirm,content});if(o.complete)o.complete();}
  async function loadDraft(id=31,hex='#71543A') {
    const work=page._loadDraftForEdit(id);
    respond('/draft/detail/'+id,{id,name:'Synthetic draft '+id,brand:'MARD',draftWriteToken:'a'.repeat(64),mappedPixelData:[[{id:'S1',hex,r:113,g:84,b:58},{isExternal:true}],[{id:'S1',hex,r:113,g:84,b:58},{id:'S1',hex,r:113,g:84,b:58}]]});
    await work; await flush();assert.equal(page.data.editBlocked,false,'actual draft load succeeded');assert.equal(page.data.editingDraftId,id);
  }
  async function saveBox(id=7,name='Synthetic box') {const work=page._saveToBox(name);respond('/box/save',{id});await work;return id;}
  function focus() {
    const p=makePage('pages/focus-mode/focus-mode.js');
    p._focusOwner=values.get('sessionId'); p._focusVisible=true;p._destroyed=false;p._focusInteractionEpoch=0;p._focusStartRecorded=false;p._focusStartInFlight=false;p._displayedDrawingRevision=null;
    p._focusRequest=load('utils/request.js').forOwner(p._focusOwner,()=>p._focusCurrent());
    p._progressRequest=load('utils/request.js').forOwner(p._focusOwner,()=>p._progressOwnerCurrent());
    p._pendingProgress=null;p._progressSavePromise=null;p._acknowledgedProgress='';
    // No native Canvas initialization: persisted grid/progress paths are real.
    for(const name of ['_updateCanvasRect','_redrawAll','_drawGrid','_drawBase','_drawText','_buildRunIndexes','_updateRowColLists','_updateRemaining']) if(typeof p[name]==='function')p[name]=()=>{};
    return p;
  }
  function result() {
    const p=makePage('pages/result/result.js');
    patternOp.withOwner({onLoad(){}}).onLoad.call(p);
    const cell={id:'A1',hex:'#123456',r:18,g:52,b:86};
    Object.assign(p.data,{mappedPixelData:[[cell,{isExternal:true}]],gridData:[[0,-1]],colorPalette:[cell],gridSize:2,brandName:'MARD',colorCount:1,sourceType:'LOCAL'});
    return p;
  }
  function preview() {
    const p=makePage('pages/preview/preview.js');
    patternOp.withOwner({onLoad(){}}).onLoad.call(p);
    const cell={id:'A1',hex:'#123456',r:18,g:52,b:86};
    Object.assign(p.data,{mappedPixelData:[[cell,{isExternal:true}]],gridData:[[0,-1]],colorPalette:[cell],currentSize:2,brandName:'MARD',colorCount:1,sourceType:'LOCAL',isHydrated:true,loading:false});
    return p;
  }
  function tempBetaResult() {
    const definition=load('mixins/temp-beta-result.js')({data:{}});
    const p={...definition,data:clone(definition.data),setData(patch,done){Object.assign(this.data,patch);if(done)done();}};
    p.onLoad({taskId:'Synthetic_Existing_Task'});p._betaVisible=true;p._betaGridSha256='a'.repeat(64);
    Object.assign(p.data,{boxId:'7',patternStatus:'PATTERN_READY',experiencePatternReady:true,patternKind:'EXPERIENCE_PATTERN',isGenerating:false});
    return p;
  }
  function libraryPage() {
    const p=makePage('pages/my-patterns/my-patterns.js');p.onLoad();p._visible=true;p._owner=values.get('sessionId');
    return p;
  }
  function standaloneList(kind) {
    assert.ok(['draft','history'].includes(kind));
    const p=makePage('pages/'+kind+'/'+kind+'.js');p.calcNavTop=()=>{};p.onLoad();
    p._visible=true;p['_'+kind+'Owner']=values.get('sessionId');
    return p;
  }
  return {page,state,values,storage,patternOp,identity,PixelStore,root,requests,pending,respond,error,reject,edit,modal,loadDraft,saveBox,focus,result,preview,tempBetaResult,libraryPage,standaloneList,load,wx};
}
module.exports={fixture,flush,clone,root,IDENTITY_A,IDENTITY_B,OWNER_A,OWNER_B,IDENTITY_CAP,unboundCapabilities};
