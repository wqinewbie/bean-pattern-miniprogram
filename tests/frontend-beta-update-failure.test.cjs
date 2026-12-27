'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {fixture,flush}=require('./protocol-harness.cjs');
function setup(){
 const f=fixture(),p=f.tempBetaResult(),cell={id:'H1',r:255,g:255,b:255};
 const pattern={patternKind:'EXPERIENCE_PATTERN',width:1,height:1,mappedPixelData:[[cell]],gridSha256:'a'.repeat(64)};
 const task={status:'SUCCESS',resultKind:'AI_DESIGN_PREVIEW',aiPreviewStatus:'AI_PREVIEW_READY',aiImageUrl:'https://synthetic.invalid/retained.png',patternStatus:'PATTERN_READY',patternReady:false,experiencePatternReady:true,patternKind:'EXPERIENCE_PATTERN',experiencePattern:pattern,patternSizingMode:'AUTO_CONTINUOUS_V3',patternTargetSizingMode:'AUTO_CONTINUOUS_V3',patternAdaptiveRetryAllowed:true};
 Object.assign(p.data,{resultImageUrl:'wxfile://old-effect',colorNumberImageUrl:'wxfile://old-codes'});
 p._betaRenderedPattern=JSON.stringify([p.data.taskId,1,1,pattern.mappedPixelData]);
 p.renderFromMappedData=()=>assert.fail('unchanged failed update must keep existing exports');
 async function read(extra){const work=p.loadBetaResult();await flush();f.respond('/ai/task/Synthetic_Existing_Task',{...task,...extra});await work;}
 return {f,p,read};
}
test('failed free update reports retained old result; success refresh clears only update warning',async()=>{
 const {f,p,read}=setup();await read({patternResizeErrorCode:'PATTERN_RETRY_FAILED'});
 assert.match(p.data.patternUpdateError,/更新未完成.*上一次成功/);assert.equal(p.data.experiencePatternReady,true);
 assert.equal(p.data.resultImageUrl,'wxfile://old-effect');assert.equal(p._betaGridSha256,'a'.repeat(64));assert.equal(p.data.boxId,'7');
 await read({patternResizeErrorCode:null,patternAdaptiveRetryAllowed:false});assert.equal(p.data.patternUpdateError,'');
 assert.equal(p.data.resultImageUrl,'wxfile://old-effect');assert.equal(f.state.requests.filter(r=>r.method==='POST').length,0);
});
test('pending resize hides terminal warning and identity clear removes it',async()=>{
 const {p,read}=setup();await read({patternResizeErrorCode:'PATTERN_RETRY_FAILED'});assert.ok(p.data.patternUpdateError);
 await read({patternResizeErrorCode:'PATTERN_RETRY_FAILED',patternResizeInProgress:true});assert.equal(p.data.patternUpdateError,'');
 await read({patternResizeErrorCode:'PATTERN_RETRY_FAILED'});assert.ok(p.data.patternUpdateError);p.clearBetaImages();assert.equal(p.data.patternUpdateError,'');
});
