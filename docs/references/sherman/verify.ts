import assert from 'node:assert/strict';
import fs from 'node:fs';
import {validateTankDraft} from '../../../src/tank-editor/validation';
import type {ModelNode,TankModelSpec,TankSpec} from '../../../src/tanks/core/types';
import model from '../../../src/tanks/sherman/model.json';
import tank from '../../../src/tanks/sherman/tank.json';
const issues=validateTankDraft(tank as TankSpec,model as TankModelSpec,'sherman');
assert.equal(issues.filter(i=>i.severity==='error').length,0,JSON.stringify(issues));
function checkVertices(node:ModelNode) {
  if(node.type==='polyhedron') {
    for(const v of node.vertices) assert.ok(v.length===3 && v.every(Number.isFinite),node.id+' invalid vertex '+JSON.stringify(v));
  } else if(node.type==='group') node.children.forEach(checkVertices);
  else if(node.type==='repeat'||node.type==='mirror') checkVertices(node.child);
}
Object.values((model as TankModelSpec).slots).flat().forEach(checkVertices);
type Bounds=Record<string,{min:number[],max:number[]}>;
const read=(name:string):Bounds=>JSON.parse(fs.readFileSync(new URL(name,import.meta.url),'utf8'));
const before=read('before-bounds.json'),after=read('after-bounds.json');
const center=(b:Bounds,id:string,axis:number)=>(b[id].min[axis]+b[id].max[axis])/2;
const width=(b:Bounds,id:string,axis:number)=>b[id].max[axis]-b[id].min[axis];
// Pixels independently read from the downloaded Dyer drawing. Cameras remain
// fixed between captures; fitting is in the model, never in the image transform.
const landmarks:[string,number,(b:Bounds)=>number][]=[
 ['Side: hull nose',176,b=>618-b['rounded-differential-housing'].max[2]*150],
 ['Side: lower glacis junction',260,b=>618-b['m4-welded-upper-hull'].max[2]*150],
 ['Side: hull deck height',284,b=>582-b['m4-welded-upper-hull'].max[1]*150],
 ['Side: side plate bottom',390,b=>582-b['m4-welded-upper-hull'].min[1]*150],
 ['Side: hull rear',1050,b=>618-b['m4-welded-upper-hull'].min[2]*150],
 ['Side: turret front',470,b=>618-b['d50878-low-bustle-casting'].max[2]*150],
 ['Side: turret rear',783,b=>618-b['d50878-low-bustle-casting'].min[2]*150],
 ['Side: turret roof',168,b=>582-b['d50878-low-bustle-casting'].max[1]*150],
 ['Side: turret lower edge',277,b=>582-b['d50878-low-bustle-casting'].min[1]*150],
 ['Side: gun axis',239,b=>582-center(b,'75mm-m3-short-exposed-barrel',1)*150],
 ['Side: muzzle',171,b=>618-b['plain-75mm-muzzle'].max[2]*150],
 ['Side: sprocket center',222,b=>618-center(b,'left-drive-sprocket-hub',2)*150],
 ['Side: idler center',989,b=>618-center(b,'left-rear-idler-hub',2)*150],
 ['Side: front bogie',362,b=>618-center(b,'left-bogie-0-cast-housing',2)*150],
 ['Side: middle bogie',587,b=>618-center(b,'left-bogie-1-cast-housing',2)*150],
 ['Side: rear bogie',813,b=>618-center(b,'left-bogie-2-cast-housing',2)*150],
 ['Side: foremost road wheel',295,b=>618-center(b,'left-bogie-0-wheel-hub-1',2)*150],
 ['Side: rearmost road wheel',881,b=>618-center(b,'left-bogie-2-wheel-hub--1',2)*150],
 ['Side: road wheel height',527,b=>582-center(b,'left-bogie-0-wheel-hub-1',1)*150],
 ['Top: upper hull width',413,b=>width(b,'m4-welded-upper-hull',0)*151],
 ['Top: hatch center longitudinal',676,b=>626-center(b,'commander-split-hatch-ring',2)*151],
 ['Top: hatch center lateral',841,b=>907+center(b,'commander-split-hatch-ring',0)*151],
 ['Top: hatch diameter',134,b=>width(b,'commander-split-hatch-ring',0)*151],
 ['Front: upper hull width',407,b=>width(b,'m4-welded-upper-hull',0)*150],
 ['Front: turret width',311,b=>width(b,'d50878-low-bustle-casting',0)*150],
 ['Front: track outside span',393,b=>(b['right-continuous-track'].max[0]-b['left-continuous-track'].min[0])*150],
 ['Side: road wheel 2',429,b=>618-center(b,'left-bogie-0-wheel-hub--1',2)*150],
 ['Side: road wheel 3',520,b=>618-center(b,'left-bogie-1-wheel-hub-1',2)*150],
 ['Side: road wheel 4',654,b=>618-center(b,'left-bogie-1-wheel-hub--1',2)*150],
 ['Side: road wheel 5',745,b=>618-center(b,'left-bogie-2-wheel-hub-1',2)*150],
 ['Side: rear mudguard end',1083,b=>618-b['left-rear-mudflap'].min[2]*150],
 ['Side: aerial tip',41,b=>582-b['antenna-whip'].max[1]*150],
 ['Side: access flap centre',682,b=>618-center(b,'left-pistol-port',2)*150],
 ['Top: crew hatch lateral',827,b=>907+center(b,'left-small-crew-hatch',0)*151],
 ['Top: crew hatch longitudinal',398,b=>626-center(b,'left-small-crew-hatch',2)*151],
 ['Top: hatch periscope lateral',805,b=>907+center(b,'commander-periscope',0)*151],
 ['Top: hatch periscope longitudinal',676,b=>626-center(b,'commander-periscope',2)*151],
 ['Top: engine access cover rear edge',997,b=>626-b['radial-engine-rear-deck'].min[2]*151],
 ['Top: engine inlet rear edge',859,b=>626-b['rear-deck-inlet'].min[2]*151],
 ['Top: filler centre',803,b=>626-center(b,'left-fuel-filler',2)*151],
 ['Front: light centres span',284,b=>(center(b,'right-headlamp-lens',0)-center(b,'left-headlamp-lens',0))*150],
 ['Front: light height',1509,b=>1736-center(b,'left-headlamp-lens',1)*150],
 ['Front: tow lug centres span',123,b=>(center(b,'right-front-tow-lug',0)-center(b,'left-front-tow-lug',0))*150],
 ['Rear: tow eye centres span',151,b=>(center(b,'right-rear-tow-eye',0)-center(b,'left-rear-tow-eye',0))*150],
 ['Rear: track ground line',1736,b=>1736-b['left-batched-track-shoes'].min[1]*150],
];
for(const [name,ref,f]of landmarks)assert.ok(Math.abs(f(after)-ref)<=12,`${name}: ${f(after)} vs ${ref}`);
for(const [side,nodes] of [['left',model.slots.tracksLeft],['right',model.slots.tracksRight]] as const){
  const track=nodes.find(n=>n.id===side+'-continuous-track');
  assert.ok(track?.shape?.holes?.[0]);
  const inner=track.shape.holes[0];
  const groundY=Math.min(...inner.map(p=>p[1]));
  assert.ok(Math.abs(after[side+'-batched-track-shoes'].min[1])<1e-5,side+' pads on ground');
  for(let i=0;i<3;i++)for(const end of [-1,1]){
    const id=side+'-bogie-'+i+'-tire-'+end;
    for(const axis of [1,2])assert.ok(Math.abs(width(after,id,axis)-.508)<1e-5,id+' circular 508 mm wheel');
    assert.ok(Math.abs(after[id].min[1]-groundY)<1e-5,id+' touches belt');
  }
}
assert.ok(Math.abs(after['plain-75mm-muzzle'].max[2]-(tank.mounts.turretOffset[2]+tank.mounts.gunPivotOffset[2]+tank.mounts.muzzleDistance))<1e-5,'Muzzle spawn aligned to bore exit');
assert.ok(after['lower-hull-tub'].max[1]>=after['m4-welded-upper-hull'].min[1],'Hull sections must join');
for(const id of ['rear-air-cleaner','air-cleaner-cap','air-cleaner-bracket']){
  assert.ok(after['left-'+id].min[0]>after['left-batched-track-shoes'].max[0],'left '+id+' clears the track');
  assert.ok(after['right-'+id].max[0]<after['right-batched-track-shoes'].min[0],'right '+id+' clears the track');
}
const errors=(b:Bounds)=>landmarks.map(([,ref,f])=>Math.abs(f(b)-ref));
const mean=(xs:number[])=>xs.reduce((a,b)=>a+b,0)/xs.length;
const report='# Sherman rendered landmark verification\n\nFixed cameras; pixels in the 1200 × 1800 Dyer drawing. Acceptance tolerance: 12 px (~80 mm), for game-scale proportions.\n\n| Landmark | Reference | Before | After | Final error |\n|---|---:|---:|---:|---:|\n'+landmarks.map(([n,r,f])=>`| ${n} | ${r} | ${f(before).toFixed(2)} | ${f(after).toFixed(2)} | ${Math.abs(f(after)-r).toFixed(2)} |`).join('\n')+`\n\n${landmarks.length}/${landmarks.length} pass. Mean error: ${mean(errors(before)).toFixed(2)} → ${mean(errors(after)).toFixed(2)} px. Maximum final error: ${Math.max(...errors(after)).toFixed(2)} px.\n\nSchema, circular 508 mm wheels, wheel/track contact, hull section continuity, air cleaner/track clearance and muzzle/spawn alignment pass.\n`;
fs.writeFileSync(new URL('./measurements.md',import.meta.url),report);console.log(report);
