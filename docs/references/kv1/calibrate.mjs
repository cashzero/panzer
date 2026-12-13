// Run from the repo root. The baseline is immutable so reruns never rescale a previous pass.
import {execFileSync} from 'node:child_process';
import {writeFileSync} from 'node:fs';
import {Vector2, Vector3, Euler, Matrix4} from 'three';
import {trackPath} from '../../../src/tanks/core/runningGear.ts';

const base = JSON.parse(execFileSync('git', ['show', 'cd38ed4:src/tanks/kv1/tank.json'], {encoding:'utf8'}));
const tank = structuredClone(base);
const hull = [], turret = [], gun = [], plates = [];
const pi = Math.PI, X = [0,0,pi/2], Z = [pi/2,0,0], E = [0,pi/2,0], O = [0,0,0];
const P = 'hullPrimary', S = 'steel', D = 'darkMetal', B = 'grille', T = 'track', A = 'accessory';
const sides = [[-1,'left'],[1,'right']];
const list = (n,f) => Array.from({length:n}, (_,i) => f(i));
const box = (id,position,size,materialRole=P,rotation,shade) => ({id,type:'box',position,size,materialRole,rotation,shade});
const cyl = (id,position,radiusTop,height,materialRole=P,rotation,radiusBottom=radiusTop,shade,radialSegments=24) =>
  ({id,type:'cylinder',position,radiusTop,radiusBottom,height,radialSegments,materialRole,rotation,shade});
const dome = (id,position,radius,scale,materialRole=P) => ({id,type:'sphere',position,radius,scale,materialRole,widthSegments:24,heightSegments:12});
const group = (id,position,children,rotation) => ({id,type:'group',position,children,rotation});
const repeat = (id,position,count,step,child) => ({id,type:'repeat',position,count,step,child});
const profile = (id,x,depth,outline,materialRole=P,holes) => ({
  id,type:'extrude',position:[x-depth/2,0,0],rotation:E,materialRole,depth,shape:{outline:outline.map(([z,y])=>[-z,y]),holes}
});
const poly = (id,materialRole=P) => ({id,type:'polyhedron',vertices:[],faces:[],materialRole});
function prism(mesh,lower,upper) {
  const n = lower.length, k = mesh.vertices.length;
  mesh.vertices.push(...lower,...upper);
  for (let i=1; i<n-1; i++) mesh.faces.push([k,k+i,k+i+1],[k+n,k+n+i+1,k+n+i]);
  for (let i=0; i<n; i++) {
    const j=(i+1)%n;
    mesh.faces.push([k+i,k+n+i,k+n+j],[k+i,k+n+j,k+j]);
  }
}
function rod(id,from,to,radius,role=S) {
  const a=new Vector3(...from), b=new Vector3(...to), d=b.clone().sub(a);
  const rotation=new Euler().setFromRotationMatrix(new Matrix4().lookAt(b,a,new Vector3(0,1,0)));
  const node=cyl(id,O,radius,d.length(),role,Z,radius,undefined,16);
  return group(id+'-line',a.lerp(b,.5).toArray(),[node],rotation.toArray().slice(0,3));
}
function plate(id,position,halfExtents,rotation=O,source=id) {
  const original=base.armorModel.plates.find(p=>p.id===source);
  if (!original) throw Error(source);
  const name=id.split('-').map(s=>s[0].toUpperCase()+s.slice(1)).join(' ');
  plates.push({...original,id,name,position,halfExtents,rotation});
}
// Local X is the narrow axis. Overlap adjacent faces slightly at seams.
function section(id,[z,y],[z2,y2],width,t=.027,source=id,x=0) {
  const a=Math.atan2(z2-z,y2-y);
  plate(id,[x,(y+y2)/2+t*Math.sin(a),(z+z2)/2-t*Math.cos(a)],
    [t,Math.hypot(z2-z,y2-y)/2+.016,width/2],[a,-pi/2,0],source);
}

// Side profile and deck. The back of the hull rolls into the underside.
const side = [[2.99,.45],[3.278,.857],[3.278,1.038],[2.392,1.351],[2.155,1.706],
  [-.54,1.706],[-.54,1.642],[-2.87,1.642],[-3.313,1.278],[-3.313,1.137],
  [-3.28,.902],[-3.178,.683],[-3.01,.521],[-2.79,.45]];
hull.push(profile('stepped-hull',0,1.866,side));
const edges=['lower-bow','nose','glacis','hull-front','hull-roof','deck-step','engine-deck','engine-rear','rear-lip','lower-rear','rear-curve-1','rear-curve-2','rear-curve-3'];
edges.forEach((id,i)=>section(id,side[i],side[i+1],1.866,i>=4 && i<=6 ? .014 : .027,i>9?'lower-rear':i===5||i===6?'hull-roof':id));
plate('belly',[0,.465,.1],[.933,.015,2.905]);
hull.push(
  box('nose-strip',[0,.86,3.276],[1.88,.039,.038],P,undefined,.74),
  repeat('nose-studs',[-.825,.858,3.3],16,[.11,0,0],cyl('nose-stud',O,.013,.017,S,Z)),
  group('front-fittings',[0,1.52,2.279],[
    box('driver-frame',[0,-.032,.021],[.373,.225,.059],P,undefined,.74),
    box('driver-visor',[0,-.032,.057],[.304,.17,.053]),
    box('vision-slit',[0,-.043,.086],[.194,.019,.012],B),
    box('visor-brow',[0,-.006,.093],[.246,.024,.045]),
    cyl('visor-hinge',[0,.062,.061],.022,.284,S,X),
    cyl('bow-surround',[.465,-.011,.038],.171,.087,P,Z,.189,.78),
    dome('bow-ball',[.465,-.011,.09],.128,[1,1,.82],A),
    cyl('bow-tube',[.465,-.151,.277],.016,.305,D,[2.157,0,0]),
    box('light-bracket',[-.493,-.081,.085],[.057,.205,.15]),
    cyl('headlight',[-.493,-.122,.174],.112,.169,P,[2.157,0,0],.075),
    cyl('light-bezel',[-.493,-.171,.249],.113,.026,S,[2.157,0,0]),
    cyl('lamp-glass',[-.493,-.183,.267],.094,.016,'lamp',[2.157,0,0]),
    cyl('horn',[-.71,.013,.073],.071,.115,P,[2.157,0,0],.049),
    cyl('horn-mouth',[-.71,-.021,.123],.054,.01,B,[2.157,0,0])
  ],[-.588,0,0]),
  cyl('aerial-base',[.792,1.367,2.558],.061,.136,P,undefined,.084),
  cyl('aerial-spring',[.792,1.466,2.558],.024,.12,D),
  cyl('aerial',[.792,2.187,2.558],.005,1.344,S,undefined,.009),
  cyl('deck-hatch',[.512,1.722,1.835],.232,.04,P,undefined,.249,.87),
  cyl('deck-lid',[.512,1.746,1.835],.205,.021),
  box('deck-hinge',[.309,1.755,1.835],[.056,.035,.137],S),
  box('engine-cover',[0,1.663,-1.081],[1.026,.046,1.144],P,undefined,.92),
  cyl('engine-lid',[0,1.693,-1.101],.342,.041,P,undefined,.379,.81),
  dome('engine-dome',[0,1.702,-1.101],.332,[1,.166,1]),
  box('rear-deck',[0,1.657,-2.425],[1.724,.034,.921]),
  box('rear-outlet',[0,1.207,-3.322],[1.74,.139,.034],B),
  box('outlet-cover',[0,1.293,-3.32],[1.815,.033,.087],P,undefined,.85),
  repeat('outlet-slats',[-.83,1.207,-3.342],21,[.083,0,0],box('outlet-slat',O,[.015,.121,.017],A))
);
for (const [s,l] of sides) {
  const x=s*1.259;
  plate(l+'-side',[.905*s,1.048,-.34],[.028,.611,2.556]);
  plate(l+'-bow-side',[.905*s,.891,2.531],[.028,.455,.333]);
  plate(l+'-nose-side',[.905*s,.886,3.062],[.028,.273,.219]);
  plate(l+'-rear-side',[.905*s,1.022,-3.09],[.028,.424,.226]);
  const k=n=>l+'-'+n;
  hull.push(group(k('fittings'),O,[
    box(k('fender'),[s*1.255,1.366,-.046],[.69,.036,5.887]),
    box(k('lip'),[s*1.591,1.308,-.046],[.024,.11,5.888],P,undefined,.8),
    profile(k('front-guard'),x,.681,[[2.875,1.385],[3.025,1.372],[3.137,1.342],[3.253,1.29],[3.202,1.19],[3.129,1.222],[3.013,1.251],[2.875,1.255]]),
    profile(k('rear-guard'),x,.681,[[-2.98,1.384],[-3.104,1.367],[-3.218,1.325],[-3.309,1.254],[-3.274,1.159],[-3.173,1.209],[-3.081,1.242],[-2.98,1.254]]),
    box(k('inner-rail'),[s*.942,1.398,-.318],[.046,.061,5.116],P,undefined,.8),
    ...[2.132,.903,-.251,-1.533,-2.784].flatMap((z,i)=>[
      box(k('seam-'+i),[x,1.391,z],[.648,.019,.029]),
      box(k('brace-'+i),[x,1.479,z],[.666,.033,.034],P,[0,0,-s*.276]),
      box(k('brace-foot-'+i),[s*.955,1.474,z],[.055,.196,.066])
    ]),
    repeat(k('panel-fasteners'),[s*.72,1.69,-1.985],6,[0,0,-.158],cyl(k('panel-bolt'),O,.016,.021,S)),
    repeat(k('deck-seam'),[s*.156,1.677,-2.859],7,[s*.095,0,0],cyl(k('seam-bolt'),O,.017,.014,S)),
    box(k('intake'),[s*.69,1.663,-1.03],[.241,.059,1.261],B),
    repeat(k('grilles'),[s*.69,1.694,-1.622],22,[0,0,.056],box(k('grille-bar'),O,[.235,.018,.022],A,[.37,0,0])),
    box(k('intake-rim'),[s*.82,1.69,-1.03],[.025,.041,1.283]),
    cyl(k('service-hatch'),[s*.453,1.684,-2.409],.234,.039,P,undefined,.245,.82),
    cyl(k('service-lid'),[s*.453,1.706,-2.409],.2,.016),
    repeat(k('deck-bolts'),[s*.769,1.683,-2.819],9,[0,0,.098],cyl(k('bolt'),O,.016,.021,S)),
    cyl(k('exhaust-base'),[s*.565,1.68,-1.775],.092,.072,A),
    cyl(k('exhaust'),[s*.623,1.718,-1.793],.077,.237,S,[0,0,-s*1.436],.069),
    cyl(k('exhaust-opening'),[s*.741,1.734,-1.793],.062,.008,B,[0,0,-s*1.436]),
    ...[1,-1].flatMap((d,i)=>[
      box(k('tow-base-'+i),[s*.527,.742,d*(i?3.187:3.194)],[.204,.175,.128],P,[d*.59,0,0],.84),
      cyl(k('tow-pin-'+i),[s*.527,.75,d*3.262],.033,.179,S,X),
      ...list(8,j=>{
        const p=a=>[s*.527+.083*Math.sin(a),.663+.093*Math.cos(a),d*(3.313-.044*Math.cos(a))];
        return rod(k('eye-'+i+'-'+j),p(j*pi/4),p((j+1)*pi/4),.022,S);
      })
    ])
  ]));
  // Paired bins over the back half, with a rounded end shroud.
  for (const [i,z] of [-.884,-2.159].entries()) {
    const id=k('stowage-'+i);
    hull.push(group(id,[x,1.381,z],[
      box(id+'-body',[0,.111,0],[.656,.228,1.182],P,undefined,.91),
      box(id+'-lid',[0,.232,0],[.674,.038,1.203]),
      box(id+'-rail',[-s*.112,.255,0],[.02,.017,1.174],P,undefined,.77),
      box(id+'-clasp',[s*.334,.156,0],[.035,.056,.132],S),
      box(id+'-lock',[s*.351,.154,0],[.012,.027,.071],D),
      ...[-1,1].map((d,j)=>cyl(id+'-hinge-'+j,[-s*.112,.256,d*.408],.019,.163,S,Z))
    ]));
  }
  hull.push(profile(k('tail-shroud'),x,.675,[[-2.793,1.383],[-2.793,1.611],[-2.991,1.602],[-3.097,1.584],[-3.182,1.535],[-3.252,1.474],[-3.298,1.388],[-3.318,1.259],[-3.223,1.322],[-3.103,1.363],[-2.97,1.383]]));
  const path=[[.548,.744,3.271],[.666,.956,3.346],[.76,1.205,3.114],[.953,1.427,2.255],[1.021,1.493,1.404],[1.077,1.506,1.276],[1.03,1.529,1.181],[1.017,1.526,1.318]];
  path.forEach(([a,b,c],i)=>{
    if (!i) return;
    const [u,v,w]=path[i-1];
    hull.push(rod(k('cable-'+i),[s*u,v,w],[s*a,b,c],i===4 ? .032 : .022,A));
  });
  hull.push(rod(k('turnbuckle'),[s*1.024,1.526,1.225],[s*.986,1.523,.501],.019),
    rod(k('coupling'),[s*1.008,1.524,1.02],[s*.999,1.523,.712],.032,P),
    box(k('anchor'),[s*.97,1.52,.457],[.104,.084,.107],P));
}

// Match both the projecting tail in profile and the slight taper in plan.
// The lower band stops short of the tail, following the step in the drawing.
const pivot=.493;
tank.mounts.turretOffset=[0,1.706,pivot];
tank.mounts.gunPivotOffset=[.042,.501,.781];
tank.mounts.muzzleDistance=2.274;
function ring(y,xf,zf,xm,zm,xr,zr) {
  return [[xf,y,zf],[-xf,y,zf],[-xm,y,zm],[-xr,y,zr],[xr,y,zr],[xm,y,zm]];
}
const bottom=ring(.019,.773,.906,.941,-.003,.86,-.988);
const step=ring(.185,.735,.853,.896,-.003,.81442,-.936);
const tail=ring(.185,.735,.853,.896,-.003,.754,-1.627);
const roof=ring(.782,.588,.659,.735,-.003,.607,-1.476);
const wedge=poly('welded-turret'), lip=poly('roof-plate');
prism(wedge,bottom,step);
prism(wedge,tail,roof);
prism(lip,roof,roof.map(([x,,z])=>[x*1.008,.805,z*1.008]));
lip.shade=.89;
turret.push(cyl('turret-ring',[0,.013,0],.88,.037,D,undefined,.897,undefined,48),wedge,lip);

function wall(id,source,points) {
  const [a,b,c,d]=points.map(p=>new Vector3(...p));
  const center=a.clone().add(b).add(c).add(d).multiplyScalar(.25);
  const tangent=b.clone().sub(a).normalize();
  const normal=d.clone().sub(a).cross(tangent).normalize();
  const up=tangent.clone().cross(normal);
  const mat=new Matrix4().makeBasis(normal,up,tangent);
  const half=axis=>Math.max(...[a,b,c,d].map(p=>Math.abs(p.clone().sub(center).dot(axis))))+.012;
  const size=[.023,half(up),half(tangent)];
  plate(id,center.addScaledVector(normal,-.023).toArray(),size,new Euler().setFromRotationMatrix(mat).toArray().slice(0,3),source);
}
const faces=['front','left-cheek','left-side','rear','right-side','right-cheek'];
faces.forEach((name,i)=>{
  const j=(i+1)%6, id='turret-'+name;
  wall(id,id,[tail[i],tail[j],roof[j],roof[i]]);
  wall(id+'-base',id,[bottom[i],bottom[j],step[j],step[i]]);
});
plate('turret-roof',[0,.789,-.409],[.673,.016,1.076]);
plate('turret-overhang',[0,.2,-1.281],[.757,.015,.348],O,'turret-roof');
turret.push(
  cyl('hatch-rim',[0,.814,-.681],.337,.035,P,undefined,.348,.75,40),
  cyl('hatch-lid',[0,.84,-.681],.284,.028,P,undefined,.302,1,40),
  cyl('hatch-hinge',[0,.856,-.964],.022,.284,S,X),
  box('hatch-handle',[0,.864,-.476],[.159,.034,.023],A),
  cyl('vent-base',[0,.829,.373],.18,.059,D,undefined,.185),
  cyl('vent-cover',[0,.858,.373],.139,.03,P,undefined,.161),
  dome('vent-cap',[0,.869,.373],.128,[1,.17,1]),
  cyl('rear-socket',[0,.526,-1.551],.164,.109,P,Z,.178,.76),
  dome('rear-ball',[0,.526,-1.618],.124,[1,1,.755],A),
  cyl('rear-tube',[0,.526,-1.81],.017,.253,D,Z)
);
for (const [s,l] of sides) {
  const k=n=>l+'-'+n;
  turret.push(
    group(k('sight'),[s*.428,.807,.269],[
      cyl(k('sight-base'),[0,.02,0],.092,.05,P,undefined,.101,.83),
      cyl(k('sight-column'),[0,.085,0],.07,.096,P,undefined,.086),
      dome(k('sight-cap'),[0,.128,0],.071,[1,.92,1]),
      box(k('sight-glass'),[0,.109,.063],[.068,.057,.019],B)
    ]),
    cyl(k('port'),[s*.853,.342,-.027],.052,.03,P,[0,0,pi/2+s*.265],.053,.69),
    box(k('slit'),[s*.811,.51,-.036],[.021,.02,.135],B,[0,0,s*.265]),
    cyl(k('port-stud'),[s*.875,.342,-.027],.024,.023,S,[0,0,pi/2+s*.265]),
    box(k('brow'),[s*.814,.533,-.036],[.045,.02,.154],P,[0,0,s*.265]),
    repeat(k('skirt-bolts'),[s*.905,.071,-.185],2,[-s*.017,.067,.004],
      cyl(k('skirt-stud'),O,.017,.033,S,X)),
    box(k('lug'),[s*.621,.717,.599],[.065,.2,.056],P,[0,0,s*.232],.78),
    cyl(k('pin'),[s*.65,.732,.598],.039,.071,S,X),
    group(k('trunnion'),[s*.476,.483,.785],[
      cyl(k('trunnion-cover'),O,.313,.172,P,X,.313,.85,36),
      cyl(k('trunnion-cap'),[s*.093,0,0],.169,.068,P,X,.171,.73)
    ]));
  for (const [i,x,z,a] of [[0,.584,-.214,0],[1,.311,-1.209,-.252]]) {
    const id=k('periscope-'+i);
    turret.push(group(id,[s*x,.807,z],[
      box(id+'-foot',[0,.014,0],[.285,.036,.256],P,undefined,.76),
      box(id+'-slit',[s*.054,.046,0],[.19,.038,.175],B),
      box(id+'-cap',[s*.043,.079,0],[.212,.046,.216],P,[0,0,s*.124]),
      ...[-1,1].map((d,j)=>box(id+'-side-'+j,[s*.025,.041,d*.088],[.195,.044,.031]))
    ],[0,s*a,0]));
  }
}

// Rounded end cheeks flank a narrow central face with a raised rectangular collar.
const cheek = [[-.189,-.332],[.078,-.332],[.213,-.293],[.316,-.173],[.354,-.046],
  [.35,.064],[.304,.161],[.22,.244],[.088,.296],[-.134,.296]];
gun.push(profile('curved-mantlet',-.042,.992,cheek,'mantlet'),
  profile('center-shield',0,.617,[[.083,-.405],[.19,-.432],[.3,-.37],[.386,-.257],[.429,-.137],[.429,.11],[.389,.198],[.291,.261],[.174,.312],[.083,.312]],'mantlet'),
  profile('collar',0,.401,[[.346,-.285],[.522,-.285],[.584,-.234],[.601,-.165],[.601,.043],[.568,.116],[.486,.155],[.346,.155]],'mantlet'),
  cyl('collar-lip',[0,0,.594],.088,.063,'mantlet',Z,.124,.92,32),
  box('recess',[0,-.143,.602],[.215,.068,.021],D),
  box('recess-cover',[0,-.146,.617],[.149,.043,.028],'mantlet'),
  cyl('mantlet-port',[.144,.005,.595],.047,.034,D,Z),
  cyl('mantlet-sight',[-.238,.037,.431],.039,.016,B,Z),
  cyl('barrel',[0,0,1.424],.053,1.646,'barrel',Z,.067,undefined,32),
  cyl('muzzle',[0,0,2.256],.059,.036,'barrel',Z,.059,.84,32),
  cyl('bore',[0,0,2.274],.038,.002,B,Z));
for (const [s,l] of sides) {
  gun.push(repeat(l+'-shield-bolts',[s*.263,-.144,.428],3,[0,.122,0],cyl(l+'-shield-bolt',O,.019,.024,S,Z)));
  for(let i=1;i<=7;i++) section('mantlet-'+l+'-'+i,cheek[i],cheek[i+1],.195,.018,'mantlet-'+i,s*.402-.042);
}
for (const [id,width] of [['center-shield',.618],['collar',.403]]) {
  const points=gun.find(node=>node.id===id).shape.outline.map(([u,v])=>[-u,v]);
  for (let i=1;i<points.length-2;i++) section('mantlet-'+id+'-'+i,points[i],points[i+1],width,.018,'mantlet-1');
}

// Wheel centres read in side-view pixels. The first two gaps are longer.
const toZ = px=>(600-px)/156;
const road = [238,385,529,671,806,925].map(toZ);
const rollers = [338,626,896].map(toZ);
const front=toZ(141), rear=toZ(1055);
const roadY=.36, frontY=.836, rearY=.732, rollerY=.971;
const band=.04;
function loop(inset) {
  const pts=[];
  function arc(z,y,r,a,b,n) {
    for(let i=0;i<=n;i++) {
      const t=a+(b-a)*i/n;
      pts.push([z+(r-inset)*Math.cos(t),y+(r-inset)*Math.sin(t)]);
    }
  }
  // Tangents to the first and last road wheels.
  function normal(dz,dy,dr) {
    return Math.atan2(dy,dz)-Math.acos(-dr/Math.hypot(dz,dy));
  }
  const f=normal(front-road[0],frontY-roadY,.394-.34);
  const r=normal(road[5]-rear,roadY-rearY,.34-.414);
  arc(front,frontY,.394,pi/2,f,17);
  arc(road[0],roadY,.34,f,-pi/2,5);
  arc(road[5],roadY,.34,-pi/2,r,4);
  arc(rear,rearY,.414,r,-1.5*pi+.064,18);
  for (let i=2; i>=0; i--) {
    pts.push([rollers[i],1.211-inset]);
    if (i>0) pts.push([(rollers[i]+rollers[i-1])/2,1.197-inset]);
  }
  return pts;
}
const outside=loop(0), inside=loop(band);
const path=trackPath(outside.map(([z,y])=>new Vector2(z,y)));
function shoes(l,x) {
  const batch=poly(l+'-track-shoes',T), guides=poly(l+'-guide-links',S);
  const pitch=path.length/88;
  for(let i=0;i<88;i++) {
    const a=path.sample(i*pitch,new Vector2()), b=path.sample((i+1)*pitch,new Vector2());
    const mid=a.clone().lerp(b,.5), u=b.sub(a).normalize();
    function end(w) {
      const row=(r,h)=>[x+w,mid.y+r*u.y+h*u.x,mid.x+r*u.x-h*u.y];
      return [row(-pitch*.436,.02),row(pitch*.436,.02),row(pitch*.436,-.026),row(-pitch*.436,-.026)];
    }
    prism(batch,end(.335),end(-.335));
    // Raised crossbar in the static preview. The moving renderer supplies its own.
    const bar=w=>[[-.041,.024],[-.005,.024],[-.005,.016],[-.041,.016]].map(([r,h])=>
      [x+w,mid.y+r*u.y+h*u.x,mid.x+r*u.x-h*u.y]);
    prism(guides,bar(.221),bar(-.221));
    const tooth=w=>[[.049,-.024],[.019,-.168],[-.019,-.168],[-.049,-.024]].map(([r,h])=>
      [x+w,mid.y+r*u.y+h*u.x,mid.x+r*u.x-h*u.y]);
    prism(guides,tooth(.021),tooth(-.021));
  }
  return [batch,guides];
}
const circle=(r,n=32,u=0,v=0)=>list(n,i=>[u+r*Math.cos(2*pi*i/n),v+r*Math.sin(2*pi*i/n)]);
function track(s,l) {
  const x=s*1.33;
  const nodes=[profile(l+'-continuous-track',x,.65,outside,D,[inside.map(([z,y])=>[-z,y])]),...shoes(l,x)];
  // Taper the side collision strips near each end of the loop.
  const limits=[[0,2.13,0,1.219],[2.13,2.414,.02,1.225],[2.414,2.641,.182,1.236],
    [2.641,2.933,.367,1.246],[2.933,3.175,.46,1.209],[3.175,3.347,.568,1.077]];
  for (const [i,[a,b,lo,hi]] of limits.entries()) for (const dir of i?[-1,1]:[0]) {
    const id=dir===0?'center':(dir>0?'front-':'rear-')+i;
    const [min,max]=dir<0?[[0,0],[.058,1.19],[.15,1.187],[.257,1.164],[.33,1.126],[.492,.979]][i]:[lo,hi];
    plate('track-'+l+'-'+id,[s*1.644,(min+max)/2,dir*(a+b)/2],[.02,(max-min)/2,dir?(b-a)/2+.004:b+.004]);
  }
  function wheel(id,z,y,r,kind) {
    const k=l+'-'+id, children=[];
    const disc=(name,dx,radius,width,role) => children.push(cyl(k+'-'+name,[s*dx,0,0],radius,width,role,X,radius,undefined,32));
    disc('rim-inner',-.152,r,.164,S);
    disc('rim',.155,r,.149,S);
    disc('hub-base',0,.117,.376,A);
    disc('disc',.231,r-.019,.018,D);
    if (kind==='idler') {
      for(let j=0;j<8;j++) {
        const a=j*pi/4;
        children.push(box(k+'-spoke-'+j,[s*.252,.193*Math.cos(a),.193*Math.sin(a)],[.048,.257,.049],T,[a,0,0]));
      }
      const web=profile(k+'-web',s*.255,r*.097,circle(r-.006,40),T,[circle(r-.039)]);
      children.push(web);
    } else if (kind==='sprocket') {
      disc('web',.25,.304,.026,T);
      disc('hub-disc',.266,.24,.016,S);
      disc('hub-ring',.28,.212,.02,A);
      disc('hub-cover',.295,.193,.018,S);
      const teeth=poly(k+'-sprocket-teeth',S);
      for(let j=0;j<16;j++) {
        const a=j*pi/8;
        const row=h=>[[-.065,-.04],[.065,-.04],[.065,.04],[-.065,.04]].map(([dx,dz])=>
          [s*.15+dx,h*Math.cos(a)-dz*Math.sin(a),h*Math.sin(a)+dz*Math.cos(a)]);
        prism(teeth,row(r-.014),row(r+.044));
      }
      children.push(teeth);
    } else {
      const holes=list(10,i=>{
        const a=i*pi/5;
        return circle(.036,10,.211*Math.sin(a),.211*Math.cos(a));
      });
      children.push(profile(k+'-web',s*.25,.029,circle(.265),T,holes));
      disc('hub-flange',.263,.152,.029,A);
    }
    if (kind!=='sprocket') {
      disc('hub-lip',.28,.113,.046,T);
      disc('hub-cap',.311,.074,.029,S);
    }
    const bolts=poly(k+'-hub-bolts',kind==='sprocket'?D:T);
    const radius=kind==='sprocket' ? .263 : kind==='idler' ? .094 : .132;
    const offset=kind==='sprocket' ? .266 : kind==='idler' ? .306 : .281;
    for(let i=0;i<10;i++) {
      const a=i*pi/5;
      const row=h=>circle(.013,6,radius*Math.cos(a),radius*Math.sin(a)).map(([y,z])=>[h,y,z]);
      prism(bolts,row(s*offset+.012),row(s*offset-.012));
    }
    children.push(bolts);
    nodes.push(cyl(k+'-mount',[s*1.089,y,z],.091,.355,A,X),group(k,[x,y,z],children));
  }
  road.forEach((z,i)=>{
    wheel('road-wheel-'+i,z,roadY,.30,'road');
    const arm=l+'-arm-'+i;
    nodes.push(box(arm,[s*1.032,.455,z-.205],[.109,.115,.491],S,[.437,0,0]),
      cyl(arm+'-mount',[s*1.022,.548,z-.412],.129,.184,S,X),
      cyl(arm+'-cap',[s*1.12,.548,z-.412],.082,.047,A,X),
      box(arm+'-stop',[s*1.023,.749,z],[.188,.1,.226],S));
  });
  wheel('idler',front,frontY,.354,'idler');
  wheel('sprocket',rear,rearY,.335,'sprocket');
  rollers.forEach((z,i)=>{
    const k=l+'-roller-'+i;
    nodes.push(cyl(k+'-mount',[s*1.07,rollerY,z],.087,.341,A,X),group(k,[x,rollerY,z],[
      cyl(k+'-return-roller',O,.2,.339,D,X),
      cyl(k+'-web',[s*.175,0,0],.148,.033,T,X),
      cyl(k+'-hub',[s*.199,0,0],.092,.042,A,X),
      cyl(k+'-hub-cap',[s*.226,0,0],.05,.028,S,X)
    ]));
  });
  return nodes;
}
const slots={hull,tracksLeft:track(-1,'left'),tracksRight:track(1,'right'),turret,gun};
const rounded=(k,v)=>typeof v==='number'?+v.toFixed(6):v;
tank.armorModel.plates=JSON.parse(JSON.stringify(plates,rounded));
const modelJson=Object.entries(slots).map(([slot,nodes])=>{
  const body=nodes.map(n=>'      '+JSON.stringify(n,rounded)).join(',\n');
  return '    "'+slot+'": [\n'+body+'\n    ]';
}).join(',\n');
const dir=new URL('../../../src/tanks/kv1/',import.meta.url);
writeFileSync(new URL('model.json',dir),'{\n  "schemaVersion": 1,\n  "slots": {\n'+modelJson+'\n  }\n}\n');
writeFileSync(new URL('tank.json',dir),JSON.stringify(tank,null,2)
  .replace(/\[\s+(-?[\d.]+),\s+(-?[\d.]+),\s+(-?[\d.]+)\s+\]/g,'[$1, $2, $3]')+'\n');
