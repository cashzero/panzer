import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {prepareTrack} from '../../../src/tanks/core/runningGear';
import type {TankSpec,TankModelSpec} from '../../../src/tanks/core/types';
import {VIEWS} from './views';

const read = (path:string) => JSON.parse(readFileSync(new URL(path,import.meta.url),'utf8'));
const spec: TankSpec = read('../../../src/tanks/kv1/tank.json');
const model: TankModelSpec = read('../../../src/tanks/kv1/model.json');
const base: TankSpec = JSON.parse(execFileSync('git',['show','cd38ed4:src/tanks/kv1/tank.json'],{encoding:'utf8'}));
const tuning = ({mounts, armorModel, ...rest}:TankSpec) => rest;
assert.deepEqual(tuning(spec),tuning(base));
const original = new Map(base.armorModel.plates.map(p=>[p.id,p.armorThickness]));
for (const p of spec.armorModel.plates) {
  const thickness = original.get(p.id) ?? (p.zone==='gun' ? 90 :
    p.id==='turret-overhang' || p.id==='engine-deck' || p.id==='deck-step' ? 30 :
    p.zone==='turret' ? 90 : 70);
  assert.equal(p.armorThickness, thickness, p.id);
}
for (const nodes of [model.slots.tracksLeft,model.slots.tracksRight]) {
  const gear = prepareTrack(nodes)!;
  assert.equal(gear.count,88);
  assert.equal(gear.axles.length,11);
  for (const axle of gear.axles.filter(a=>a.y<.5)) assert.ok(Math.abs(axle.y-axle.radius-.06)<.001);
}

// Native pixel landmarks, using the same world-to-panel mapping for both captures.
const axes = {side:[-3,-2],top:[-3,1],front:[1,-2],rear:[-1,-2]};
type View = keyof typeof axes;
type Point = [View,string,'x'|'y','min'|'mid'|'max',number];
const marks: Point[] = [
  ['side','muzzle','x','min',47], ['side','barrel','y','mid',151],
  ['side','stepped-hull','x','min',88], ['side','stepped-hull','x','max',1117],
  ['side','stepped-hull','y','min',227], ['side','stepped-hull','y','max',427],
  ['side','right-front-guard','x','min',93], ['side','right-rear-guard','x','max',1117],
  ['side','right-fender','y','min',278], ['side','right-stowage-0-lid','y','min',238],
  ['side','right-idler','x','mid',141], ['side','right-idler','y','mid',364],
  ['side','right-sprocket-rim','x','mid',1055], ['side','right-sprocket-rim','y','mid',380],
  ['side','welded-turret','x','min',380], ['side','welded-turret','x','max',777],
  ['side','roof-plate','y','min',104], ['side','rear-tube','x','max',827],
  ['side','right-port','x','mid',528], ['side','right-port','y','mid',176],
  ['top','hatch-lid','x','mid',629], ['top','vent-base','x','mid',465],
  ['top','deck-hatch','x','mid',313], ['top','deck-hatch','y','mid',926],
  ['top','right-service-hatch','x','mid',976], ['top','right-service-hatch','y','mid',918],
  ['top','right-stowage-0-lid','x','mid',739], ['top','right-stowage-1-lid','x','mid',938],
  ['top','welded-turret','y','min',699], ['top','welded-turret','y','max',993],
  ['front','left-track-shoes','x','min',36], ['front','right-track-shoes','x','max',551],
  ['front','roof-plate','y','min',1261], ['front','bow-ball','x','mid',367],
  ['front','lamp-glass','x','mid',215], ['front','lamp-glass','y','mid',1426],
  ['rear','rear-outlet','y','mid',1468], ['rear','rear-ball','y','mid',1302],
  ['rear','left-fender','x','max',1143], ['rear','right-fender','x','min',640],
];
[238,385,529,671,806,925].forEach((x,i)=>{
  const id='right-road-wheel-'+i+'-rim';
  marks.push(['side',id,'x','mid',x],['side',id,'y','min',391],['side',id,'y','max',485]);
});
[338,626,896].forEach((x,i)=>{
  const id='right-roller-'+i;
  marks.push(['side',id,'x','mid',x],['side',id,'y','mid',343]);
});

function measure(label:string) {
  const {bounds} = read(label+'-bounds.json');
  // Compare repeated parts in physical front-to-back order. The old model
  // numbered the return rollers and the two boxes in the opposite direction.
  for (const ids of [['right-roller-0','right-roller-1','right-roller-2'],
                     ['right-stowage-0-lid','right-stowage-1-lid']]) {
    const ordered=ids.map(id=>bounds[id]).sort((a,b)=>b.max[2]-a.max[2]);
    ids.forEach((id,i)=>{ bounds[id]=ordered[i]; });
  }
  const errors = marks.map(([view,id,axis,edge,target])=>{
    const v=VIEWS.find(p=>p.name===view)!;
    const a=axis==='x'?0:1, dim=axes[view][a], idx=Math.abs(dim)-1;
    const b=bounds[id];
    assert.ok(b,id);
    const values=[b.min[idx],b.max[idx]].map(c=>(a?v.top:v.left)+v.origin[a]+Math.sign(dim)*c*v.ppm);
    const p=edge==='mid'?(values[0]+values[1])/2:edge==='min'?Math.min(...values):Math.max(...values);
    return Math.abs(p-target);
  });
  const mean = errors.reduce((a,b)=>a+b)/errors.length;
  console.log(label,marks.length,'landmarks, mean',mean.toFixed(2),'px, max',Math.max(...errors).toFixed(2),'px');
  return errors;
}
const before=measure('before'), after=measure('after');
marks.forEach((p,i)=>console.log(p.join(' '),before[i].toFixed(1),'->',after[i].toFixed(1)));
assert.ok(Math.max(...after)<=12);
const {bounds}=read('after-bounds.json');
const {turretOffset,gunPivotOffset,muzzleDistance}=spec.mounts;
assert.ok(Math.abs(bounds.muzzle.max[2]-turretOffset[2]-gunPivotOffset[2]-muzzleDistance)<.001);
