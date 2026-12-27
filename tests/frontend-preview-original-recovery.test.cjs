'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {fixture,flush}=require('./protocol-harness.cjs');
const OLD='https://synthetic.invalid/source.png?signature=expired';
const FRESH='https://synthetic.invalid/source.png?signature=fresh';
function setup(){
  const f=fixture(),p=f.preview();p.selectComponent=()=>null;
  p.setData({sourceType:'BOX',boxId:'17',sourceTaskId:'SYNTHETIC_TASK',hasPatternData:true,hasResultData:true,
    activeTab:'original',originalUrl:OLD,currentPreviewUrl:OLD,renderedResultUrl:'wxfile://effect.png',renderedPatternUrl:'wxfile://codes.png'});
  const event=(src=OLD,version=0)=>({currentTarget:{dataset:{src,version}},detail:{errMsg:'controlled unavailable original'}});
  return {...f,p,event};
}

test('original error and retry controls are bound; refresh is a single owned GET and retains the grid',async()=>{
  const text=fs.readFileSync(path.join(__dirname,'../pages/preview/preview.wxml'),'utf8');
  assert.match(text,/binderror="onOriginalPreviewError"/);assert.match(text,/bindtap="onRetryOriginalPreview"/);
  const f=setup(),grid=f.p.data.gridData,palette=f.p.data.colorPalette;
  f.p.onOriginalPreviewError(f.event());assert.equal(f.p.data.originalPreviewError,true);
  assert.equal(f.p.data.currentPreviewUrl,'');f.p.onRetryOriginalPreview();f.p.onRetryOriginalPreview();await flush();
  assert.equal(f.requests('/box/detail/17','GET').length,1);
  f.respond('/box/detail/17',{originalImageUrl:FRESH,sourceTaskId:'SYNTHETIC_TASK'});await flush();
  assert.equal(f.p.data.originalUrl,FRESH);assert.equal(f.p.data.currentPreviewUrl,FRESH);
  assert.equal(f.p.data.originalPreviewError,false);assert.equal(f.p.data.originalPreviewRetrying,false);
  assert.equal(f.p.data.gridData,grid);assert.equal(f.p.data.colorPalette,palette);
  assert.equal(f.p.data.renderedResultUrl,'wxfile://effect.png');assert.equal(f.p.data.renderedPatternUrl,'wxfile://codes.png');
  assert.ok(f.state.requests.every(r=>r.method==='GET'&&r.url.endsWith('/box/detail/17')));
  f.p.onOriginalPreviewError(f.event());assert.equal(f.p.data.originalPreviewError,false,'old image event is ignored');
});

test('network failure retains original error and grid; explicit retry refreshes mirror from the new URL',async()=>{
  const f=setup(),grid=f.p.data.gridData;f.p.setData({mirrorOn:true});
  f.p.onOriginalPreviewError(f.event());f.p.onRetryOriginalPreview();await flush();
  f.reject('/box/detail/17');await flush();
  assert.equal(f.p.data.originalPreviewError,true);assert.equal(f.p.data.originalPreviewRetrying,false);assert.equal(f.p.data.gridData,grid);
  f.p.onRetryOriginalPreview();await flush();f.respond('/box/detail/17',{inputImageUrl:FRESH,sourceTaskId:'SYNTHETIC_TASK'});await flush();
  assert.equal(f.p.data.currentPreviewUrl,FRESH+'&imageMogr2/flip/horizontal');assert.equal(f.p.data.originalUrl,FRESH);
});

test('changed source record cannot silently replace the original of an existing displayed grid',async()=>{
  for(const data of [{originalImageUrl:'https://synthetic.invalid/different.png',sourceTaskId:'SYNTHETIC_TASK'},
    {originalImageUrl:FRESH,sourceTaskId:'OTHER_SYNTHETIC_TASK'},{}]){
    const f=setup(),grid=f.p.data.gridData;f.p.onOriginalPreviewError(f.event());f.p.onRetryOriginalPreview();await flush();
    f.respond('/box/detail/17',data);await flush();
    assert.equal(f.p.data.originalPreviewError,true);assert.equal(f.p.data.originalUrl,OLD);assert.equal(f.p.data.gridData,grid);
    assert.equal(f.p.data.originalPreviewRetrying,false);
  }
});

test('hidden, replaced document, identity change and unload reject a late refreshed original',async()=>{
  for(const boundary of ['hide','document','identity','unload']){
    const f=setup();f.p.onOriginalPreviewError(f.event());f.p.onRetryOriginalPreview();await flush();const request=f.pending('/box/detail/17');
    if(boundary==='hide')f.p.onHide();
    if(boundary==='document')f.p.setData({gridData:[[0,0]]});
    if(boundary==='identity')f.identity.clear();
    if(boundary==='unload')f.p.onUnload();
    const original=f.p.data.originalUrl;f.respond(request,{originalImageUrl:FRESH,sourceTaskId:'SYNTHETIC_TASK'});await flush();
    assert.equal(f.p.data.originalUrl,original,boundary);assert.notEqual(f.p.data.currentPreviewUrl,FRESH,boundary);
    if(boundary==='hide'){
      f.p.onShow();assert.equal(f.p.data.originalPreviewRetrying,false,'return enables explicit retry after old job cancellation');
      f.p.onRetryOriginalPreview();await flush();assert.equal(f.requests('/box/detail/17','GET').length,2);
    }
  }
});

test('same URL refresh increments image attempt and ignores prior errors; history uses its owned endpoint',async()=>{
  const f=setup();f.p.setData({sourceType:'HISTORY',historyId:'55',boxId:null,sourceTaskId:''});
  const stale=f.event();f.p.onOriginalPreviewError(stale);f.p.onRetryOriginalPreview();await flush();
  f.respond('/history/detail/55',{sourceUrl:OLD});await flush();
  assert.equal(f.p.data.currentPreviewUrl,OLD);assert.equal(f.p.data.originalPreviewError,false);
  f.p.onOriginalPreviewError(stale);assert.equal(f.p.data.originalPreviewError,false);
});
