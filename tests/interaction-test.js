const fs=require('fs'); const {JSDOM}=require('jsdom');
const dir=require('path').join(__dirname,'..')+'/';
let html=fs.readFileSync(dir+'index.html','utf8').replace(/<script[^>]*><\/script>/g,'');
const dom=new JSDOM(html,{runScripts:'outside-only',pretendToBeVisual:true});
const w=dom.window; const errors=[];
w.addEventListener('error',e=>errors.push(e.message));
const stub=()=>{const fn=function(){return p;};const p=new Proxy(fn,{get:(t,k)=>k==='measureText'?()=>({width:10}):(k in t? t[k]: fn),set:()=>true});return p;};
w.HTMLCanvasElement.prototype.getContext=function(){return stub();};
w.__JARVIS_TEST__=true;
w.eval(fs.readFileSync(dir+'gestures.js','utf8'));
w.eval(fs.readFileSync(dir+'app.js','utf8'));
const J=w.JARVIS, S=J.S, G=w.JarvisGestures; J.start();
const W=S.W,H=S.H; let now=1000; const DT=16;
const hand=(x,y,pose,flip)=>G.makeHand(x,y,90,pose,W,H,flip);
const run=(frames,fn)=>{for(let i=0;i<frames;i++){J.inject(fn(i));now+=DT;J.step(now,DT);}};
let pass=0,fail=0; const ok=(c,m)=>{if(c){pass++;console.log('PASS',m)}else{fail++;console.log('FAIL',m)}};
const events=[]; S.onEvent=e=>events.push(e.type);
console.log('screen',W,H,'ui',S.ui.toFixed(2));

// 1 grab and drag a panel
let sys=J.panel('systems'); const sx=sys.x, sy=sys.y; const gx=sx+60, gy=sy+20;
run(5,()=>[hand(gx,gy,'open')]);
run(4,()=>[hand(gx,gy,'pinch')]);
ok(sys.grabBy!=null,'pinch on SYSTEMS grabs it');
run(25,i=>[hand(gx+(i+1)*10,gy+(i+1)*4,'pinch')]);
run(6,()=>[hand(gx+250,gy+100,'pinch')]);
ok(Math.abs(sys.x-(sx+250))<25 && Math.abs(sys.y-(sy+100))<25,`panel followed the hand (moved ${Math.round(sys.x-sx)},${Math.round(sys.y-sy)})`);
// throw
run(3,i=>[hand(gx+250+(i+1)*30,gy+100,'pinch')]);
run(2,()=>[hand(gx+340,gy+100,'open')]);
ok(sys.grabBy==null,'opening the hand drops the panel');
const vxAfter=sys.vx; ok(vxAfter>200,`dropped while moving: panel keeps sliding (vx ${Math.round(vxAfter)} px/s)`);
const xBefore=sys.x; run(30,()=>[]); ok(sys.x>xBefore && Math.abs(sys.vx)<vxAfter,'thrown panel glides and slows down');

// 2 quick pinch opens a closed panel
const radar=J.panel('radar'); ok(!radar.open,'RADAR starts closed');
const rx=radar.x+40, ry=radar.y+20;
run(5,()=>[hand(rx,ry,'open')]); run(4,()=>[hand(rx,ry,'pinch')]); run(3,()=>[hand(rx,ry,'open')]);
ok(radar.open,'quick pinch opens RADAR'); ok(events.includes('tap'),'tap event fired');
run(5,()=>[hand(rx,ry,'open')]); run(4,()=>[hand(rx,ry,'pinch')]); run(3,()=>[hand(rx,ry,'open')]);
ok(!radar.open,'second quick pinch closes it again');
// a long pinch should not toggle
run(30,()=>[hand(rx,ry,'pinch')]); run(3,()=>[hand(rx,ry,'open')]);
ok(!radar.open,'holding a pinch (grab) does not toggle');

// 3 repulsor: fist then open
run(10,()=>[]);
const b0=S.blasts; const cx=W/2+250, cy=H/2;
run(5,()=>[hand(cx,cy,'open')]);
run(50,()=>[hand(cx,cy,'fist')]);
ok(S.trackers[0] && S.trackers[0].armed,'holding a fist charges and arms the repulsor');
run(4,()=>[hand(cx,cy,'open')]);
ok(S.blasts===b0+1,'opening the hand fires a blast'); ok(S.particles.length>20 && S.waves.length>0,'blast makes particles and shockwaves');
const moved=S.panels.some(p=>Math.hypot(p.vx,p.vy)>100); ok(moved,'blast pushes panels away');
// short fist should not fire
run(10,()=>[]); run(5,()=>[hand(cx,cy,'open')]); run(10,()=>[hand(cx,cy,'fist')]); run(4,()=>[hand(cx,cy,'open')]);
ok(S.blasts===b0+1,'a quick fist without charging does not fire');

// 4 two-hand pinch resizes the core
run(10,()=>[]); J.S.holo.x=W/2; J.S.holo.y=H/2;
const r0=S.holo.r;
run(5,()=>[hand(W/2-100,H/2,'open',false),hand(W/2+100,H/2,'open',true)]);
run(5,()=>[hand(W/2-100,H/2,'pinch',false),hand(W/2+100,H/2,'pinch',true)]);
ok(!!S.holo.two,'pinching with both hands takes control of the core');
run(20,i=>{const d=100+(i+1)*5;return [hand(W/2-d,H/2,'pinch',false),hand(W/2+d,H/2,'pinch',true)];});
run(5,()=>[hand(W/2-200,H/2,'pinch',false),hand(W/2+200,H/2,'pinch',true)]);
ok(S.holo.r>r0*1.6,`spreading hands grows the core (${Math.round(r0)} to ${Math.round(S.holo.r)})`);
run(5,()=>[hand(W/2-200,H/2,'open',false),hand(W/2+200,H/2,'open',true)]);
ok(!S.holo.two,'letting go ends two-hand control');

// 5 quick pinch on core changes shape
run(10,()=>[]); const sh=S.holo.shape;
run(5,()=>[hand(S.holo.x,S.holo.y,'open')]); run(4,()=>[hand(S.holo.x,S.holo.y,'pinch')]); run(3,()=>[hand(S.holo.x,S.holo.y,'open')]);
ok(S.holo.shape!==sh,'quick pinch on the core changes its shape');

// 6 open palm over core spins it
run(10,()=>[]); S.holo.vy=0.35;
run(15,i=>[hand(S.holo.x-150+i*25,S.holo.y+60,'open')]);
ok(S.holo.vy>1,`palm moving over the core spins it (spin ${S.holo.vy.toFixed(2)})`);
ok(S.theme===0,'spinning the core does not change the colour by accident');

// 7 swipe changes colour
run(20,()=>[]); const th=S.theme;
run(12,i=>[hand(100+i*45,H-40,"open")]);
ok(S.theme!==th,`fast sideways open palm changes colour to ${J.THEMES[S.theme].name}`);

// 8 hand lost while grabbing releases
run(20,()=>[]); const doom=J.panel('doom'); const dx=doom.x+50, dy=doom.y+15;
run(5,()=>[hand(dx,dy,'open')]); run(4,()=>[hand(dx,dy,'pinch')]);
ok(doom.grabBy!=null,'grabbed DOOMSDAY panel');
run(25,()=>[]); ok(doom.grabBy==null,'hand leaving the camera drops the panel');

// 9 demo mode makes a virtual hand
J.inject(null); S.mode='demo'; S.demo.active=true; S.demo.x=W/2; S.demo.y=H/2; S.demo.down=false;
now+=DT; J.step(now,DT); ok(S.visible.length===1,'demo mode: mouse makes a hand');
S.demo.two=true; now+=DT; J.step(now,DT); now+=DT; J.step(now,DT); ok(S.visible.length===2,'demo mode: Shift makes a second hand');
S.demo.two=false; S.demo.active=false; S.demo.touches=[{x:300,y:300},{x:700,y:300}]; now+=DT;J.step(now,DT); ok(S.visible.length===2,'demo mode: two fingers on a phone make two hands');

// 10 countdown text
J.panel('doom').open=true; now+=DT; J.step(now,DT);
const ct=J.panel('doom').refs.count.textContent; ok(/^\d\d:\d\d:\d\d:\d\d$/.test(ct)||ct==='NOW SHOWING',`countdown shows ${ct}`);
ok(errors.length===0,'no script errors: '+errors.join(' | '));
console.log(`\n${pass} passed, ${fail} failed`);
