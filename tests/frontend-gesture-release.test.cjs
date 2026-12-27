'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { fixture, root } = require('./protocol-harness.cjs');
const { createCropGesture } = require(require('node:path').join(root, 'utils/crop-gesture.js'));
const pt = (clientX, clientY, identifier = 1) => ({ clientX, clientY, identifier });
const end = (...changedTouches) => ({ type: 'touchend', touches: [], changedTouches });

test('crop keeps the last move for a missing release location and honors real terminal movement', () => {
  for (const [release, dx, dy] of [[pt(0,0),17,-12],[pt(178,300),22,-18],[pt(0,292),-156,-26]]) {
    let result;
    const gesture = createCropGesture({}, {
      read: () => ({ x:0, y:0, scale:1, originX:0, originY:0 }),
      apply: (...values) => { result = values; }
    });
    gesture.start({ touches:[pt(156,318)] });
    gesture.move({ touches:[pt(173,306)] });
    gesture.end(end(release));
    assert.deepEqual(result, [dx,dy,1]);
  }
});

test('a pinch never snaps to minimum zoom on release with two zero placeholders', () => {
  const query = { select() { return this; }, boundingClientRect(fn) {
    fn({left:0,top:0,width:300,height:300});return this;
  },exec() {} };
  let scale;
  const gesture = createCropGesture({ createSelectorQuery: () => query }, {
    read: () => ({ x:0,y:0,scale:1,originX:150,originY:150 }),
    apply: (x,y,k) => { scale=k; }
  });
  gesture.start({touches:[pt(115,150),pt(185,150,2)]});
  gesture.move({touches:[pt(101,150),pt(199,150,2)]});
  gesture.end(end(pt(0,0),pt(0,0,2)));
  assert.equal(scale, 1.4);
});

test('a zero release can only propose a confirmed hover and cannot execute a replacement', () => {
  const f=fixture(), p=f.page, before=p._buildColorStats();
  const item = { hex:'#123456', code:'A1', count:2 };
  f.wx.vibrateShort = () => {};
  p.data.usedColors=[item];
  let proposal;
  p._askColorReplacement = (drag,hit) => { proposal=hit; };
  p._getColorAtPosition = (x,y,done) => done(x===44 && y===320 ? item.hex : '');
  for (const [type,pos,hit] of [['touchcancel',pt(0,0),false],['touchend',pt(45,320),false],['touchend',pt(0,0),true]]) {
    proposal=null;
    p._colorDrag={ context:p._captureDrawSaveContext(),touchId:1,color:'#ABCDEF' };
    p.data.isDraggingColor=true;
    p.onColorDragMove({touches:[pt(44,320)]});
    p.onColorDragEnd({...end(pos),type});
    assert.equal(!!proposal,hit);
    assert.deepEqual(p._buildColorStats(),before);
  }
});
