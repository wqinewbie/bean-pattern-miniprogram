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
  f.respond('/box/detail/17',{id:'17',originalImageUrl:FRESH,sourceTaskId:'SYNTHETIC_TASK'});await flush();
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
  f.p.onRetryOriginalPreview();await flush();f.respond('/box/detail/17',{id:'17',inputImageUrl:FRESH,sourceTaskId:'SYNTHETIC_TASK'});await flush();
  assert.equal(f.p.data.currentPreviewUrl,FRESH);assert.equal(f.p.data.originalUrl,FRESH);
});

test('changed source record cannot silently replace the original of an existing displayed grid',async()=>{
  for(const data of [{id:17,originalImageUrl:'https://synthetic.invalid/different.png',sourceTaskId:'SYNTHETIC_TASK'},
    {id:17,originalImageUrl:FRESH,sourceTaskId:'OTHER_SYNTHETIC_TASK'},
    {originalImageUrl:FRESH,sourceTaskId:'SYNTHETIC_TASK'},
    {id:18,originalImageUrl:FRESH,sourceTaskId:'SYNTHETIC_TASK'},{}]){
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
    const original=f.p.data.originalUrl;f.respond(request,{id:'17',originalImageUrl:FRESH,sourceTaskId:'SYNTHETIC_TASK'});await flush();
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
  f.respond('/history/detail/55',{id:55,sourceUrl:OLD});await flush();
  assert.equal(f.p.data.currentPreviewUrl,OLD);assert.equal(f.p.data.originalPreviewError,false);
  f.p.onOriginalPreviewError(stale);assert.equal(f.p.data.originalPreviewError,false);
});

test('a private original missing on first read can recover only for the same authorized document', async () => {
  for (const endpoint of ['preview', 'result']) {
    const f=fixture(), p=f[endpoint](), grid=p.data.gridData;
    p.setData({sourceType:'BOX',boxId:'17',privateOriginal:true,sourceHistoryId:'55',isHydrated:true,
      originalPreviewError:true,activeTab:'original',originalUrl:'',currentPreviewUrl:''});
    const retry=()=>endpoint==='preview' ? p.onRetryOriginalPreview() : p.onRetryResultOriginal();
    for (const response of [
      {id:17,historyId:55,sourceUrl:FRESH},
      {id:17,privateOriginal:true,historyId:56,sourceUrl:FRESH},
      {id:17,privateOriginal:true,historyId:55,originalImageUrl:FRESH},
      {id:17,privateOriginal:true,historyId:55,sourceUrl:'http://synthetic.invalid/unsigned'},
      {id:17,privateOriginal:true,historyId:55,sourceUrl:FRESH}]) {
      const work=retry();await flush();f.respond('/box/detail/17',response);await work;
      const expected=!!response.privateOriginal&&response.historyId===55&&response.sourceUrl===FRESH;
      assert.equal(p.data.originalPreviewError,!expected);
      assert.equal(p.data.currentPreviewUrl,expected?FRESH:'');
      assert.equal(p.data.gridData,grid);assert.equal(p.data.originalPreviewRetrying,false);
    }
  }
});

test('private album saves two charts before signing and retries only the missing original',async()=>{
  const f=setup(),{p,wx}=f, saved=[], downloads=[];
  p.setData({sourceTaskId:'',privateOriginal:true});
  wx.saveImageToPhotosAlbum=o=>{saved.push(o.filePath);o.success({});};
  wx.downloadFile=o=>{downloads.push(o.url);o.success({statusCode:200,tempFilePath:'wxfile://authorized.png'});};
  p.onOpenSaveImages();p.onToggleExportImage({currentTarget:{dataset:{kind:'original'}}});
  assert.ok(p.data.canExportOriginal&&p.data.exportOriginal);
  const work=p.onConfirmSaveImages();await flush();
  assert.deepEqual(saved,['wxfile://effect.png','wxfile://codes.png']);
  f.reject('/box/detail/17');await work;
  assert.match(p.data.exportError,/已保存 2 张.*原图暂不可用/);
  assert.equal(p.data.exportOriginal,true);assert.equal(p.data.exportCodes,false);assert.equal(p.data.exportEffect,false);
  assert.equal(downloads.length,0);assert.equal(f.state.toasts.filter(t=>t.icon==='success').length,0);
  const retry=p.onConfirmSaveImages();await flush();
  f.respond('/box/detail/17',{id:'17',privateOriginal:true,sourceUrl:FRESH});await retry;
  assert.deepEqual(downloads,[FRESH]);assert.deepEqual(saved,['wxfile://effect.png','wxfile://codes.png','wxfile://authorized.png']);
  assert.equal(p.data.showSaveImages,false);assert.equal(p.data.originalUrl,OLD);
  assert.equal(f.state.requests.filter(r=>r.method!=='GET').length,0);
});

test('no source means no original export, lost ownership during renewal never saves the old original',async()=>{
  const f=setup(),{p,wx}=f;let actions=0;
  p.setData({sourceType:'DRAFT',privateOriginal:true,originalUrl:''});
  p.onOpenSaveImages();p.onToggleExportImage({currentTarget:{dataset:{kind:'original'}}});
  assert.equal(p.data.canExportOriginal,false);assert.equal(p.data.exportOriginal,false);
  p.setData({sourceType:'BOX',sourceTaskId:'',originalUrl:OLD});
  p.onOpenSaveImages();p.setData({exportOriginal:true,exportEffect:false,exportCodes:false});
  wx.saveImageToPhotosAlbum=wx.downloadFile=()=>{actions++;};
  const work=p.onConfirmSaveImages();await flush();const req=f.pending('/box/detail/17');
  f.identity.clear();f.respond(req,{id:17,privateOriginal:true,sourceUrl:FRESH});await work;
  assert.equal(actions,0);assert.equal(f.state.toasts.filter(t=>t.icon==='success').length,0);
});
