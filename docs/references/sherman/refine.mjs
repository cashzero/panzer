// Rebuild from the calibrated small-hatch M4, never from a previous pass.
// node refine.mjs <output-model.json> [pass] [baseline-model.json]
import {execFileSync} from 'node:child_process';
import {readFileSync, writeFileSync} from 'node:fs';

const [output, pass = '3', baseline] = process.argv.slice(2);
if (!output || !['1', '2', '3'].includes(pass)) throw Error('Expected output path and pass 1, 2 or 3');
const model = JSON.parse(baseline ? readFileSync(baseline, 'utf8') :
  execFileSync('git', ['show', '1c6a6b4:src/tanks/sherman/model.json'], {encoding:'utf8'}));
const {hull, turret} = model.slots;
const get = (nodes, id) => nodes.find(n => n.id === id);
const axisX = [0, Math.PI / 2, 0];
const axle = [0, 0, Math.PI / 2];
const tau = 2 * Math.PI;
const circle = (radius, segments = 24) => Array.from({length: segments}, (_, i) =>
  [radius * Math.cos(i * tau / segments), radius * Math.sin(i * tau / segments)]);
const box = (id, size, position, shade = 1, rotation) =>
  ({id, type:'box', size, position, materialRole:'hullPrimary', shade, rotation});
const cylinder = (id, r, height, position, shade = 1, rotation, materialRole = 'hullPrimary') =>
  ({id, type:'cylinder', radiusTop:r, radiusBottom:r, height, radialSegments:20, position, materialRole, shade, rotation});
const profile = (id, outline, depth, position, rotation, shade = 1, holes) =>
  ({id, type:'extrude', shape:{outline, holes}, depth, position, rotation, materialRole:'hullPrimary', shade});

// Side projection, +Z forward. The common outer tangents between the four
// extreme wheels define both the belt and a constant-pitch path for the pads.
const bogies = [1.705, .205, -1.295];
const halfPair = .445;
const wheelY = .352;
const drive = [2.64, .779, .300];
const idler = [-2.465, .752, .303];
const beltThickness = .079;
function belt(offset) {
  const corners = [[bogies[2]-halfPair, wheelY, .254], [bogies[0]+halfPair, wheelY, .254], drive, idler];
  const normals = corners.map(([z,y,r], i) => {
    const [z1,y1,r1] = corners[(i+1)%4];
    return Math.atan2(y1-y,z1-z) - Math.acos((r-r1)/Math.hypot(z1-z,y1-y));
  });
  return corners.flatMap(([z,y,r], i) => {
    const a = normals[(i+3)%4], sweep = (normals[i]-a+tau)%tau;
    const count = Math.ceil(sweep / (tau/48));
    return Array.from({length:count+1}, (_, k) => {
      const theta = a + sweep*k/count;
      return [z + (r+offset)*Math.cos(theta), y + (r+offset)*Math.sin(theta)];
    });
  });
}
const inner = belt(0), outer = belt(beltThickness);
const toProfile = points => points.map(([z,y])=>[-z,y]);
const topStart = inner.findIndex(([z],i)=>z-inner[(i+1)%inner.length][0]>4);
function topAt(z) {
  const [a,b] = inner.slice(topStart,topStart+2);
  return a[1]+(b[1]-a[1])*(z-a[0])/(b[0]-a[0]);
}

function shoes(side, sign) {
  const pads = {id:side+'-batched-track-shoes', type:'polyhedron', materialRole:'track', vertices:[], faces:[]};
  const links = {id:side+'-guide-links', type:'polyhedron', materialRole:'steel', vertices:[], faces:[]};
  const lengths = outer.map(([z,y],i) => {
    const next = outer[(i+1)%outer.length];
    return Math.hypot(next[0]-z,next[1]-y);
  });
  const length = lengths.reduce((sum,v)=>sum+v,0);
  const count = Math.round(length/.152), pitch = length/count;
  const sample = distance => {
    let k = 0;
    while (distance > lengths[k]) distance -= lengths[k++];
    const [z,y] = outer[k], [z1,y1] = outer[(k+1)%outer.length];
    return [z+(z1-z)*distance/lengths[k], y+(y1-y)*distance/lengths[k]];
  };
  for (let i=0; i<count; i++) {
    const [z,y] = sample((i+.5)*pitch);
    const a = sample(i*pitch), b = sample((i+1)%count*pitch);
    const theta = Math.atan2(b[1]-a[1], b[0]-a[0]);
    const c = Math.cos(theta), s = Math.sin(theta);
    // Sweep a trapezoidal cross section along X. Positive depth points in.
    function block(mesh, x, width, lo, hi, bottom, top) {
      const base = mesh.vertices.length;
      for (const dx of [-width/2,width/2]) {
        for (const [u,v] of [[-lo,bottom],[lo,bottom],[hi,top],[-hi,top]]) {
          // Flatten the contact patch of pads straddling a tangent point.
          mesh.vertices.push([x+dx, Math.max(0,y+s*u+c*v), z+c*u-s*v]);
        }
      }
      for (const f of [[0,1,2],[0,2,3],[4,6,5],[4,7,6],[0,4,5],[0,5,1],
        [1,5,6],[1,6,2],[2,6,7],[2,7,3],[3,7,4],[3,4,0]]) mesh.faces.push(f.map(j=>base+j));
    }
    block(pads,sign*1.1,.416,pitch*.395,pitch*.39,-.019,.024);
    block(links,sign*1.291,.038,.045,.017,.012,.157);
  }
  return [pads,links];
}

// Leave a solid hub and rim around each perforated wheel web.
function apertures(count, r0, r1, arc) {
  return Array.from({length:count}, (_, i) => {
    const a = tau*i/count;
    return [[r0,-.6],[r1-.018,-1],[r1,0],[r1-.018,1],[r0,.6]].map(([r,t]) =>
      [r*Math.cos(a+t*arc),r*Math.sin(a+t*arc)]);
  });
}

function runningGear(side, sign) {
  const prefix = side+'-', x = sign*1.1;
  const nodes = [get(model.slots[sign<0 ? 'tracksLeft' : 'tracksRight'],prefix+'continuous-track')];
  nodes[0].shape = {outline:toProfile(outer), holes:[toProfile(inner)]};
  bogies.forEach((bz,i) => {
    const id = prefix+'bogie-'+i+'-';
    const children = [];
    for (const end of [-1,1]) {
      const dz = end*halfPair;
      const center = [0,wheelY,dz];
      const tire = cylinder(id+'tire-'+end,.254,.297,center,1,axle,'trackRubber');
      tire.radialSegments = 32;
      children.push(tire,
        profile(id+'wheel-disc-'+end,circle(.212),.028,[sign*.156-.014,wheelY,dz],axisX,1.46,apertures(5,.087,.184,.41)),
        cylinder(id+'wheel-hub-'+end,.077,.34,center,.78,axle),
        cylinder(id+'axle-cap-'+end,.051,.034,[sign*.202,wheelY,dz],1.46,axle),
        box(id+'rocker-'+end,[.047,.093,.476],[sign*.169,.405,dz/2],1.31,[end*.235,0,0]));
    }
    const rollerZ = -.45, rollerY = topAt(bz+rollerZ)-.094;
    children.push(
      box(id+'hull-bracket',[.24,.3,.35],[-sign*.17,.736,0],.7),
      profile(id+'cast-housing',[[-.22,.913],[.22,.913],[.21,.72],[.135,.493],[-.135,.493],[-.21,.72]],
        .329,[-.1645,0,0],axisX,1.15),
      box(id+'spring-seat',[.36,.058,.53],[0,.923,0],1.39),
      box(id+'crosshead',[.36,.076,.304],[0,.482,0],.94),
      box(id+'skid-support',[.25,.094,.19],[0,.992,0],.9),
      box(id+'skid',[.26,.032,.47],[0,1.047,0],1.37),
      box(id+'return-arm',[.163,.071,.404],[0,rollerY-.091,-.282],1.1,[.495,0,0]),
      cylinder(id+'return-roller',.094,.28,[0,rollerY,rollerZ],1,axle,'trackRubber'),
      cylinder(id+'roller-hub',.056,.306,[0,rollerY,rollerZ],1.4,axle));
    for (const j of [-1,0,1]) children.push(box(id+'rib-'+j,[.035,.36,.035],[sign*.17,.711,j*.112],1.48,[-j*.12,0,0]));
    nodes.push({id:prefix+'vvss-bogie-'+i,type:'group',position:[x,0,bz],children});
  });
  for (const [name, [z,y,r]] of [['drive-sprocket',drive],['rear-idler',idler]]) {
    const id = prefix+name+'-', front = name==='drive-sprocket';
    const rim = front ? Array.from({length:52}, (_, k) => {
      const a = tau*k/52, radius = k%4<2 ? r+.01 : r-.032;
      return [radius*Math.cos(a),radius*Math.sin(a)];
    }) : circle(r,40);
    nodes.push(profile(id+'rim',rim,.315,[x-.1575,y,z],axisX,1.36,
      front ? apertures(8,.156,.244,.237) : apertures(8,.105,.257,.321)),
      cylinder(id+'hub',front ? .143 : .098,.358,[x,y,z],.78,axle),
      cylinder(id+'cap',.079,.04,[x+sign*.182,y,z],1.47,axle),
      cylinder(id+'mount',.117,.17,[sign*.89,y,z],.85,axle));
  }
  return [...nodes,...shoes(side,sign)];
}
model.slots.tracksLeft = runningGear('left',-1);
model.slots.tracksRight = runningGear('right',1);

// The top view shows the circular cheeks blending into a flat rear wall
// below the roof. The rear shoulder drops to a ledge under the aerial.
function casting() {
  const shell = get(turret,'d50878-low-bustle-casting');
  const half = [[0,.99],[.23,.98],[.43,.93],[.58,.859],[.68,.783],
    [.799,.66],[.9,.515],[.978,.355],[1.025,.18],[1.04,0],[1.025,-.18],
    [.978,-.36],[.905,-.535],[.793,-.701],[.724,-.772],[.655,-.867],
    [.606,-1.024],[.583,-1.074],[.53,-1.1],[.31,-1.1],[0,-1.1]];
  const plan = [...half.map(([x,z])=>[-x,z]),...half.slice(1,-1).reverse()];
  const N = plan.length;
  shell.vertices = []; shell.faces = [];
  const row = (height,width,front,rear,drop=0,lift=0) => {
    for (const [x,z] of plan) {
      const tail = Math.max(0,Math.min(1,(-z-.72)/.18));
      shell.vertices.push([width*x,height-drop*tail+lift*Math.max(0,-z),z*(z>0?front:rear)]);
    }
  };
  row(.04,.945,.98,.954,0,.028);
  row(.049,.986,1,.986,0,.036);
  row(.089,1,1,1,0,.035);
  row(.167,.997,.972,1,0);
  row(.54,.971,.836,.983,0);
  row(.658,.946,.736,.977,.018);
  row(.71,.911,.68,.955,.055);
  row(.742,.864,.619,.816,.008);
  row(.75,.82,.583,.786,0);
  const top = shell.vertices.length-N;
  for(let a=0;a<top;a++) {
    const b = (a+1)%N===0 ? a+1-N : a+1;
    shell.faces.push([a,a+N,b],[b,a+N,b+N]);
  }
  // Triangulate from the centre so the cap normals stay symmetric.
  const base = shell.vertices.push([0,.04,0],[0,.75,0])-2;
  for(let i=0;i<N;i++) {
    const j=(i+1)%N;
    shell.faces.push([base,i,j],[base+1,top+j,top+i]);
  }
  const part = id => get(turret,id);
  Object.assign(part('commander-split-hatch-ring'),{radiusTop:.432,radiusBottom:.444,height:.087,position:[-.44,.778,-.33],shade:.78});
  Object.assign(part('commander-hatch-lid'),{radiusTop:.388,radiusBottom:.404,height:.036,position:[-.44,.835,-.33],shade:1.16});
  part('commander-hatch-split').size=[.76,.009,.015];
  part('commander-hatch-split').position[1]=.854;
  for (const [name,dir] of [['left',1],['right',-1]]) {
    Object.assign(part('commander-hatch-hinge-'+name),{position:[-.44,.83,-.33+dir*.403],size:[.138,.061,.065],shade:.72});
  }
  part('commander-hatch-handle').position=[-.42,.868,-.455];
  part('commander-periscope').position=[-.669,.891,-.33];
  part('gunner-periscope').position=[-.54,.799,.367];
  part('turret-roof-ventilator').position=[0,.777,.239];
  part('turret-roof-ventilator').shade=.52;
  turret.push(
    {...cylinder('ventilator-cover',.17,.049,[0,.808,.239],1.18),radiusTop:.139},
    cylinder('loader-periscope-base',.153,.038,[.60,.757,.143],.65),
    box('loader-periscope',[.18,.066,.098],[.60,.8,.143],1.12),
    cylinder('commander-scope-base',.128,.026,[-.669,.861,-.33],.68));
  for(const [name,x,y,z] of [['commander',-.669,.896,-.249],['gunner',-.54,.808,.457],['loader',.60,.809,.192]]) {
    turret.push({...box(name+'-optic',[.09,.029,.009],[x,y,z]),materialRole:'grille'});
  }
  Object.assign(part('antenna-base'),{position:[.374,.697,-.963],height:.121,radiusBottom:.094,shade:.77});
  Object.assign(part('antenna-whip'),{position:[.374,1.175,-.963],height:.864});
  turret.push(cylinder('antenna-socket',.123,.047,[.374,.648,-.963],1.15));
  for (const side of [-1,1]) {
    const eye = part('turret-lift-eye-'+side);
    eye.position=[side*.527-.02,.702,.672];
    eye.rotation=axisX;
    eye.materialRole='hullPrimary';
    eye.shade=.78;
    turret.push(box('lifting-pad-'+side,[.084,.104,.136],[side*.527,.619,.635],.91));
  }
  // A recessed surround and hinge follow the local tangent of the casting.
  const port = part('left-pistol-port');
  turret[turret.indexOf(port)] = {id:port.id,type:'group',position:[.919,.311,-.414],rotation:[0,.428,0],children:[
    box('port-frame',[.082,.34,.324],[0,0,0],.74),
    box('port-lid',[.045,.267,.249],[.051,0,0],1.12),
    cylinder('port-hinge',.027,.228,[.071,.142,0],.93,[Math.PI/2,0,0]),
    box('port-latch',[.029,.039,.104],[.079,-.103,0],.61)
  ]};
}
if (+pass>=2) casting();

// The two driver hoods project from the sloped nose, with a short flat
// crown. Each tier uses the same plan so the cheeks blend into the roof.
function hood(id,x) {
  const vertices=[], faces=[];
  const footprint = [[.304,0],[.3,.208],[.277,.312],[.217,.372],[.145,.39],
    [-.145,.39],[-.217,.372],[-.277,.312],[-.3,.208],[-.304,0],[-.27,-.23],[.27,-.23]];
  const N=footprint.length;
  for(const [y,k] of [[1.565,1.03],[1.845,1],[1.927,.96],[1.963,.894],[1.981,.81]]) {
    for(const [u,v] of footprint) vertices.push([u*k,y,v*k]);
  }
  for(let i=0;i<4*N;i++) {
    const j=(i+1)%N===0 ? i+1-N : i+1;
    faces.push([i,i+N,j],[j,i+N,j+N]);
  }
  for(let i=1;i<N-1;i++) faces.push([0,i,i+1],[4*N,4*N+i+1,4*N+i]);
  return {id,type:'polyhedron',materialRole:'hullPrimary',smoothShading:true,position:[x,0,1.49],vertices,faces,shade:1.08};
}

function fittings() {
  const part = id => get(hull,id);
  part('lower-hull-tub').shade=.59;
  part('rounded-differential-housing').shade=.91;
  part('rounded-differential-housing').shape.outline=[
    [-2.44,.45],[-2.61,.477],[-2.752,.553],[-2.846,.664],[-2.906,.814],[-2.943,.971],
    [-2.95,1.081],[-2.929,1.144],[-2.89,1.191],[-2.82,1.229],[-2.698,1.26],[-2.38,1.28]];
  part('transmission-bolted-top-flange').shade=.76;
  const frontZ = y => 2.4-(y-1.28)*.96/.7;
  for(const [side,s] of [['left',-1],['right',1]]) {
    const id=side+'-', x=s*.531;
    const old=part(id+'cast-driver-hood');
    hull[hull.indexOf(old)]=hood(old.id,x);
    Object.assign(part(id+'hood-front'),{position:[x,1.742,1.871],size:[.348,.238,.057],rotation:[-.142,0,0],shade:.79});
    Object.assign(part(id+'small-crew-hatch'),{position:[x,1.991,1.51],radiusTop:.215,radiusBottom:.225,shade:1.15});
    Object.assign(part(id+'hatch-hinge'),{position:[x+s*.226,2.005,1.483],size:[.062,.045,.225]});
    part(id+'hatch-periscope').position=[x,2.033,1.512];
    part(id+'periscope-glass').position=[x,2.05,1.566];
    hull.push(cylinder(id+'hatch-gasket',.24,.021,[x,1.982,1.51],.54),
      box(id+'hood-lip',[.23,.027,.075],[x,1.936,1.835],1.16),
      cylinder(id+'front-vent-flange',.199,.043,[s*1.073,1.98,1.09],.66),
      {...cylinder(id+'front-vent-cap',.162,.065,[s*1.073,2.022,1.09],1.18),radiusTop:.136});

    // Form an open arch around the lamp instead of a solid top and slabs.
    const lx=s*.95;
    part(id+'headlamp-housing').position=[lx,1.505,2.221];
    part(id+'headlamp-lens').position=[lx,1.505,2.297];
    part(id+'headlamp-housing').shade=.69;
    const guard = part(id+'headlight-guard-top');
    const arch = r => Array.from({length:13},(_,i)=>[r*Math.cos(i*Math.PI/12),r*Math.sin(i*Math.PI/12)]);
    hull[hull.indexOf(guard)]=profile(guard.id,[...arch(.143),...arch(.122).reverse()],.046,[lx,1.526,2.201],undefined,.71);
    for (const [suffix,sign] of [['a',-1],['b',1]]) {
      Object.assign(part(id+'headlight-guard-'+suffix),{size:[.021,.187,.052],position:[lx+sign*.132,1.437,2.224],materialRole:'hullPrimary',shade:.71});
    }
    hull.push(box(id+'lamp-foot',[.089,.121,.107],[lx,1.38,2.22],.86));
    const eye=part(id+'front-lifting-eye');
    eye.position=[s*1.138-.02,1.553,frontZ(1.553)+.04];
    eye.rotation=axisX;
    eye.materialRole='hullPrimary';
    const tow=part(id+'front-tow-lug');
    tow.position=[s*.411,.576,2.758];
    tow.size=[.098,.126,.135];
    tow.materialRole='hullPrimary';
    hull.push(profile(id+'shackle',circle(.079,16),.06,[s*.411,.594,2.804],undefined,.73,[circle(.045,16)]));
    Object.assign(part(id+'front-fender'),{size:[.472,.027,.605],position:[s*1.095,1.245,2.553],rotation:[.20,0,0],shade:.89});
    Object.assign(part(id+'fender-edge'),{size:[.052,.04,5.155],position:[s*1.33,1.273,-.205],shade:.73});
    Object.assign(part(id+'rear-mudflap'),{size:[.49,.027,.329],position:[s*1.094,1.217,-2.908],rotation:[-.333,0,0],shade:1.14});
    hull.push(box(id+'fender-brace',[.034,.045,.579],[s*1.101,1.255,2.602],.79,[.20,-s*.796,0]),
      box(id+'sponson-rail',[.028,.032,1.052],[s*.819,1.645,1.916],.84,[.63,0,0]));
  }
}
if (+pass>=3) fittings();

// Roof fittings share the rear deck's pitch, including their fasteners.
function deck() {
  const angle = -Math.atan(.14);
  const at = (x,z,height=0) => [x,1.952+.14*z+height,z];
  const panel = (id,size,x,z,height,shade=1) => box(id,size,at(x,z,height),shade,[angle,0,0]);
  const part = id => get(hull,id);
  Object.assign(part('radial-engine-rear-deck'),panel('radial-engine-rear-deck',[1.625,.039,.697],0,-2.123,.02,1.12));
  const inlet=part('rear-deck-inlet');
  Object.assign(inlet,{size:[1.135,.04,.447],position:at(0,-1.321,.032),rotation:[angle,0,0]});
  Object.assign(part('inlet-grille-bars'),{count:14,position:at(-.52,-1.321,.057),step:[.08,0,0],
    child:box('inlet-grille-bar',[.034,.037,.46],[0,0,0],.92,[angle,0,0])});
  hull.push(panel('rear-access-seal',[1.668,.015,.741],0,-2.123,.005,.46),
    panel('screen-frame',[1.204,.028,.523],0,-1.321,.015,.66),
    panel('screen-spine',[1.154,.04,.041],0,-1.321,.071,1.15),
    panel('rear-deck-crossbar',[1.646,.039,.074],0,-1.749,.022,.9),
    panel('rear-deck-lip',[2.605,.049,.067],0,-2.757,.024,.76));
  for (const [side,s] of [['left',-1],['right',1]]) {
    const id = side+'-';
    Object.assign(part(id+'deck-access-hinge'),panel(id+'deck-access-hinge',[.146,.042,.053],s*.671,-1.77,.054,.66));
    Object.assign(part(id+'fuel-filler'),{position:at(s*.934,-1.19,.042),rotation:[angle,0,0],radiusTop:.117,radiusBottom:.132,height:.057,shade:1.22});
    hull.push(cylinder(id+'filler-ring',.175,.029,at(s*.934,-1.19,.013),.55,[angle,0,0]),
      panel(id+'filler-latch',[.05,.031,.187],s*.934,-1.19,.082,.81),
      panel(id+'engine-frame',[.043,.036,.65],s*.778,-1.385,.019,.84),
      panel(id+'deck-latch',[.11,.043,.055],s*.615,-2.451,.044,.71),
      panel(id+'tail-light-seat',[.231,.043,.277],s*1.072,-2.543,.024,.72),
      panel(id+'tail-light-cover',[.166,.072,.206],s*1.072,-2.551,.074,1.12));
    const rearEye=structuredClone(part(id+'front-lifting-eye'));
    rearEye.id=id+'deck-lift-eye';
    rearEye.position=at(s*1.152-.02,-2.334,.047);
    rearEye.scale=[1.29,1.29,1];
    hull.push(rearEye);
    part(id+'rear-light').position=[s*1.076,1.504,-2.842];
    Object.assign(part('radial-engine-access-door-'+side),{position:[s*.303,.846,-2.85],size:[.565,.715,.063],rotation:[-.113,0,0],shade:1.18});
    const eye = part(id+'rear-tow-eye');
    hull[hull.indexOf(eye)] = profile(eye.id,circle(.074,16),.064,[s*.504,.537,-2.945],undefined,.78,[circle(.041,16)]);
    // The air cleaners fill the gap between the door hinges and the tracks, so
    // the exhausts sit further in, under the deflector. Shared with the M4A1.
    Object.assign(part(id+'rear-air-cleaner'),{position:[s*.738,1.07,-2.95],radiusTop:.1,radiusBottom:.1,height:.32});
    Object.assign(part(id+'air-cleaner-bracket'),{position:[s*.738,.885,-2.92],size:[.2,.05,.2]});
    hull.push(cylinder(id+'air-cleaner-cap',.108,.03,[s*.738,1.225,-2.95],.8));
    Object.assign(part(id+'underside-exhaust'),{position:[s*.33,1.16,-2.94],radiusTop:.06,radiusBottom:.06,height:.2});
    hull.push(box(id+'rear-tow-lug',[.108,.088,.166],[s*.504,.596,-2.842],.85),
      box(id+'rear-door-hinge',[.098,.387,.09],[s*.578,.843,-2.871],.77,[-.113,0,0]),
      box(id+'door-latch',[.237,.06,.058],[s*.172,.897,-2.917],.71),
      box(id+'rear-light-guard',[.171,.029,.118],[s*1.076,1.575,-2.835],.82));
  }
  Object.assign(part('engine-door-center-seam'),{position:[0,.846,-2.864],size:[.052,.696,.048],rotation:[-.113,0,0]});
  Object.assign(part('rear-tow-hitch'),{position:[0,.48,-2.85],size:[.154,.133,.188],materialRole:'hullPrimary',shade:.76});
  Object.assign(part('rear-exhaust-deflector'),{position:[0,1.235,-2.887],size:[1.53,.045,.208],rotation:[-.31,0,0]});
  // Tools tied down on the right sponson, seen along the top of the plan.
  hull.push({...panel('axe-haft',[.042,.043,1.179],-1.207,-.985,.04),materialRole:'accessory'},
    {...panel('axe-head',[.182,.061,.159],-1.18,-1.521,.055),materialRole:'steel'},
    {...panel('pry-bar',[.041,.043,1.215],-.91,-1.944,.039),materialRole:'steel'},
    panel('tool-strap-forward',[.102,.082,.046],-1.205,-.611,.038,.78),
    panel('tool-strap-aft',[.102,.082,.046],-1.205,-1.319,.038,.78),
    panel('pry-bar-clip',[.073,.084,.038],-.91,-2.215,.038,.83));
}
if (+pass>=3) deck();

// Keep the existing one-line-per-node JSON convention.
const round = (key,v) => {
  if (typeof v !== 'number') return v;
  if (!Number.isFinite(v)) throw Error('Invalid geometry at '+key);
  return Math.round(v*1e6)/1e6;
};
const slots = Object.entries(model.slots).map(([name,nodes]) =>
  '    "'+name+'": [\n'+nodes.map(n=>'      '+JSON.stringify(n,round)).join(',\n')+'\n    ]');
writeFileSync(output,'{\n  "schemaVersion": 1,\n  "slots": {\n'+slots.join(',\n')+'\n  }\n}\n');
