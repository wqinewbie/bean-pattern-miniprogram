'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {fixture,flush,clone}=require('./protocol-harness.cjs');
// Minimal valid PNG from the canvas, before the AI export metadata is added.
const png=Uint8Array.from(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aP1sAAAAASUVORK5CYII=','base64'));

function setup(kind) {
  const f=fixture(),p=kind==='beta'?f.tempBetaResult():kind==='result'?f.result():f.preview();
  const downloads=[],native=[];
  f.wx.downloadFile=o=>{assert.match(o.url,/^https:\/\/synthetic.invalid\//);downloads.push(o);return {abort(){}};};
  const marked=new Map();
  f.wx.env={USER_DATA_PATH:'wxfile://usr'};
  f.wx.getFileSystemManager=()=>({
    readFile({filePath,success}) {
      assert.match(filePath,/^wxfile:\/\/(?:a|b)-(?:effect|codes)\.png$/);
      success({data:png.slice().buffer});
    },
    writeFile({filePath,data,success}) {
      assert.match(filePath,/^wxfile:\/\/usr\/bean-ai-export-[0-9a-f]{32}\.png$/);
      assert.ok(Buffer.from(data).includes(Buffer.from('XML:com.adobe.xmp')));
      marked.set(filePath,data);
      success({});
    },
    unlink({filePath}) { assert.ok(marked.delete(filePath)); }
  });
  f.wx.saveImageToPhotosAlbum=o=>{
    if (o.filePath.startsWith('wxfile://usr/')) assert.ok(marked.has(o.filePath));
    native.push(o);
  };
  p.setData({name:'Synthetic A',gridData:[['A1','A2']],originalUrl:'https://synthetic.invalid/a.png',originalImageUrl:'https://synthetic.invalid/a.png',
    renderedResultUrl:'wxfile://a-effect.png',renderedPatternUrl:'wxfile://a-codes.png',resultImageUrl:'wxfile://a-effect.png',colorNumberImageUrl:'wxfile://a-codes.png'});
  p.onOpenSaveImages();return {...f,p,downloads,native,kind};
}
function replace(f) {
  if(f.kind==='result')f.p._invalidateResultExports();
  else if(f.kind==='preview')f.p._detailEpoch=(f.p._detailEpoch||0)+1;
  else f.p._betaGridSha256='b'.repeat(64);
  f.p.setData({name:'Synthetic B',gridData:[['B1','B2']],originalUrl:'https://synthetic.invalid/b.png',originalImageUrl:'https://synthetic.invalid/b.png',
    renderedResultUrl:'wxfile://b-effect.png',renderedPatternUrl:'wxfile://b-codes.png',resultImageUrl:'wxfile://b-effect.png',colorNumberImageUrl:'wxfile://b-codes.png'});
}
function deliver(o,value={}) {assert.ok(!o.settled);o.settled=true;o.success(value);}
async function drain(f,work) {
  for(let i=0;i<8;i++) {
    await flush();for(const d of f.downloads)if(!d.settled)deliver(d,{statusCode:200,tempFilePath:'wxfile://downloaded-a.png'});
    for(const n of f.native)if(!n.settled)deliver(n);
  }
  await work;
}
function noCurrentSuccess(f) {
  assert.equal(f.state.toasts.some(t=>t.icon==='success'),false);assert.equal(f.p.data.savingToAlbum,false);
  assert.equal(f.p.data.name,'Synthetic B');assert.deepEqual(clone(f.p.data.gridData),[['B1','B2']]);
}
for(const kind of ['beta','result','preview']) {
  test(`${kind}: document replaced during image download cannot start native album save`,async()=>{
    const f=setup(kind);f.p.setData({exportOriginal:true,exportEffect:false,exportCodes:false});
    const work=f.p.onConfirmSaveImages();await flush();assert.equal(f.downloads.length,1);assert.equal(f.native.length,0);
    replace(f);await drain(f,work);noCurrentSuccess(f);assert.equal(f.native.length,0);
    assert.equal(f.p.data.exportOriginal,true);assert.match(f.p.data.exportError,/图纸已更新/);
  });
  test(`${kind}: an old native success cannot finish the new document or continue its batch`,async()=>{
    const f=setup(kind),work=f.p.onConfirmSaveImages();await flush();assert.equal(f.native.length,1);
    replace(f);await drain(f,work);noCurrentSuccess(f);assert.equal(f.native.length,1,'stop before old codes image');
    assert.equal(f.p.data.showSaveImages,true);assert.equal(f.p.data.exportEffect,true);assert.equal(f.p.data.exportCodes,true);
    assert.match(f.p.data.exportError,/上一版.*1.*图纸已更新/);
  });
}

test('result document invalidation cannot unlock a second native album batch',async()=>{
  const f=setup('result'),first=f.p.onConfirmSaveImages();await flush();assert.equal(f.native.length,1);
  replace(f);f.p.onOpenSaveImages();const second=f.p.onConfirmSaveImages();await flush();
  const countBeforeAck=f.native.length;await drain(f,Promise.all([first,second]));
  assert.equal(countBeforeAck,1);assert.equal(f.native.length,1);noCurrentSuccess(f);
});

test('native permission hide preserves a same-document batch and owner change still cancels it',async()=>{
  const f=setup('result'),work=f.p.onConfirmSaveImages();await flush();
  f.patternOp.withOwner({}).onHide.call(f.p);await drain(f,work);
  assert.equal(f.native.length,2);assert.equal(f.state.toasts.filter(t=>t.icon==='success').length,1);
  const g=setup('beta'),other=g.p.onConfirmSaveImages();await flush();g.values.set('sessionId','SYNTHETIC_OTHER_OWNER');
  await drain(g,other);assert.equal(g.native.length,1);assert.equal(g.state.toasts.length,0);
});
