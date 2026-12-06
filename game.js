/* ============ NEON DRIFT — playable mini-game ============ */
(() => {
'use strict';

const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
const W = canvas.width, H = canvas.height;

// ---- DOM refs ----
const hudScore = document.getElementById('hudScore');
const hudBest  = document.getElementById('hudBest');
const hudShards= document.getElementById('hudShards');
const boostFill= document.getElementById('boostFill');
const overlayStart = document.getElementById('overlayStart');
const overlayOver  = document.getElementById('overlayOver');
const overlayPause = document.getElementById('overlayPause');
const finalScore = document.getElementById('finalScore');
const newBestEl  = document.getElementById('newBest');
const statBest = document.getElementById('statBest');
const statRuns = document.getElementById('statRuns');

// ---- persistent stats ----
const store = {
  get best(){ return +(localStorage.getItem('nd_best')||0); },
  set best(v){ localStorage.setItem('nd_best', v); },
  get runs(){ return +(localStorage.getItem('nd_runs')||0); },
  bumpRuns(){ localStorage.setItem('nd_runs', this.runs+1); },
  get board(){ try{ return JSON.parse(localStorage.getItem('nd_board')||'[]'); }catch(e){ return []; } },
  addBoard(entry){
    const b = this.board; b.push(entry);
    b.sort((a,c)=>c.score-a.score);
    localStorage.setItem('nd_board', JSON.stringify(b.slice(0,8)));
  }
};

// ---- game state ----
const LANES = 4;
const laneX = i => (W/(LANES)) * (i+0.5);
const state = {
  running:false, paused:false, over:false,
  t:0, score:0, shards:0, speed:5, boost:1, boosting:false,
  player:{ lane:1, x:laneX(1), targetX:laneX(1), y:H-120, w:46, h:74, tilt:0 },
  obstacles:[], pickups:[], particles:[],
  spawnTimer:0, pickupTimer:0, gridOffset:0, shake:0,
  lastTime:0
};

function reset(){
  state.t=0; state.score=0; state.shards=0; state.speed=5; state.boost=1; state.boosting=false;
  state.player.lane=1; state.player.x=laneX(1); state.player.targetX=laneX(1); state.player.tilt=0;
  state.obstacles.length=0; state.pickups.length=0; state.particles.length=0;
  state.spawnTimer=0; state.pickupTimer=0; state.gridOffset=0; state.shake=0;
}

// ---- input ----
const keys = {};
function steer(dir){
  const p = state.player;
  p.lane = Math.max(0, Math.min(LANES-1, p.lane + dir));
  p.targetX = laneX(p.lane);
  p.tilt = dir * 0.5;
}
window.addEventListener('keydown', e=>{
  if(['ArrowLeft','ArrowRight','a','d','A','D',' ','Spacebar'].includes(e.key)) e.preventDefault();
  if(e.repeat) return;
  keys[e.key]=true;
  if(!state.running) return;
  if(e.key==='ArrowLeft'||e.key==='a'||e.key==='A') steer(-1);
  if(e.key==='ArrowRight'||e.key==='d'||e.key==='D') steer(1);
  if(e.key===' '||e.key==='Spacebar') state.boosting=true;
  if(e.key==='p'||e.key==='P'||e.key==='Escape') togglePause();
});
window.addEventListener('keyup', e=>{
  keys[e.key]=false;
  if(e.key===' '||e.key==='Spacebar') state.boosting=false;
});

// touch controls
document.querySelectorAll('.touch-controls button').forEach(btn=>{
  const c = btn.dataset.ctrl;
  const press = e=>{ e.preventDefault();
    if(!state.running) return;
    if(c==='left') steer(-1);
    if(c==='right') steer(1);
    if(c==='boost') state.boosting=true;
  };
  const release = e=>{ e.preventDefault(); if(c==='boost') state.boosting=false; };
  btn.addEventListener('touchstart',press,{passive:false});
  btn.addEventListener('touchend',release,{passive:false});
  btn.addEventListener('mousedown',press);
  btn.addEventListener('mouseup',release);
});
// swipe on canvas
let touchStartX=null;
canvas.addEventListener('touchstart',e=>{ touchStartX=e.touches[0].clientX; },{passive:true});
canvas.addEventListener('touchend',e=>{
  if(touchStartX===null||!state.running) return;
  const dx = e.changedTouches[0].clientX - touchStartX;
  if(Math.abs(dx)>24) steer(dx>0?1:-1);
  touchStartX=null;
},{passive:true});

// ---- spawning ----
function spawnObstacle(){
  const lane = Math.floor(Math.random()*LANES);
  // avoid impossible walls: don't fill all lanes at once near same y
  state.obstacles.push({ lane, x:laneX(lane), y:-90, w:52, h:80, hit:false, hue: 340+Math.random()*30 });
}
function spawnPickup(){
  const lane = Math.floor(Math.random()*LANES);
  state.pickups.push({ lane, x:laneX(lane), y:-40, r:13, spin:0 });
}
function burst(x,y,color,n=14){
  for(let i=0;i<n;i++){
    const a=Math.random()*Math.PI*2, s=1+Math.random()*4;
    state.particles.push({x,y,vx:Math.cos(a)*s,vy:Math.sin(a)*s,life:1,color});
  }
}

// ---- update ----
function update(dt){
  state.t += dt;
  const p = state.player;

  // boost / speed
  const wantBoost = state.boosting && state.boost>0;
  if(wantBoost){ state.boost = Math.max(0, state.boost - dt*0.5); }
  else { state.boost = Math.min(1, state.boost + dt*0.22); }
  state.boosting = wantBoost;
  const mult = wantBoost ? 1.9 : 1;
  state.speed = (5 + state.t*0.12) * mult; // ramps over time
  state.gridOffset = (state.gridOffset + state.speed* mult * dt*60) % 60;

  // score
  state.score += dt * 60 * mult * (1 + state.shards*0.02);

  // smooth lane movement + tilt recovery
  p.x += (p.targetX - p.x) * Math.min(1, dt*14);
  p.tilt += (0 - p.tilt) * Math.min(1, dt*8);

  // spawn timers
  state.spawnTimer -= dt;
  if(state.spawnTimer<=0){ spawnObstacle(); state.spawnTimer = Math.max(0.32, 0.85 - state.t*0.01); }
  state.pickupTimer -= dt;
  if(state.pickupTimer<=0){ spawnPickup(); state.pickupTimer = 1.1 + Math.random()*1.2; }

  const move = state.speed * dt * 60;

  // obstacles
  for(let i=state.obstacles.length-1;i>=0;i--){
    const o=state.obstacles[i];
    o.y += move;
    if(o.y > H+100){ state.obstacles.splice(i,1); continue; }
    // collision (AABB-ish)
    if(!o.hit && Math.abs(o.x-p.x)<(o.w+p.w)/2-8 && Math.abs(o.y-p.y)<(o.h+p.h)/2-10){
      o.hit=true; crash(); return;
    }
  }
  // pickups
  for(let i=state.pickups.length-1;i>=0;i--){
    const k=state.pickups[i];
    k.y += move; k.spin += dt*6;
    if(k.y > H+40){ state.pickups.splice(i,1); continue; }
    if(Math.abs(k.x-p.x)<(k.r+p.w/2) && Math.abs(k.y-p.y)<(k.r+p.h/2)){
      state.shards++; state.score += 50; burst(k.x,k.y,'#00f0ff',10);
      state.pickups.splice(i,1);
    }
  }
  // particles
  for(let i=state.particles.length-1;i>=0;i--){
    const q=state.particles[i];
    q.x+=q.vx; q.y+=q.vy+move*0.3; q.life-=dt*2.2;
    if(q.life<=0) state.particles.splice(i,1);
  }
  if(state.shake>0) state.shake=Math.max(0,state.shake-dt*30);

  // HUD
  hudScore.textContent = Math.floor(state.score);
  hudShards.textContent = state.shards;
  hudBest.textContent = store.best;
  boostFill.style.width = (state.boost*100)+'%';
}

function crash(){
  state.running=false; state.over=true;
  state.shake=16;
  burst(state.player.x, state.player.y, '#ff2bd6', 30);
  burst(state.player.x, state.player.y, '#ffb347', 20);
  store.bumpRuns();
  const sc = Math.floor(state.score);
  const isBest = sc > store.best;
  if(isBest) store.best = sc;
  store.addBoard({ score:sc, shards:state.shards, date:Date.now() });
  finalScore.textContent = sc;
  newBestEl.classList.toggle('hidden', !isBest);
  refreshStats(); renderBoard();
  setTimeout(()=>{ overlayOver.classList.remove('hidden'); }, 500);
}

// ---- draw ----
function drawRoad(){
  // background gradient
  const g = ctx.createLinearGradient(0,0,0,H);
  g.addColorStop(0,'#12002b'); g.addColorStop(.5,'#1a0038'); g.addColorStop(1,'#05000f');
  ctx.fillStyle=g; ctx.fillRect(0,0,W,H);

  // horizon sun
  const sunY = H*0.30;
  const sg = ctx.createRadialGradient(W/2,sunY,10,W/2,sunY,140);
  sg.addColorStop(0,'rgba(255,43,214,.9)'); sg.addColorStop(.6,'rgba(138,43,255,.35)'); sg.addColorStop(1,'transparent');
  ctx.fillStyle=sg; ctx.beginPath(); ctx.arc(W/2,sunY,140,0,7); ctx.fill();
  // sun stripes
  ctx.save(); ctx.beginPath(); ctx.arc(W/2,sunY,90,0,7); ctx.clip();
  ctx.fillStyle='rgba(10,0,24,.9)';
  for(let i=0;i<6;i++){ ctx.fillRect(W/2-100, sunY+ i*14 - 10, 200, 5+i); }
  ctx.restore();

  // moving grid
  ctx.strokeStyle='rgba(0,240,255,.22)'; ctx.lineWidth=1;
  const horizon = H*0.34;
  // horizontal lines (perspective spacing)
  for(let i=0;i<14;i++){
    const prog = ((i*60 + state.gridOffset) % (60*14)) / (60*14);
    const y = horizon + Math.pow(prog,1.6)*(H-horizon);
    ctx.globalAlpha = 0.15 + prog*0.5;
    ctx.beginPath(); ctx.moveTo(0,y); ctx.lineTo(W,y); ctx.stroke();
  }
  ctx.globalAlpha=1;
  // vertical lane lines converging
  const cx = W/2;
  for(let i=0;i<=LANES;i++){
    const topX = cx + (i-LANES/2)*22;
    const botX = (W/LANES)*i;
    ctx.strokeStyle = i===0||i===LANES ? 'rgba(255,43,214,.4)' : 'rgba(0,240,255,.25)';
    ctx.beginPath(); ctx.moveTo(topX,horizon); ctx.lineTo(botX,H); ctx.stroke();
  }
}

function drawPlayer(){
  const p=state.player;
  ctx.save();
  ctx.translate(p.x,p.y); ctx.rotate(p.tilt*0.4);
  // engine glow trail
  const tg=ctx.createLinearGradient(0,20,0,70);
  tg.addColorStop(0,'rgba(0,240,255,.8)'); tg.addColorStop(1,'transparent');
  ctx.fillStyle=tg; ctx.beginPath();
  ctx.moveTo(-14,26); ctx.lineTo(14,26); ctx.lineTo(6, 60+(state.boosting?26:0)); ctx.lineTo(-6,60+(state.boosting?26:0)); ctx.closePath(); ctx.fill();
  // body
  ctx.shadowColor='#00f0ff'; ctx.shadowBlur=18;
  const bg=ctx.createLinearGradient(0,-p.h/2,0,p.h/2);
  bg.addColorStop(0,'#1de5ff'); bg.addColorStop(.5,'#0a6d8a'); bg.addColorStop(1,'#062030');
  ctx.fillStyle=bg;
  roundRect(-p.w/2,-p.h/2,p.w,p.h,14); ctx.fill();
  // cockpit
  ctx.shadowBlur=0; ctx.fillStyle='rgba(255,43,214,.85)';
  roundRect(-p.w/2+8,-p.h/2+12,p.w-16,22,8); ctx.fill();
  // side lights
  ctx.fillStyle='#ff2bd6'; ctx.fillRect(-p.w/2-3,-6,4,18); ctx.fillRect(p.w/2-1,-6,4,18);
  ctx.restore();
}

function drawObstacle(o){
  ctx.save(); ctx.translate(o.x,o.y);
  ctx.shadowColor=`hsl(${o.hue} 100% 60%)`; ctx.shadowBlur=16;
  const g=ctx.createLinearGradient(0,-o.h/2,0,o.h/2);
  g.addColorStop(0,`hsl(${o.hue} 90% 55%)`); g.addColorStop(1,`hsl(${o.hue} 90% 25%)`);
  ctx.fillStyle=g; roundRect(-o.w/2,-o.h/2,o.w,o.h,10); ctx.fill();
  ctx.shadowBlur=0; ctx.fillStyle='rgba(0,0,0,.4)';
  roundRect(-o.w/2+7,-o.h/2+10,o.w-14,o.h-20,6); ctx.fill();
  ctx.restore();
}

function drawPickup(k){
  ctx.save(); ctx.translate(k.x,k.y); ctx.rotate(k.spin);
  ctx.shadowColor='#00f0ff'; ctx.shadowBlur=18;
  ctx.fillStyle='#00f0ff';
  ctx.beginPath();
  for(let i=0;i<6;i++){ const a=i/6*Math.PI*2; const r=i%2?k.r:k.r*0.5;
    ctx.lineTo(Math.cos(a)*r, Math.sin(a)*r); }
  ctx.closePath(); ctx.fill();
  ctx.restore();
}

function roundRect(x,y,w,h,r){
  ctx.beginPath();
  ctx.moveTo(x+r,y); ctx.arcTo(x+w,y,x+w,y+h,r); ctx.arcTo(x+w,y+h,x,y+h,r);
  ctx.arcTo(x,y+h,x,y,r); ctx.arcTo(x,y,x+w,y,r); ctx.closePath();
}

function render(){
  ctx.save();
  if(state.shake>0){ ctx.translate((Math.random()-.5)*state.shake,(Math.random()-.5)*state.shake); }
  drawRoad();
  state.pickups.forEach(drawPickup);
  state.obstacles.forEach(drawObstacle);
  if(!state.over) drawPlayer();
  state.particles.forEach(q=>{ ctx.globalAlpha=Math.max(0,q.life); ctx.fillStyle=q.color;
    ctx.fillRect(q.x-2,q.y-2,4,4); });
  ctx.globalAlpha=1;
  ctx.restore();
}

// ---- loop ----
function loop(now){
  if(!state.lastTime) state.lastTime=now;
  let dt=(now-state.lastTime)/1000; state.lastTime=now;
  if(dt>0.05) dt=0.05; // clamp
  if(state.running && !state.paused) update(dt);
  render();
  requestAnimationFrame(loop);
}

// ---- controls / flow ----
function start(){
  reset();
  overlayStart.classList.add('hidden');
  overlayOver.classList.add('hidden');
  overlayPause.classList.add('hidden');
  state.running=true; state.paused=false; state.over=false;
  state.lastTime=0;
}
function togglePause(){
  if(!state.running) return;
  state.paused=!state.paused;
  overlayPause.classList.toggle('hidden', !state.paused);
}

document.getElementById('startBtn').addEventListener('click', start);
document.getElementById('againBtn').addEventListener('click', start);
document.getElementById('resumeBtn').addEventListener('click', togglePause);
document.getElementById('playNowBtn').addEventListener('click', ()=>{
  document.getElementById('play').scrollIntoView({behavior:'smooth'});
  setTimeout(start, 400);
});

// ---- stats + leaderboard UI ----
function refreshStats(){
  statBest.textContent = store.best;
  statRuns.textContent = store.runs;
  hudBest.textContent = store.best;
}
function renderBoard(){
  const list=document.getElementById('boardList');
  const b=store.board;
  if(!b.length){ list.innerHTML='<li class="empty">No runs yet — go set a record.</li>'; return; }
  list.innerHTML = b.map(e=>{
    const d=new Date(e.date);
    const ds=d.toLocaleDateString(undefined,{month:'short',day:'numeric'})+' '+d.toLocaleTimeString(undefined,{hour:'2-digit',minute:'2-digit'});
    return `<li><span class="bs">${e.score}</span><span>${e.shards} shards</span><span class="bd">${ds}</span></li>`;
  }).join('');
}
document.getElementById('clearBoard').addEventListener('click', ()=>{
  localStorage.removeItem('nd_board'); renderBoard();
});

// ---- signup (demo) ----
document.getElementById('signupForm').addEventListener('submit', e=>{
  e.preventDefault();
  const email=document.getElementById('email').value.trim();
  const msg=document.getElementById('signupMsg');
  if(!email){ return; }
  msg.textContent='⚡ You\'re on the grid, '+email.split('@')[0]+'. We\'ll ping you at launch.';
  e.target.reset();
});

// ---- starfield ----
(function stars(){
  const c=document.getElementById('stars'), x=c.getContext('2d');
  let sw,sh,pts=[];
  function size(){ sw=c.width=innerWidth; sh=c.height=innerHeight;
    pts=Array.from({length:90},()=>({x:Math.random()*sw,y:Math.random()*sh,r:Math.random()*1.6+.3,s:Math.random()*.4+.1,tw:Math.random()})); }
  size(); addEventListener('resize',size);
  (function tick(){
    x.clearRect(0,0,sw,sh);
    pts.forEach(p=>{
      p.y+=p.s; if(p.y>sh){p.y=0;p.x=Math.random()*sw;}
      p.tw+=.05; const a=.4+Math.sin(p.tw)*.35;
      x.fillStyle=`rgba(${p.r>1?'255,43,214':'0,240,255'},${a})`;
      x.beginPath(); x.arc(p.x,p.y,p.r,0,7); x.fill();
    });
    requestAnimationFrame(tick);
  })();
})();

// ---- init ----
document.getElementById('year').textContent=new Date().getFullYear();
refreshStats(); renderBoard();
requestAnimationFrame(loop);

})();