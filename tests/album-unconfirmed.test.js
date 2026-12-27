'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const flush=async()=>{for(let i=0;i<30;i++)await Promise.resolve();};
function fixture(two=false){
 const state={owner:'SYNTHETIC_OWNER',native:[],toasts:[],timers:new Map(),patches:[]};
 const timers={setTimeout(fn,delay){const id={};state.timers.set(id,{fn,delay});return id;},clearTimeout(id){state.timers.delete(id);}};
 const wx={showToast:v=>state.toasts.push(v),saveImageToPhotosAlbum:v=>state.native.push(v)};
 function load(name,deps){const module={exports:{}};vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../utils',name),'utf8'),{module,require:k=>{assert.ok(k in deps,k);return deps[k];},wx,...timers});return module.exports;}
 const native=load('save-image.js',{}),storage={KEYS:{SESSION_ID:'session'},get:()=>state.owner};
 const flow=load('flow-pattern-actions.js',{'./storage':storage,'./request':{},'./login-trigger':{},'./name-helper':{},'./flow-navigation':{},'./save-image':native});
 const page={...flow.panelMethods(async()=>({effect:'/synthetic-effect.png',codes:'/synthetic-codes.png'})),data:{},setData(v){state.patches.push(v);Object.assign(this.data,v);},_patternVisible:true,_patternEpoch:1};
 page.onOpenSaveImages();if(!two)page.data.exportCodes=false;
 function overdue(){const timer=[...state.timers.values()].find(x=>x.delay===30000);assert.ok(timer,'native wait watchdog armed');timer.fn();}
 return {page,state,overdue};
}
test('unknown native save can be left and reopened without resending or claiming success',async()=>{
 const f=fixture(),work=f.page.onConfirmSaveImages();await flush();assert.equal(f.state.native.length,1);
 f.overdue();assert.equal(f.page.data.albumSaveUnconfirmed,true);assert.match(f.page.data.exportError,/尚未.*确认/);
 f.page.onCloseSaveImages();assert.equal(f.page.data.showSaveImages,false);assert.equal(f.page.data.savingToAlbum,true);
 f.page.onOpenSaveImages();assert.equal(f.page.data.showSaveImages,true);assert.equal(f.page.data.albumSaveUnconfirmed,true);
 assert.equal(f.page.data.exportCodes,false);await f.page.onConfirmSaveImages();assert.equal(f.state.native.length,1);assert.equal(f.state.toasts.length,0);
 f.state.native[0].success({});await work;assert.equal(f.page.data.savingToAlbum,false);assert.equal(f.page.data.albumSaveUnconfirmed,false);assert.equal(f.state.toasts.length,1);
});
test('late native denial resolves the warning as failure and permits an explicit later retry',async()=>{
 const f=fixture(),work=f.page.onConfirmSaveImages();await flush();f.overdue();f.state.native[0].fail({errMsg:'synthetic denied'});await work;
 assert.equal(f.page.data.savingToAlbum,false);assert.equal(f.page.data.albumSaveUnconfirmed,false);assert.match(f.page.data.exportError,/尚未保存/);assert.equal(f.state.toasts.length,0);
});
test('an owner change suppresses both the watchdog and late native completion UI',async()=>{
 const f=fixture(),work=f.page.onConfirmSaveImages();await flush();f.state.owner='SYNTHETIC_OTHER';const count=f.state.patches.length;
 f.overdue();assert.equal(f.state.patches.length,count);f.state.native[0].success({});await work;assert.equal(f.state.patches.length,count);assert.equal(f.state.toasts.length,0);
});
test('a pending second image retains partial completion and cannot be silently counted saved',async()=>{
 const f=fixture(true),work=f.page.onConfirmSaveImages();await flush();f.state.native[0].success({});await flush();assert.equal(f.state.native.length,2);
 f.overdue();assert.equal(f.page.data.exportEffect,false);assert.equal(f.page.data.exportCodes,true);assert.equal(f.page.data.albumSaveUnconfirmed,true);
 f.state.native[1].fail({errMsg:'synthetic denied'});await work;assert.match(f.page.data.exportError,/已保存 1 张/);assert.equal(f.state.toasts.length,0);assert.equal(f.page.data.savingToAlbum,false);
});
