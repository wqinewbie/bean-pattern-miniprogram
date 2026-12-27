'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {fixture,flush}=require('./protocol-harness.cjs');
function deferred(){let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});return {promise,resolve,reject};}
function setup(){const f=fixture(),p=f.libraryPage();let stops=0;f.wx.stopPullDownRefresh=()=>{stops++;};return {f,p,stops:()=>stops};}
test('native library refresh shares one pending read and clears spinner after completion',async()=>{const {p,stops}=setup(),d=deferred();let reads=0;p.loadPatterns=()=>{reads++;return d.promise;};const a=p.onPullDownRefresh(),b=p.onPullDownRefresh();await flush();assert.equal(reads,1);assert.equal(a,b);assert.equal(p.data.refreshing,true);d.resolve();await a;assert.equal(p.data.refreshing,false);assert.equal(stops(),1);});
test('failed refresh releases indicator and allows a genuine retry',async()=>{const {p}=setup(),d=deferred();p.loadPatterns=()=>d.promise;const a=p.onPullDownRefresh();d.reject(Error('synthetic read failure'));await assert.rejects(a);assert.equal(p.data.refreshing,false);let reads=0;p.loadPatterns=async()=>{reads++;};await p.onPullDownRefresh();assert.equal(reads,1);assert.equal(p.data.refreshing,false);});
test('hidden refresh completion cannot clear a later refresh indicator or work handle',async()=>{const {p}=setup(),old=deferred(),next=deferred();p.loadPatterns=()=>old.promise;const a=p.onPullDownRefresh();await flush();p.onHide();p._visible=true;p.loadPatterns=()=>next.promise;const b=p.onPullDownRefresh();await flush();old.resolve();await a;assert.equal(p.data.refreshing,true);assert.equal(p._refreshWork,b);next.resolve();await b;assert.equal(p.data.refreshing,false);assert.equal(p._refreshWork,null);});
