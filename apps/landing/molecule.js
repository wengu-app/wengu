import {
  WebGLRenderer, Scene, OrthographicCamera, Group, Vector3, Mesh, SphereGeometry,
  ShaderMaterial, CylinderGeometry,
  EdgesGeometry, BufferGeometry, LineSegments, LineDashedMaterial, Quaternion, MeshBasicMaterial, DoubleSide
} from 'three';

const canvas = document.querySelector('#mol');
const moleculeLabel = canvas.getAttribute('aria-label');
const motion = matchMedia('(prefers-reduced-motion: reduce)');
const scene = new Scene();
const camera = new OrthographicCamera(-2,2,2,-2,0.1,30);
camera.position.set(0,0,8);
const model = new Group();
scene.add(model);

// Four unit vectors whose pairwise dot products are -1/3.
const a = Math.sqrt(2/3), b = Math.sqrt(1/3);
const points = [[-a,b,0],[a,b,0],[0,-b,a],[0,-b,-a]].map(v=>new Vector3(...v).multiplyScalar(1.55));
// Studio reflections in view space, with a soft key and two narrow rim lights.
function enamel(base, shadow, rim, gloss) {
  return new ShaderMaterial({
    uniforms: {
      base: {value: new Vector3(...base)}, shadow: {value:new Vector3(...shadow)},
      rim: {value:new Vector3(...rim)}, gloss:{value:gloss}
    },
    vertexShader: `
      varying vec3 vNormal;
      void main() {
        vNormal = normalMatrix * normal;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
      }`,
    fragmentShader: `
      uniform vec3 base, shadow, rim;
      uniform float gloss;
      varying vec3 vNormal;
      void main() {
        vec3 n = normalize(vNormal);
        vec3 r = reflect(vec3(0.,0.,-1.), n);
        float light = smoothstep(-.55, .96, dot(n, normalize(vec3(-.54, .76, .45))));
        vec3 color = mix(shadow, base, light);
        float edge = pow(1. - max(0., n.z), 2.);
        color += rim * edge * .95;
        color += rim * .48 * pow(max(0.,dot(n,normalize(vec3(.82,.42,.43)))), 22.);
        color += vec3(.32,.18,.06) * pow(max(0.,dot(n,normalize(vec3(.4,-.86,.25)))), 14.);
        float panel = length((r.xy-vec2(-.41,.62))*vec2(1.38,2.4));
        color += gloss * (.12*exp(-1.8*panel*panel)+.48*(1.-smoothstep(.21,.46,panel))) * step(0.,r.z);
        gl_FragColor = vec4(color,1.);
        #include <colorspace_fragment>
      }`
  });
}
const bond = enamel([.76,.76,.61],[.049,.117,.106],[.72,.92,.89],.85);
const carbon = enamel([.038,.32,.265],[.002,.022,.02],[.16,.94,.77],.54);
const hydrogen = enamel([1.,.965,.824],[.16,.25,.238],[.79,1.,.89],.62);
const sphere = new SphereGeometry(1,48,32);
const chlorine = enamel([.61,.93,.17],[.055,.17,.014],[.73,1.,.35],.55);
const balls=[];
function atom(pos,size,mat) {
  const ball = new Mesh(sphere,mat);
  ball.position.copy(pos);
  ball.scale.setScalar(size);
  model.add(ball);
  balls.push(ball);
}
atom(new Vector3(),.48,carbon);
for (const p of points) {
  const stick = new Mesh(new CylinderGeometry(.085,.085,p.length(),24),bond);
  stick.position.copy(p).multiplyScalar(.5);
  stick.quaternion.setFromUnitVectors(new Vector3(0,1,0),p.clone().normalize());
  model.add(stick);
  atom(p,.314,hydrogen);
}
const outline = new BufferGeometry().setFromPoints(points);
outline.setIndex([0,1,2,0,2,3,1,2,3,0,1,3]);
const edges = new LineSegments(new EdgesGeometry(outline),new LineDashedMaterial({
  color:0xc0ebd4,transparent:true,opacity:.73,dashSize:.05,gapSize:.045
}));
edges.computeLineDistances();
model.add(edges);
model.add(new Mesh(outline,new MeshBasicMaterial({
  color:0x7ee5c6,transparent:true,opacity:.046,side:DoubleSide,depthWrite:false
})));
const alternate=model.clone();
scene.add(alternate);
const otherBalls=balls.map(ball=>alternate.children[model.children.indexOf(ball)]);
const axis=points[0].clone().normalize();
const rotation=new Quaternion();
const card=canvas.closest('.viz');
const formula=card.querySelector('.formula');
let split=0;
const context=canvas.getContext('webgl2',{alpha:true,antialias:true});
const renderer=context && new WebGLRenderer({canvas,context,alpha:true,antialias:true});
const ctx=!renderer && canvas.getContext('2d');
let width,height,scale;
// Browsers without WebGL still project the same 3D model and support rotation.
function paintProjection(model,materials){
  const factor=model.scale.x;
  const project=v=>v.clone().applyQuaternion(model.quaternion).multiplyScalar(scale);
  const atoms=points.map(project);
  ctx.save();
  ctx.translate(width/2+model.position.x*scale,height/2);
  ctx.scale(factor,factor);
  ctx.scale(1,-1);
  ctx.strokeStyle='#a3ada3';
  ctx.setLineDash([3,4]);
  atoms.forEach((v,i)=>atoms.slice(i+1).forEach(w=>{
    ctx.beginPath();ctx.moveTo(v.x,v.y);ctx.lineTo(w.x,w.y);ctx.stroke();
  }));
  ctx.setLineDash([]);
  ctx.lineWidth=scale*.16;
  for(const v of atoms) {
    ctx.strokeStyle='#939892';
    ctx.beginPath();ctx.moveTo(0,0);ctx.lineTo(v.x,v.y);ctx.stroke();
  }
  const origin=new Vector3();
  const projected=[origin,...atoms];
  [...projected].sort((v,w)=>v.z-w.z).forEach(v=>{
    const ball=materials[projected.indexOf(v)];
    const c=v===origin, cl=ball.material===chlorine, r=scale*ball.scale.x;
    const g=ctx.createRadialGradient(v.x-r*.34,v.y+r*.44,0,v.x,v.y,r);
    g.addColorStop(0,c?'#69877f':cl?'#e4ffa9':'white');
    g.addColorStop(1,c?'#142723':cl?'#6d9b2e':'#b8b7af');
    ctx.fillStyle=g;ctx.beginPath();ctx.arc(v.x,v.y,r,0,2*Math.PI);ctx.fill();
  });
  ctx.restore();
}

const atoms = [new Vector3(), ...points];
const elements=document.querySelector('#elements');
const labels=Array.from(elements.children);
const otherLabels=labels.map(label=>elements.appendChild(label.cloneNode(true)));
function annotate(group,letters,materials) {
  const transformed=atoms.map(v=>v.clone().applyQuaternion(group.quaternion));
  const factor=scale*group.scale.x;
  transformed.forEach((p,i)=>{
    const occluded=transformed.some((q,j)=>q.z>p.z && Math.hypot(p.x-q.x,p.y-q.y)<materials[j].scale.x+.12);
    const label=letters[i];
    label.style.opacity=occluded?'0':'1';
    label.setAttribute('x',width/2+group.position.x*scale+p.x*factor);
    label.setAttribute('y',height/2-p.y*factor);
  });
}
function paint(){
  if(alternate.visible) {
    alternate.quaternion.copy(model.quaternion).multiply(rotation);
    annotate(alternate,otherLabels,otherBalls);
  }
  annotate(model,labels,balls);
  if(renderer) renderer.render(scene,camera);
  else {
    ctx.clearRect(0,0,width,height);
    paintProjection(model,balls);
    if(alternate.visible) paintProjection(alternate,otherBalls);
  }
}
function layout() {
  const size=1-.21*split;
  model.scale.setScalar(size);
  alternate.scale.setScalar(size);
  alternate.position.x=width/4/scale*split;
  model.position.x=-alternate.position.x;
}
function resize(){
  width=canvas.clientWidth; height=canvas.clientHeight; scale=height/3.95;
  layout();
  const dpr=Math.min(2,devicePixelRatio);
  if(renderer){
    renderer.setPixelRatio(dpr);
    renderer.setSize(width,height,false);
    camera.right=width/(2*scale);camera.left=-camera.right;
    camera.top=height/(2*scale);camera.bottom=-camera.top;
    camera.updateProjectionMatrix();
  }else{
    canvas.width=width*dpr;canvas.height=height*dpr;
    ctx.setTransform(dpr,0,0,dpr,0,0);
  }
  paint();
}
let drag,frame;
model.rotation.set(-.42,.57,-.12,'YXZ');
alternate.visible=false;
otherLabels.forEach(label=>label.style.display='none');
resize();
new ResizeObserver(resize).observe(canvas);

function substitute(list,texts,second,open) {
  for(let i=1;i<=4;i++){
    const cl=open && (i===1 || i===second);
    list[i].material=cl?chlorine:hydrogen;
    list[i].scale.setScalar(cl ? .404 : .314);
    texts[i].textContent=cl?'Cl':'H';
  }
}

card.addEventListener('answerchange',e=>{
  cancelAnimationFrame(frame);
  const open=e.detail;
  const start=performance.now(), from=split;
  const ease=p=>p*p*(3-2*p);
  formula.textContent=open?'CH₂Cl₂':'CH₄';
  canvas.setAttribute('aria-label', open ? canvas.dataset.answerLabel : moleculeLabel);
  substitute(balls,labels,2,open);
  substitute(otherBalls,otherLabels,3,open);
  function step(t){
    const elapsed=motion.matches?3000:Math.max(0,t-start);
    const slide=Math.min(1,elapsed/(open?430:300));
    split=from+((open?1:0)-from)*ease(slide);
    layout();
    alternate.visible=split>.01;
    otherLabels.forEach(label=>label.style.display=split>.65?'':'none');
    // Turn the second molecule about the shared C–Cl bond until both arrangements match.
    const p=Math.min(1,Math.max(0,(elapsed-800)/2100));
    if(open) rotation.setFromAxisAngle(axis,2*Math.PI*ease(p)/3);
    paint();
    if(slide<1 || (open && p<1)) frame=requestAnimationFrame(step);
  }
  step(start);
});
canvas.addEventListener('pointerdown',e=>{
  canvas.setPointerCapture(e.pointerId);
  drag={x:e.clientX,y:e.clientY};
});
canvas.addEventListener('lostpointercapture',()=>{drag=null;});
canvas.addEventListener('pointermove',e=>{
  if(!drag) return;
  model.rotation.y+=(e.clientX-drag.x)*.015;
  model.rotation.x+=(e.clientY-drag.y)*.015;
  drag={x:e.clientX,y:e.clientY};paint();
});
canvas.addEventListener('keydown',e=>{
  if(!e.key.startsWith('Arrow'))return;
  e.preventDefault();
  model.rotation.y+=e.key==='ArrowLeft'?-.2:e.key==='ArrowRight'?.2:0;
  model.rotation.x+=e.key==='ArrowUp'?-.2:e.key==='ArrowDown'?.2:0;
  paint();
});
