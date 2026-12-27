'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {fixture}=require('./protocol-harness.cjs');
function page(width,safeBottom=0,used=true) { const p=fixture().page;p._rpxToPx=width/750;p._colorbarSafeBottomPx=safeBottom;p.data.usedColors=used?[{hex:'#123456',count:1}]:[];return p; }
test('320px compact palette accommodates measured two-row content and current-color label',()=>{const p=page(320),pixels=p._getCompactColorbarHeight()*p._rpxToPx;assert.ok(pixels>=197,'native content needed at least197px; old170.67 clipped the second row');assert.ok(pixels<260,'compact panel must still leave a drawable workspace');});
test('safe bottom is reserved in addition to the measured compact content',()=>{const p=page(375,34);assert.ok(p._getCompactColorbarHeight()*p._rpxToPx-34>=197);});
test('wide viewport retains sufficient existing compact height and empty state remains smaller',()=>{const p=page(430);assert.equal(p._getCompactColorbarHeight(),400);p.data.usedColors=[];assert.ok(p._getCompactColorbarHeight()<400);});
test('touch release at responsive compact height does not silently switch to expanded mode',()=>{const p=page(320,34);p.data.colorbarHeight=p._getCompactColorbarHeight();p.data.colorbarExpanded=false;p._refreshVirtualColors=()=>{};p.onColorbarTouchEnd({});assert.equal(p.data.colorbarExpanded,false);assert.equal(p.data.colorbarHeight,p._getCompactColorbarHeight());});

test('measured canvas host above the palette is not reduced a second time',()=>{const p=page(320);const w=p._getVisualWorkspaceMetrics({left:0,top:120,width:320,height:237});assert.equal(w.height,237);assert.equal(w.centerY,118.5);});

test('wide-screen rpx content receives the whole safe inset, not just the fixed-px minimum',()=>{const p=page(430,34);assert.ok(p._getCompactColorbarHeight()*p._rpxToPx-34>=225,'native430px content and2rows need at least225px above the home inset');});

test('measured host beside toolbar uses all its remaining width without a second inset',()=>{const p=page(430);const w=p._getVisualWorkspaceMetrics({left:55,top:150,width:375,height:518});assert.equal(w.left,0);assert.equal(w.width,375);});
