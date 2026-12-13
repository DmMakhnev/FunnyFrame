import {test} from 'node:test';
import assert from 'node:assert/strict';
import {rememberCarousels,restoreCarousels} from '../public/carousel-position.js';
function strip(key,{scroll=0,activeLeft=null,activeWidth=76,width=300}={}){
 return {dataset:{carouselKey:key},scrollLeft:scroll,getBoundingClientRect:()=>({left:0,right:width}),querySelector(){return activeLeft===null?null:{getBoundingClientRect:()=>({left:activeLeft-this.scrollLeft,right:activeLeft-this.scrollLeft+activeWidth})};}};
}
const root=rows=>({querySelectorAll:()=>rows});
test('switching from photo five to six preserves input and operation carousel offsets across full redraws',()=>{
 const positions=new Map();rememberCarousels(root([strip('inputs:set',{scroll:330}),strip('operations:set',{scroll:235}),strip('stages:five',{scroll:80})]),positions);
 const inputs=strip('inputs:set',{activeLeft:450}),operations=strip('operations:set'),otherStages=strip('stages:six');restoreCarousels(root([inputs,operations,otherStages]),positions);
 assert.equal(inputs.scrollLeft,330);assert.equal(operations.scrollLeft,235);assert.equal(otherStages.scrollLeft,0);
 const originalStages=strip('stages:five');restoreCarousels(root([originalStages]),positions);assert.equal(originalStages.scrollLeft,80);
});
test('an active distant photo is brought inside its strip without scrolling the whole page or another set',()=>{
 const positions=new Map([['inputs:set',330]]),row=strip('inputs:set',{activeLeft:650});restoreCarousels(root([row]),positions);assert.equal(row.scrollLeft,429);
 const other=strip('inputs:other');restoreCarousels(root([other]),positions);assert.equal(other.scrollLeft,0);
});
