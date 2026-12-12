// Chaos-Duell online: Mini-Spiele aus dem Prototyp. Der Server gibt Reihenfolge, Zufallswert und Takt vor;
// beide Handys spielen dasselbe Mini-Spiel und melden das Ergebnis.
function mulberry(a){return()=>{a|=0;a=a+0x6D2B79F5|0;let t=Math.imul(a^a>>>15,1|a);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296}}
const cells=(R,n,cols,rows)=>{const all=[];for(let r=0;r<rows;r++)for(let c=0;c<cols;c++)all.push([c,r]);for(let i=all.length-1;i>0;i--){const j=Math.floor(R()*(i+1));[all[i],all[j]]=[all[j],all[i]]}return all.slice(0,n)};
const pick=(a,k)=>{const b=k.target.closest(a);return b};
const MICRO=[
 {k:'Tipp die Rote!',t:2600,cpu:.86,run(a,ok,R){const red=Math.floor(R()*9),C=['#ff7a3d','#ff4f8b','#ff9a5c','#e8456e','#ff6a5c','#d9475a'];a.innerHTML=`<div class="mg3">${Array.from({length:9},(_,k)=>`<button class="mdot" data-k="${k}" style="background:${k==red?'#ff1414':C[Math.floor(R()*C.length)]}"></button>`).join('')}</div>`;a.onclick=e=>{const b=pick('.mdot',e);if(b)ok(+b.dataset.k==red)}}},
 {k:'Wie viele Punkte?',t:3900,cpu:.78,run(a,ok,R,s,L){const n=4+Math.floor(R()*6);a.innerHTML=`<div class="cfield">${cells(R,n,5,4).map(([c,r])=>`<i class="cdot" style="left:${10+c*19+(R()-.5)*6}%;top:${10+r*23+(R()-.5)*6}%"></i>`).join('')}</div>`;
   setTimeout(()=>{if(!L())return;const o=[n-1,n,n+1].sort(()=>R()-.5);a.innerHTML=`<div class="bigq" style="font-size:22px;color:var(--mu)">Wie viele waren es?</div><div class="opts3">${o.map(v=>`<button class="mbtn" data-v="${v}">${v}</button>`).join('')}</div>`},Math.round(1100/Math.sqrt(s)));a.onclick=e=>{const b=pick('.mbtn',e);if(b)ok(+b.dataset.v==n)}}},
 {k:'Stopp im Grünen!',t:3200,cpu:.8,run(a,ok,R,s,L){const z=12+R()*62;a.innerHTML=`<div class="ztrack"><b style="left:${z}%"></b><i></i></div><button class="mbtn wide2">STOPP</button>`;const m=a.querySelector('.ztrack i');let x=0,d=1,last=0;
   const lp=t=>{if(!L())return;const dt=last?Math.min(40,t-last):16;last=t;x+=d*.11*s*dt;if(x>100){x=100;d=-1}if(x<0){x=0;d=1}m.style.left=x+'%';requestAnimationFrame(lp)};requestAnimationFrame(lp);a.onclick=e=>{if(pick('.mbtn',e))ok(x>=z&&x<=z+14)}}},
 {k:'Fang ihn!',t:3000,cpu:.8,run(a,ok,R,s,L){a.innerHTML='<div class="ffield"><button class="fly" aria-label="Ziel"></button></div>';const f=a.querySelector('.fly');let x=20+R()*60,y=20+R()*60,vx=(R()<.5?-1:1)*(.05+R()*.03)*s,vy=(R()<.5?-1:1)*(.04+R()*.03)*s,last=0;
   const lp=t=>{if(!L())return;const dt=last?Math.min(40,t-last):16;last=t;x+=vx*dt;y+=vy*dt;if(x<8||x>92){vx*=-1;x=Math.max(8,Math.min(92,x))}if(y<10||y>90){vy*=-1;y=Math.max(10,Math.min(90,y))}if(R()<.01)vx*=-1;f.style.left=x+'%';f.style.top=y+'%';requestAnimationFrame(lp)};requestAnimationFrame(lp);
   a.onclick=e=>ok(!!pick('.fly',e))}},
 {k:'Rechne!',t:3400,cpu:.82,run(a,ok,R){const m=R()<.5,x=m?2+Math.floor(R()*8):6+Math.floor(R()*30),y=m?2+Math.floor(R()*8):5+Math.floor(R()*30),v=m?x*y:x+y,o=[v,v+(R()<.5?1:-1)*(1+Math.floor(R()*3)),v+(R()<.5?10:-10)].sort(()=>R()-.5);
   a.innerHTML=`<div class="bigq">${x} ${m?'×':'+'} ${y}</div><div class="opts3">${o.map(q=>`<button class="mbtn" data-v="${q}">${q}</button>`).join('')}</div>`;a.onclick=e=>{const b=pick('.mbtn',e);if(b)ok(+b.dataset.v==v)}}},
 {k:'Welcher ist anders?',t:3300,cpu:.76,run(a,ok,R,s){const odd=Math.floor(R()*16),r=Math.floor(R()*4)*90,dr=(R()<.5?1:-1)*(s>1.3?45:90);
   a.innerHTML=`<div class="mg4">${Array.from({length:16},(_,k)=>`<button class="ring" data-k="${k}"><svg viewBox="0 0 40 40" style="transform:rotate(${k==odd?r+dr:r}deg)"><path d="M20 6a14 14 0 1 1-13.3 9.7" fill="none" stroke="currentColor" stroke-width="6" stroke-linecap="round"/></svg></button>`).join('')}</div>`;a.onclick=e=>{const b=pick('.ring',e);if(b)ok(+b.dataset.k==odd)}}},
 {k:'Merk dir die Reihenfolge!',t:5600,cpu:.7,run(a,ok,R,s,L){const n=s>1.3?4:3,seq=Array.from({length:n},()=>Math.floor(R()*4));a.innerHTML=`<div class="simon">${[0,1,2,3].map(k=>`<button class="pad p${k}" data-k="${k}" disabled></button>`).join('')}</div>`;const P=[...a.querySelectorAll('.pad')];let k=0,inp=0;
   const show=()=>{if(!L())return;if(k<n){const q=P[seq[k]];q.classList.add('lit');setTimeout(()=>q.classList.remove('lit'),300);k++;setTimeout(show,420)}else P.forEach(q=>q.disabled=false)};setTimeout(show,350);
   a.onclick=e=>{const b=pick('.pad',e);if(!b||b.disabled)return;b.classList.add('lit');setTimeout(()=>b.classList.remove('lit'),150);if(+b.dataset.k!=seq[inp])return ok(false);if(++inp==n)ok(true)}}},
 {k:'Tipp den Größeren!',t:2600,cpu:.8,run(a,ok,R,s){const b=R()<.5?0:1,f=s>1.3?1.08:1.13,base=40+R()*20;a.innerHTML=`<div class="two">${[0,1].map(k=>`<button class="circ" data-k="${k}"><i style="width:${(k==b?base*f:base).toFixed(1)}%"></i></button>`).join('')}</div>`;a.onclick=e=>{const q=pick('.circ',e);if(q)ok(+q.dataset.k==b)}}},
 {k:'Die FARBE – nicht das Wort!',t:3000,cpu:.74,run(a,ok,R){const C=[['ROT','#ff3b3b'],['BLAU','#3b8bff'],['GRÜN','#2fd08a'],['GELB','#ffd23f']],w=Math.floor(R()*4);let ink;do ink=Math.floor(R()*4);while(ink==w);
   a.innerHTML=`<div class="bigq" style="color:${C[ink][1]}">${C[w][0]}</div><div class="opts4">${C.map((c,k)=>`<button class="sw4" data-k="${k}" aria-label="${c[0]}" style="background:${c[1]}"></button>`).join('')}</div>`;a.onclick=e=>{const b=pick('.sw4',e);if(b)ok(+b.dataset.k==ink)}}},
 {k:'Richtung!',t:2700,cpu:.8,run(a,ok,R){const d=Math.floor(R()*4),neg=R()<.4,A=['↑','→','↓','←'];a.innerHTML=`<div class="bigq">${neg?'<span class="neg">NICHT</span> ':''}${A[d]}</div><div class="opts4">${A.map((x,k)=>`<button class="mbtn" data-k="${k}">${x}</button>`).join('')}</div>`;a.onclick=e=>{const b=pick('.mbtn',e);if(b){const k=+b.dataset.k;ok(neg?k!=d:k==d)}}}},
 {k:'Triff die Mitte!',t:3000,cpu:.78,run(a,ok,R,s,L){a.innerHTML='<div class="tgt"><svg viewBox="-50 -50 100 100"><circle r="46" fill="#f2ead8"/><circle r="32" fill="#ff5468"/><circle r="16" fill="#f2ead8"/><circle r="6" fill="#ff5468"/></svg><i class="ch"></i></div><button class="mbtn wide2">SCHUSS</button>';const ch=a.querySelector('.ch');let t0=null,x=0,y=0;const ph=R()*6;
   const lp=t=>{if(!L())return;if(t0==null)t0=t;const q=(t-t0)/1000*s;x=40*Math.sin(q*2.1+ph);y=40*Math.sin(q*2.9+ph*1.3);ch.style.left=50+x+'%';ch.style.top=50+y+'%';requestAnimationFrame(lp)};requestAnimationFrame(lp);a.onclick=e=>{if(pick('.mbtn',e))ok(Math.hypot(x,y)<16)}}},
 {k:'Tipp 1 bis 5!',t:3700,cpu:.75,run(a,ok,R){const P=cells(R,5,4,3);a.innerHTML=`<div class="ord">${P.map(([c,r],k)=>`<button class="ordb" data-k="${k+1}" style="left:${14+c*24}%;top:${17+r*33}%">${k+1}</button>`).join('')}</div>`;let nx=1;a.onclick=e=>{const b=pick('.ordb',e);if(!b||b.classList.contains('d'))return;if(+b.dataset.k!=nx)return ok(false);b.classList.add('d');if(++nx>5)ok(true)}}}];

LIVE.chaos = {
  setup() {
    $('#board').innerHTML = `<div class="chaosw"><div class="trks"><div class="trk"><span>Du</span><div id="tP"></div></div><div class="trk c"><span>${esc(M.state.names[1 - M.seat])}</span><div id="tC"></div></div></div>
      <div class="mgw"><div class="mgbar"><i id="mgb"></i></div><div class="mga" id="mga"></div><div class="mgfl" id="mgf"></div></div></div>
      <p class="mut small" style="text-align:center">10 Mini-Spiele, für beide exakt dieselben. Alle 3 Spiele wird es schneller. Wer mehr schafft, gewinnt. Bei Gleichstand: Sudden Death.</p>`;
    this.seen = ''; this.cur = 0; this.sdShown = false;
  },
  flash(h, cls, ms) { const F = $('#mgf'); if (!F) return; F.className = 'mgfl on ' + (cls || ''); F.innerHTML = h; clearTimeout(this.ft); this.ft = setTimeout(() => { if ($('#mgf')) $('#mgf').className = 'mgfl'; }, ms); },
  render() {
    const s = M.state, A = $('#mga'); if (!A) return;
    const key = s.i + ':' + s.phase; if (key === this.seen) return; const prev = this.seen; this.seen = key;
    $('#msg').textContent = s.sd ? 'Sudden Death – wer zuerst patzt, verliert' : s.i >= 0 ? `Mini-Spiel ${Math.min(s.i + 1, s.n)} von ${s.n} · ${s.ok[0].filter(Boolean).length} : ${s.ok[1].filter(Boolean).length}` : 'Gleich geht’s los …';
    if (s.phase === 'intro') { this.flash('Gleich geht’s los', 'cue', 2000); return; }
    if (s.phase === 'cue') { this.cur++; A.innerHTML = ''; A.onclick = null; const m = MICRO[s.mg];
      if (s.sd && !this.sdShown) { this.sdShown = true; this.flash('SUDDEN DEATH<small>' + m.k + '</small>', 'sd', 850); } else this.flash(m.k, 'cue', 850); return; }
    if (s.phase === 'play') {
      const m = MICRO[s.mg], id = this.cur, L = () => id === this.cur && M && !M.ended, R = mulberry(s.seed + s.i * 7919); let fin = false;
      const BAR = $('#mgb'), D = Math.round(s.dur * 1000);
      BAR.style.transition = 'none'; BAR.style.width = '100%'; void BAR.offsetWidth; BAR.style.transition = `width ${D}ms linear`; BAR.style.width = '0%';
      const done = pass => { if (fin || !L()) return; fin = true; this.cur++; A.onclick = null; const w = getComputedStyle(BAR).width; BAR.style.transition = 'none'; BAR.style.width = w;
        send({ t: 'move', data: { i: s.i, pass } }); buzz(pass ? 25 : 120); this.flash(pass ? '✓<small>Geschafft – warte auf den Gegner</small>' : '✗<small>Verpatzt</small>', pass ? 'ok' : 'bad', 900); };
      A.innerHTML = ''; A.onclick = null; m.run(A, done, R, s.sp, L); setTimeout(() => { if (L() && !fin) done(false); }, D); return;
    }
    if (s.phase === 'show' || s.phase === 'over') {
      this.cur++; const dots = (el, arr) => { el.innerHTML = arr.map(y => `<i class="${y ? 'y' : 'n'}"></i>`).join(''); }; dots($('#tP'), s.ok[0]); dots($('#tC'), s.ok[1]);
      const me = s.ok[0][s.ok[0].length - 1], op = s.ok[1][s.ok[1].length - 1];
      this.flash(`${me ? '✓' : '✗'}<small>${me ? 'Geschafft!' : 'Verpatzt!'} · ${op ? esc(s.names[1 - M.seat]) + ' schafft es auch' : esc(s.names[1 - M.seat]) + ' patzt!'}</small>`, me ? 'ok' : 'bad', 1200);
    }
  },
};
