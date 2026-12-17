import { drawIllustration } from './storyboard-illustrations.js';

// Copied verbatim into every compiled v2 snapshot. All drawing is a pure
// function of the film clock, including single-shot previews and reverse seeks.
export const defaultTheme = Object.freeze({
  ink:'#301a4d', plum:'#512e7c', purple:'#7649c2', lilac:'#e7dbfa',
  gold:'#ffc64b', deepGold:'#985317', paper:'#fffcf6', white:'#ffffff',
});
// Drawing units are relative to the centred 720-wide diagram. Transition
// durations use seconds so an audio change doesn't stretch every entrance.
export const metrics = Object.freeze({
  label:28, body:36, key:42, gap:10, radius:18, stroke:2, depth:3,
  subtitleTop:.88, transition:.62, stagger:.06, flight:.48, flash:.18,
});
const clamp = x => Math.max(0, Math.min(1, x));
const mix = (a,b,u) => a + (b-a)*u;
function ease(x) {
  const t = clamp(x);
  return t*t*(3-2*t);
}
const phase = (t,a,b) => ease((t-a)/(b-a));
const number = n => String(Number(n.toFixed(6)));
const equality = n => Math.abs(Number(number(n))-n)<1e-10 ? '=' : '≈';

export const supportsModules = true;

// Stateless movement primitives. A point is an [x,y] pair in diagram units.
// Callers pass progress, not per-frame deltas, so even a cold seek is exact.
function move(a,b,u) {
  return [mix(a[0],b[0],clamp(u)),mix(a[1],b[1],clamp(u))];
}
function travel(points,u) {
  if (!points.length) throw Error('运动路径至少需要一个点');
  const distances=points.slice(1).map(([x,y],i)=>Math.hypot(x-points[i][0],y-points[i][1]));
  let remaining=clamp(u)*distances.reduce((a,b)=>a+b,0);
  for (const [i,length] of distances.entries()) {
    if (length && remaining<=length) return move(points[i],points[i+1],remaining/length);
    remaining-=length;
  }
  return points.at(-1);
}
export const motion=Object.freeze({
  phase, move, travel,
  zoom:(a,b,u)=>mix(a,b,clamp(u)),
  split:(source,destinations,u)=>destinations.map(end=>move(source,end,u)),
  merge:(sources,destination,u)=>sources.map(start=>move(start,destination,u)),
  copy:(source,destination,u)=>[source,move(source,destination,u)],
  focus:(u,amount=.1)=>1+amount*ease(u),
  stagger:(seconds,index,delay=metrics.stagger,duration=metrics.flight)=>
    phase(seconds,index*delay,index*delay+duration),
  pulse:(seconds,duration=metrics.flash)=>Math.sin(Math.PI*clamp(seconds/duration))**2,
});

// A repeated word can refer to several distinct blocks. Authors can name
// them explicitly, otherwise pair equal labels in reading order.
function identities({items,ids}) {
  const counts=new Map();
  return items.map((s,i)=>{
    if (ids?.[i]) return 'id:'+ids[i];
    const occurrence=(counts.get(s) ?? 0)+1;
    counts.set(s,occurrence);
    return occurrence+':'+s;
  });
}

// A sentence may be one input in a diagram and several blocks in the next.
// Only group the complete, literal prefix, never fuzzy substrings or a new
// prediction. An explicit cut disables this match just like individual ids.
function sentenceGroup(previous,current) {
  if (!previous) return;
  const joining=['sequence','split'].includes(previous.kind);
  const [row,whole]=joining?[previous,current]:[current,previous];
  if (!['sequence','split'].includes(row.kind) || !['flow','choice'].includes(whole.kind)) return;
  const count=row.items.length-(joining?0:row.add ?? 0);
  const words=row.items.slice(0,count);
  const key=identities(whole)[0], keys=identities(row).slice(0,count);
  if (count<2 || whole.items[0]!==words.join('') || keys.includes(key)) return;
  return {joining,key,keys,words};
}

function colorBetween(a,b,p) {
  if (!a || !b || a===b || p===0 || p===1) return (p<.5?a:b) ?? a ?? b;
  return '#'+[1,3,5].map(i=>Math.round(mix(parseInt(a.slice(i,i+2),16),
    parseInt(b.slice(i,i+2),16),p)).toString(16).padStart(2,'0')).join('');
}

export function createScene({ctx, width, height, plan, headLibrary, modules={}}) {
  const theme=Object.freeze({...defaultTheme,...plan.theme});
  const {ink,plum,purple,lilac,gold,deepGold,paper,white}=theme;
  const rule=colorBetween(lilac,plum,.28);
  const styles={
    plain:[white,rule,ink], input:[lilac,purple,plum],
    dark:[plum,ink,white], active:[gold,deepGold,ink],
    label:[null,null,ink], inputText:[null,null,plum], inverse:[null,null,white],
  };
  const wide = width > height * 1.25;
  const scale = Math.min(width/720, height/820);
  const font = size => '600 ' + size + 'px Xixi, sans-serif';
  const fontWidth = (s,size) => {
    ctx.font = font(size);
    return ctx.measureText(s).width;
  };
  function text(s,x,y,size=metrics.body,color=ink,limit=640) {
    const w = fontWidth(s,size);
    ctx.font = font(Math.min(size, size*limit/Math.max(1,w)));
    ctx.fillStyle = color;
    ctx.fillText(s,x,y);
  }
  function rect(x,y,w,h,r,fill,stroke,line=2) {
    ctx.beginPath();
    ctx.roundRect(x-w/2,y-h/2,w,h,r);
    if (fill) { ctx.fillStyle=fill; ctx.fill(); }
    if (stroke) { ctx.lineWidth=line; ctx.strokeStyle=stroke; ctx.stroke(); }
  }
  function line(points,color=purple,weight=3) {
    ctx.beginPath();
    ctx.moveTo(...points[0]);
    for (const p of points.slice(1)) ctx.lineTo(...p);
    ctx.lineWidth=weight; ctx.strokeStyle=color; ctx.stroke();
  }
  function dot(x,y,r,color=gold) {
    ctx.fillStyle=color;
    ctx.beginPath(); ctx.arc(x,y,r,0,2*Math.PI); ctx.fill();
  }
  function place(x,y,k,draw,alpha=1) {
    if (alpha <= 0 || k <= 0) return;
    ctx.save(); ctx.globalAlpha*=clamp(alpha); ctx.translate(x,y); ctx.scale(k,k);
    draw();
    ctx.restore();
  }
  function arrow(x1,y1,x2,y2,u=1,color=purple) {
    const x=mix(x1,x2,u), y=mix(y1,y2,u);
    if (u<=0) return;
    line([[x1,y1],[x,y]],color,4);
    place(x,y,Math.min(1,u*4),()=>{
      ctx.rotate(Math.atan2(y2-y1,x2-x1));
      line([[-12,-9],[0,0],[-12,9]],color,4);
    });
  }
  function frame(x,y,w,h,fill=white,stroke=rule) {
    const corner=Math.min(metrics.radius,h/4);
    rect(x,y+metrics.depth,w,h,corner,stroke);
    rect(x,y,w,h,corner,fill,stroke,metrics.stroke);
  }
  function chip(s,x,y,w,h,style='plain',size=metrics.body) {
    const [fill,stroke,color]=styles[style];
    if (fill) frame(x,y,w,h,fill,stroke);
    text(s,x,y-1,size,color,w-20);
  }

  // Record anchors in film pixels, after layout, actor placement and scaling.
  // The outgoing and incoming diagrams share one foreground draw per object.
  let layer;
  function item(index,x,y,w,h,style='plain',size=metrics.body,alpha=1,art) {
    const {shot,nodes}=layer;
    const key=shot.keys[index];
    if (!key || !Object.hasOwn(styles,style)) throw Error('item 的下标或样式无效');
    if (nodes.has(key)) throw Error('同一镜内请只用 item 绘制一次同一个对象，副本用 chip');
    const m=ctx.getTransform(), k=Math.hypot(m.a,m.b);
    const centerX=m.a*x+m.c*y+m.e, centerY=m.b*x+m.d*y+m.f;
    if (shot.visual.module && (centerX-w*k/2 < 0 || centerX+w*k/2 > width ||
        centerY-h*k/2 < 0 || centerY+h*k/2 > height*metrics.subtitleTop))
      throw Error(shot.visual.module+' 的对象 '+shot.visual.items[index]+' 超出画幅或进入字幕区');
    const name=shot.visual.illustrations?.[index];
    const image=name && art && art.width>0 ? {name,x:m.a*art.x+m.c*art.y+m.e,
      y:m.b*art.x+m.d*art.y+m.f,width:k*art.width,emphasis:art.emphasis ?? 0} : null;
    nodes.set(key,{s:shot.visual.items[index],x:centerX,y:centerY,
      w:w*k,h:h*k,size:size*k,k,style,alpha:clamp(alpha),image});
  }
  let filmTime=0;
  function illustrate(name,x,y,w,emphasis=0) {
    place(x,y,w/300,()=>drawIllustration(ctx,name,filmTime,emphasis,theme));
  }
  // Keep the drawing on its own side of the label when either endpoint
  // has no artwork. Otherwise a shrinking picture can cover the next word.
  function paintImage(a,b,p,opacity) {
    if (!a.image && !b.image) return;
    if (a.image && b.image && a.image.name!==b.image.name) {
      paintImage(a,{...b,image:null},p,opacity*(1-p));
      paintImage({...a,image:null},b,p,opacity*p);
      return;
    }
    const source=a.image ?? b.image;
    const empty={x:source.x,y:source.y-source.width*.26,width:0,emphasis:0};
    const start=a.image ?? empty, end=b.image ?? empty;
    const val=key=>mix(start[key],end[key],p);
    place(0,0,1,()=>illustrate(source.name,val('x'),val('y'),
      val('width'),val('emphasis')),opacity);
  }
  const carried=i=>layer.shot.shared.has(layer.shot.keys[i]);
  function paint(a,b=a,p=1,opacity=1) {
    if (opacity<=0) return;
    paintImage(a,b,p,opacity);
    const lerp=key=>mix(a[key],b[key],p);
    const k=lerp('k'), w=lerp('w')/k, h=lerp('h')/k;
    // Bow long returns around the processor instead of crossing its label.
    const room=Math.min(lerp('x'),width-lerp('x'))-lerp('w')/2-16;
    const arc=phase(a.y-b.y,170*scale,360*scale)*Math.min(190*scale,Math.max(0,room))*4*p*(1-p);
    const [fill,stroke,color]=styles[a.style].map((c,i)=>colorBetween(c,styles[b.style][i],p));
    const box=mix(+!!styles[a.style][0],+!!styles[b.style][0],p);
    place(lerp('x')+arc,lerp('y'),k,()=>{
      if (box) place(0,0,1,()=>frame(0,0,w,h,fill,stroke),box);
      text(p<.5?a.s:b.s,0,-box,lerp('size')/k,color,w-20*box);
    },opacity);
  }
  // Split the single label at measured glyph boundaries for the transition
  // only. Draw the outer frame once while the blocks slide together/apart.
  function groupLabel(nodes,{key,keys,words},p) {
    const whole=nodes.get(key);
    if (!whole || keys.some(id=>nodes.has(id))) return;
    const {x,y,w,h,size,k,style}=whole;
    if (whole.image) paintImage({...whole,image:null},whole,p,p);
    const [fill,stroke]=styles[style];
    place(x,y,k,()=>frame(0,0,w/k,h/k,fill,stroke),phase(p,.6,1));
    const measured=fontWidth(whole.s,size);
    const fit=Math.min(1,(w-20*k)/Math.max(1,measured));
    let left=x-measured*fit/2;
    nodes.delete(key);
    words.forEach((s,i)=>{
      const width=fontWidth(s,size)*fit;
      nodes.set(keys[i],{...whole,s,x:left+width/2,y:y-k,w:width,size:size*fit,image:null,
        style:style==='input'?'inputText':'label'});
      left+=width;
    });
  }
  function highlight(x,y,w,u=1) {
    const start=x-w/2;
    line([[start,y],[start+w*.55*u,y-3*u],[start+w*u,y]],gold,9);
  }
  function sparkle(x,y,u) {
    if (u<=0 || u>=1) return;
    for (let i=0;i<7;i++) {
      const a=i*2*Math.PI/7;
      const point = r => [x+Math.cos(a)*r, y+Math.sin(a)*r];
      line([point(40+u*48),point(55+u*48)],i%2?purple:gold,5*Math.sin(Math.PI*u));
    }
  }
  function probability(x,y,w,h,value,progress=1,color=purple) {
    if (!Number.isFinite(value) || value<0 || value>1) throw Error('概率取值应在 0 到 1 之间');
    const fill=w*value*clamp(progress);
    rect(x,y,w,h,h/4,lilac);
    if (fill>0) rect(x+(fill-w)/2,y,fill,h,Math.min(fill/2,h/4),color);
  }
  function formula(terms,x,y,{active=-1,size=metrics.body,limit=610}={}) {
    const widths=terms.map(term=>fontWidth(String(term),size));
    const total=widths.reduce((a,b)=>a+b,0)+(terms.length-1)*metrics.gap;
    let left=-total/2;
    place(x,y,Math.min(1,limit/Math.max(total,1)),()=>{
      terms.forEach((term,i)=>{
        const cx=left+widths[i]/2;
        if (i===active) rect(cx,0,widths[i]+metrics.gap,size*1.4,8,gold);
        text(String(term),cx,0,size,ink,widths[i]);
        left+=widths[i]+metrics.gap;
      });
    });
  }
  function matrix(rows,x,y,{active=[],cell=64,progress=1}={}) {
    const columns=rows[0]?.length;
    if (!columns || rows.some(row=>row.length!==columns)) throw Error('矩阵各行须等长且非空');
    const pitch=Math.min(cell,616/columns,500/rows.length);
    rows.forEach((row,i)=>row.forEach((value,j)=>{
      const selected=active[0]===i && active[1]===j;
      const delay=.55*(i*columns+j)/(rows.length*columns);
      const u=phase(progress,delay,delay+.45);
      place(x+(j-(columns-1)/2)*pitch,y+(i-(rows.length-1)/2)*pitch,u,()=>{
        rect(0,0,pitch*.9,pitch*.9,metrics.radius/2,selected?gold:lilac);
        text(String(value),0,0,Math.min(metrics.label,pitch*.55),selected?ink:plum,pitch*.78);
      });
    }));
  }
  const kit=Object.freeze({
    theme, metrics, motion, card:frame, chip, text, arrow, line, dot, place, icon:illustrate,
    matrix, probability, formula, highlight, sparkle,
  });

  // A small bank of connected nodes makes the processing step visible.
  function processor(label,x,y,u,w=378,index) {
    rect(x,y+15,w-34,102,26,lilac,plum,3);
    rect(x,y+8,w-16,102,26,'#ab8bdd',plum,3);
    rect(x,y,w,102,26,plum,ink,3);
    const left=x-w/2+32;
    for(const dy of [-20,0,20]) {
      line([[left,y+dy],[left+34,y],[left+66,y+dy*.66]],'#a48ac7',2);
      for(const [dx,offset] of [[0,dy],[34,0],[66,dy*.66]]) {
        dot(left+dx,y+offset,5.5,u>=dx/95?gold:white);
      }
    }
    if (index===undefined) text(label,x+52,y,33,white,w-145);
    else item(index,x+52,y,w-145,56,'inverse',33);
  }
  // Map measured intermediate landings to the template's motion phases.
  // Keep their order even if the narration mentions a result in advance.
  function clock(v,t,stops) {
    if (!v.beats || t>=1) return t;
    let from=0,phase0=0;
    for (const [index,end] of stops) {
      const at=v.beats[index]/v.reveal;
      if (!(at>from+.025 && at<.975)) continue;
      if (t<=at) return mix(phase0,end,(t-from)/(at-from));
      from=at;
      phase0=end;
    }
    return mix(phase0,1,(t-from)/(1-from));
  }
  function choice(v,t) {
    if (v.illustrations) return illustratedChoice(v,t);
    const selected=v.focus-1;
    const w=wide?398:292, x=wide?252:169;
    const stem=Math.min(565,Math.max(240,fontWidth(v.items[0],43)+68));
    item(0,0,-158,stem,94,'input',43);
    for (const i of [1,2]) {
      const side=i===1?-1:1;
      const at=v.beats?.[i];
      const end=v.focus ? .36 : i===2 ? 1 : (at==null ? .58 : at/v.reveal);
      const lead=Math.min(.29,.55/(v.reveal*layer.shot.seconds));
      const u=carried(i)?1:phase(t,Math.max(0,end-lead),end);
      const waiting=phase(t,.06,.22)*(1-phase(u,0,.3));
      place(x*side,144,1,()=>{
        ctx.setLineDash([8,9]);
        rect(0,0,w,108,18,null,'#bda9d6',3);
        text('?',0,0,43,purple);
      },waiting);
      const active=i===selected;
      const emphasis=active?phase(t,.8,1):0;
      arrow(0,-91,x*side,63,u,emphasis>.5?deepGold:purple);
      item(i,x*side,144-12*emphasis,w,108,emphasis>.5?'active':'plain',40,u);
      if (emphasis) highlight(x*side,219,Math.min(w-30,200),emphasis);
    }
  }
  function illustratedChoice(v,t) {
    const {items,illustrations:art}=v;
    const x=wide?234:169;
    const stemY=art[0] ? -112 : -189;
    const stemW=Math.min(575,Math.max(240,fontWidth(items[0],40)+58));
    item(0,0,stemY,stemW,72,'input',40,1,{x:0,y:-226,width:196});
    for (const i of [1,2]) {
      const cx=i===1?-x:x;
      const at=v.beats?.[i];
      const end=v.focus ? .36 : i===2 ? 1 : (at==null ? .58 : at/v.reveal);
      const lead=Math.min(.32,.68/(v.reveal*layer.shot.seconds));
      const u=carried(i)?1:phase(t,Math.max(0,end-lead),end);
      const emphasis=i===v.focus-1 ? phase(t,.76,1) : 0;
      const y=art[0]?82:50;
      const labelY=art[i] ? y+141 : y+20;
      const pointerY=y-116;
      const waiting=phase(t,.04,.18)*(1-phase(u,0,.28));
      place(cx,y,1,()=>{
        ctx.setLineDash([8,9]);
        ctx.beginPath(); ctx.arc(0,0,55,0,2*Math.PI);
        ctx.strokeStyle='#bda9d6'; ctx.lineWidth=3; ctx.stroke();
        text('?',0,2,58,purple);
      },waiting);
      const route=phase(t,.01,.17);
      const from=stemY+49;
      // Leave the two arms visible while the viewer considers the question.
      const curve=Array.from({length:25},(_,j)=>{
        const q=route*j/24;
        return [cx*(1-(1-q)**2),mix(from,pointerY,q*q)];
      });
      if (route) {
        ctx.setLineDash([7,9]);
        line(curve,'#bea7d6',3);
        ctx.setLineDash([]);
        const color=emphasis>.5?deepGold:purple;
        const through=Math.round(u*24);
        if (through>0) line(curve.slice(0,through+1),color,4);
        if (route===1) line([[cx-9,pointerY-10],[cx,pointerY],[cx+9,pointerY-10]],u?color:'#bea7d6',4);
      }
      const w=Math.min(wide?375:292,Math.max(146,fontWidth(items[i],37)+54));
      const lift=10*emphasis;
      item(i,cx,labelY-lift,w,68,emphasis>.5?'active':'plain',37,u,{
        x:cx,y:y-lift+24*(1-u),width:(wide?326:278)*(.76+.24*u+.06*emphasis),emphasis
      });
      if (emphasis) highlight(cx,labelY+46-lift,w-14,emphasis);
    }
  }
  function illustratedFlow(v,t) {
    // Keep the action on the left and its destination on the right, as
    // in a preceding choice or a following two-row comparison.
    if (!v.illustrations[0] && v.illustrations[1] && v.illustrations[2]) {
      const x=wide?231:170, width=wide?308:251;
      const clue=v.beats?.[1]===v.reveal;
      const show=phase(t,clue ? .36 : .08,clue ? .9 : .58);
      const result=phase(t,clue ? .78 : .52,1);
      item(0,0,-190,Math.min(565,Math.max(240,fontWidth(v.items[0],40)+58)),78,'input',40);
      arrow(-50,-135,-x,-51,show);
      arrow(-x+width/2+9,51,x-width/2-9,51,result);
      for (const i of [1,2]) {
        const cx=i===1?-x:x;
        const u=carried(i)?1:i===1?show:result;
        const w=Math.min(wide?375:292,Math.max(156,fontWidth(v.items[i],36)+48));
        item(i,cx,196,w,72,i===1?'dark':result>.5?'active':'plain',36,u,{
          x:cx,y:51,width:width*(.8+.2*u),emphasis:i===2?result:0
        });
      }
      return;
    }
    const x=wide?-164:-126;
    const imageX=wide?209:184;
    const travel=phase(t,.1,.55), out=phase(t,.53,1);
    for (const i of [0,1,2]) {
      const y=(i-1)*196;
      const progress=i===0 || carried(i) ? 1 : i===1 ? travel : out;
      const style=i===0?'plain':i===1?'dark':'active';
      const w=Math.min(wide?485:366,Math.max(184,fontWidth(v.items[i],38)+54));
      const art=v.illustrations[i];
      const cx=art ? x : 0;
      if (i) {
        const previous=v.illustrations[i-1] ? x : 0;
        arrow(previous,y-140,cx,y-56,i===1?travel:phase(t,.45,.87));
      }
      item(i,cx,y,w,86,style,38,progress,{
        x:imageX,y,width:(wide?285:252)*(.8+.2*progress),emphasis:i===2?out:0
      });
    }
  }
  function flow(v,t) {
    t=clock(v,t,[[1,.6]]);
    if (v.illustrations) return illustratedFlow(v,t);
    const [source,action,result]=v.items;
    const travel=phase(t,.12,.5), out=phase(t,.52,1);
    const inW=Math.min(550,Math.max(184,fontWidth(source,46)+62));
    const outW=Math.min(550,Math.max(166,fontWidth(result,48)+68));
    item(0,0,-194,inW,88,'plain',46);
    arrow(0,-136,0,-65,travel);
    // Move the data, not a second copy of the source text over the first.
    for (let i=-1;i<=1;i++) {
      const u=phase(t,.1+.04*(i+1),.46+.04*(i+1));
      const x=i*(inW*.24)*(1-u*.82);
      place(x,mix(-149,-38,u),1,()=>rect(0,0,18,18,5,purple),Math.sin(Math.PI*u));
    }
    place(0,-5,.94+.06*travel,()=>processor(action,0,0,phase(t,.26,.6),Math.min(570,Math.max(365,fontWidth(action,33)+148)),1));
    const resultY=mix(134,197,out);
    const resultScale=.72+.28*out+.07*Math.sin(out*Math.PI);
    arrow(0,76,0,resultY-47*resultScale-11,phase(t,.48,.78));
    place(0,197,1,()=>{
      ctx.setLineDash([9,10]);
      rect(0,0,outW,92,19,null,'#bda9d6',3);
      ctx.setLineDash([]);
      text('?',0,0,43,purple);
    },carried(2)?0:1-phase(t,.42,.52));
    place(0,resultY,resultScale,()=>{
      item(2,0,0,outW,94,'active',48,carried(2)?1:out*2);
    });
    sparkle(outW/2+6,162,(t-.89)*3.3);
  }
  // In an autoregressive step each output physically returns to the empty
  // position, becomes part of the prefix, and is read on the next pass.
  function sequence(v,t,previous) {
    const {items,add}=v;
    const base=items.length-add;
    const stops=Array.from({length:add-1},(_,i)=>[base+i,(i+1)/add]);
    // Selection and insertion can be distinct spoken events on one shot.
    if (v.beats?.at(-1)<v.reveal) stops.push([items.length-1,(add-.47)/add]);
    t=clock(v,t,stops);
    const unit=clamp(t)*add, cycle=Math.min(add-1,Math.floor(unit));
    const k=base+cycle, q=unit-cycle;
    const landing=phase(q,.53,1), read=phase(q,0,.42);
    const sizes=items.map(s=>Math.max(68,fontWidth(s,40)+30));
    const sum=n=>sizes.slice(0,n).reduce((a,b)=>a+b+metrics.gap,0)-metrics.gap;
    // Keep the prefix in exactly the same place as the previous round,
    // then open room for a new slot before each new prediction.
    const fit=n=>Math.min(1,622/sum(n));
    const rowY=-176;
    const continuing=previous?.kind==='sequence' && previous.items.join('')===items.slice(0,base).join('');
    const grow=cycle || continuing ? phase(q,0,.19) : 1;
    const rowScale=mix(fit(k),fit(k+1),grow);
    const occupied=mix(sum(k)*fit(k),sum(k+1)*fit(k+1),grow);
    const offsets=items.map((_,i)=>-occupied/2+((i?sum(i)+metrics.gap:0)+sizes[i]/2)*rowScale);
    const target=(sum(k+1)/2-sizes[k]/2)*fit(k+1);
    const chipScale=Math.min(1,118/sizes[k]);
    const movingSize=u=>mix(chipScale,fit(k+1),phase(u,.7,1));
    const picture=v.illustrations?.[k];
    const route=u=>{
      // Cubic path around the right of the decoder, ending at the new slot.
      const r=1-u;
      const x=3*r*r*u*404+3*r*u*u*342+u*u*u*target;
      const halfWidth=movingSize(u)*sizes[k]/2;
      return [Math.min(x,335-halfWidth), r*r*r*(picture?252:184)+3*r*r*u*212+3*r*u*u*rowY+u*u*u*rowY];
    };
    const path=Array.from({length:41},(_,i)=>route(i/40));
    ctx.setLineDash([6,10]); line(path,'#c8b8df',3); ctx.setLineDash([]);
    for(let i=0;i<k;i++) {
      const x=offsets[i];
      const selected=phase(q,.04+.19*i/k,.17+.19*i/k);
      const p=phase(q,.1+.14*i/k,.39+.08*i/k);
      place(x,rowY,rowScale,()=>{
        const justAdded=i===k-1 && (cycle>0 || continuing) && selected<=.1;
        item(i,0,0,sizes[i],84,justAdded?'active':selected>.1?'input':'plain',40);
      });
      const x2=(i-(k-1)/2)*24;
      place(mix(x,x2,p),mix(rowY+40*rowScale,-40,p),1,()=>{
        rect(0,0,16,16,5,purple);
      },Math.sin(Math.PI*p));
    }
    place(target,rowY,rowScale,()=>{
      ctx.setLineDash([9,7]); rect(0,0,sizes[k],84,18,null,purple,3); ctx.setLineDash([]);
      text('?',0,0,38,purple);
    },phase(grow,.66,1)*(1-phase(landing,.56,.82)));
    processor('预测下一块',0,1,read);
    if (!picture) arrow(0,84,0,125,phase(q,.33,.48));
    if (landing>0) line(path.slice(0,Math.max(2,Math.ceil(41*landing))),purple,4);
    const [x,y]=route(landing), appear=phase(q,.36,.54);
    const shrink=1-phase(landing,0,.32);
    const size=movingSize(landing)*(carried(k)?1:.77+.23*appear);
    place(x,y,size,()=>{
      item(k,0,0,sizes[k],84,'active',40,carried(k)?1:appear,
        picture?{x:0,y:-108*shrink/size,width:172*shrink/size,emphasis:1}:null);
    });
    if (unit===add) sparkle(target,rowY,(t-1)*3.6);
    text('分块示意',0,-265,24,'#755e90');
  }
  function split(v,t,previous,retreat) {
    const {items,focus}=v;
    const open=phase(t,.04,.44), pull=phase(t,.37,1)*(1-retreat);
    const carry=previous?.kind==='sequence' && previous.items.join('|')===items.join('|');
    const cell=items.map(s=>Math.max(68,fontWidth(s,40)+30));
    const span=cell.reduce((a,b)=>a+b,0)+metrics.gap*(items.length-1);
    const k=Math.min(1,622/span);
    const centers=cell.map((w,i)=>k*(-span/2+cell.slice(0,i).reduce((a,b)=>a+b,0)+i*metrics.gap+w/2));
    const from=centers[focus-1], y=-176+28*open;
    text('分块示意',0,-265+24*open,24,'#755e90');
    items.forEach((s,i)=>{
      const x=centers[i], selected=i===focus-1;
      const p=carry||carried(i)||layer.shot.group?1:phase(t,.19*i/items.length,.19*i/items.length+.29);
      const active=open>.5 ? selected : carry && i===items.length-1;
      place(x,y,k,()=>item(i,0,0,cell[i],84,active?'active':'input',40,p));
      if(!carry) place(x,y,k,()=>text(s,0,0,40,ink,cell[i]-20),1-p);
    });
    const mark=items[focus-1], w=cell[focus-1], size=Math.min(2.2,385/w);
    const destY=145;
    line([[from-4,y+55],[from-4,mix(y+55,-33,pull)],[mix(from-4,-52,pull),mix(y+55,destY-33,pull)]],'#c1afd9',3);
    line([[from+4,y+55],[from+4,mix(y+55,-33,pull)],[mix(from+4,52,pull),mix(y+55,destY-33,pull)]],'#c1afd9',3);
    // Start the copy below both half-heights, with room for the borders.
    // Interpolating position and scale together preserves the gap on every frame.
    place(mix(from,0,pull),mix(y+(42+41)*k+16,destY,pull),mix(k,size,pull),()=>{
      chip(mark,0,0,w,82,'active',42);
    },pull*3);
    sparkle(w*size/2,destY-54,(t-.86)*3);
  }
  function compare(v,t) {
    t=clock(v,t,[[1,.52]]);
    for (const i of [0,1]) {
      const y=i===0?-122:122;
      const u=phase(t,.05+i*.44,.52+i*.48);
      const x=wide?277:183, w=wide?420:274;
      const drawSide=(index,cx,style,alpha)=>{
        if (v.illustrations?.[index]) {
          const labelW=Math.min(w,Math.max(125,fontWidth(v.items[index],32)+44));
          item(index,cx,y+81,labelW,60,style,32,alpha,
            {x:cx,y:y-35,width:210,emphasis:style==='active'?1:0});
        } else item(index,cx,y,w,108,style,36,alpha);
      };
      drawSide(i*2,-x,'plain',1);
      arrow(-x+w/2+12,y,x-w/2-12,y,u,i===0?purple:deepGold);
      const result=i*2+1;
      if (v.illustrations) drawSide(result,x,i?'active':'input',carried(result)?1:u);
      else place(mix(x*.78,x,u),y,.65+.35*u,()=>item(result,0,0,w,108,i?'active':'input',36,carried(result)?1:u));
    }
  }
  function exchange(v,t) {
    t=clock(v,t,[[2,.48]]);
    const [,,request,response]=v.items;
    const x=wide?348:220;
    for(const side of [-1,1]) {
      const center=side*x;
      if (side===-1) {
        rect(center,-146,166,115,14,white,plum,5);
        line([[center-81,-171],[center+81,-171]],plum,4);
        for(let i=0;i<3;i++) dot(center-62+i*17,-186,4.5,i?purple:gold);
        rect(center-17,-143,90,10,5,lilac); rect(center,-121,124,10,5,purple);
      } else {
        for(let i=0;i<3;i++){
          rect(center,-187+i*42,156,36,8,plum);
          dot(center-57,-187+i*42,5,t>.45?gold:white);
          line([[center-33,-187+i*42],[center+55,-187+i*42]],'#bda0e7',4);
        }
      }
      item(side<0?0:1,center,-43,210,52,'label',32);
      ctx.setLineDash([6,10]); line([[center,-10],[center,239]],'#bfadd6'); ctx.setLineDash([]);
    }
    for(const [i,s] of [request,response].entries()) {
      const dir=i===0?1:-1, y=64+i*126;
      const u=phase(t,.02+i*.48,.48+i*.52);
      arrow(-x*dir,y,x*dir,y,u,i?deepGold:purple);
      const w=Math.min(306,fontWidth(s,30)+45);
      const opacity=i && t<.48?0:.1+u*4;
      item(i+2,mix(-1,1,u)*dir*(x-w/2-20),y,w,70,i?'active':'input',30,carried(i+2)?1:opacity);
    }
  }
  function mask(v,t) {
    const n=v.items.length, cell=Math.min(116,464/n);
    const focus=v.focus-1;
    const pos=i=>(i-(n-1)/2)*cell+cell*.37;
    const row=i=>pos(i)-8;
    for(let i=0;i<n;i++) {
      item(i,pos(i),row(0)-cell*.86,cell*.89,46,'label',28);
      text(v.items[i],pos(0)-cell*.95,row(i),28,i===focus?purple:ink,cell*.89);
      for(let j=0;j<n;j++) {
        const x=pos(j), y=row(i), allowed=j<=i;
        const u=phase(t,(i+j)*.29/n,.29+(i+j)*.29/n);
        const active=i===focus && t>.62;
        rect(x,y,cell-8,cell-8,12,'#eee9f3');
        place(x,y,u,()=>{
          rect(0,0,cell-8,cell-8,12,allowed?(active?gold:purple):'#eee9f3');
          if(allowed) line([[-12,0],[-3,9],[14,-11]],active?ink:white,5);
          else {
            line([[-7,-7],[7,7]],'#aa9eb3',4);
            line([[-7,7],[7,-7]],'#aa9eb3',4);
          }
        });
      }
    }
    const w=cell*n*phase(t,.68,1);
    if(w>1) rect(pos(0)-cell/2+w/2,row(focus),w,cell,14,null,ink,4);
  }
  function weighted(v,t) {
    const n=v.items.length;
    t=clock(v,t,v.items.map((_,i)=>[i,.28+i*.41/n]));
    let total=0;
    v.items.forEach((_,i)=>{
      const y=(i-(n-1)/2)*104-66, w=v.weights[i];
      const u=phase(t,i*.41/n,.28+i*.41/n);
      const value=v.values[i], product=value*w;
      total+=product;
      item(i,-241,y,152,48,'label',32);
      probability(-67,y,152,33,w,u);
      formula([number(w),'×',number(value)],100,y,{active:u>0 && u<1 ? 0 : -1,size:metrics.label,limit:154});
      place(254,y,1,()=>text(equality(product)+' '+number(product),0,0,31,plum,143),u);
      const p=phase(t,.46+i*.12/n,.9);
      place(mix(254,0,p),mix(y,200,p),1,()=>dot(0,0,6+12*w,purple),Math.sin(Math.PI*p));
    });
    place(0,211,1,()=>chip('加权和 '+equality(total)+' '+number(total),0,0,386,80,'active',39),phase(t,.76,1));
  }
  const draw={flow,choice,sequence,split,compare,exchange,mask,weighted};
  let offset=0;
  const shots=plan.shots.map(({seconds,visual},i)=>{
    const start=offset;
    offset+=seconds;
    const withActor=visual.actor && visual.actor!=='none';
    const greeting=['opening','farewell'].includes(visual.actor);
    let actor;
    // Reserve a lane for the entire path, including the rounded approach,
    // which extends beyond the final pose. A portrait head travels above
    // the diagram. A landscape head enters from the left of the diagram.
    if (withActor) {
      actor=headLibrary.createMotion(greeting?'greeting':visual.actor,{
        viewport:{width,height},
        targetRect:wide ? {x:width*.255,y:height*.3,width:width*.58,height:height*.22}
          : {x:width*.4,y:height*.21,width:width*.2,height:height*.5},
        placement:wide ? 'left' : 'above', origin:wide ? {x:-185,y:height*.41} : {x:width*.5,y:-150},
        size:height*(wide ? .19 : greeting ? .127 : .11),
        startTime:start,duration:seconds,variant:greeting?visual.actor:undefined,
        avoidRects:[{x:0,y:height*metrics.subtitleTop,width,height:height*(1-metrics.subtitleTop)}]
      });
    }
    const previous=visual.cut ? undefined : plan.shots[i-1]?.visual;
    const keys=identities(visual);
    const shared=new Set(previous ? identities(previous).filter(key=>keys.includes(key)) : []);
    const layout={
      x:width*(wide && actor ? .585 : .5),
      y:height*(actor && !wide ? .5 : visual.note ? .402 : .437),
      k:actor && !wide ? Math.min(scale,height/1190) : scale,
    };
    const group=sentenceGroup(previous,visual);
    return {start,end:offset,seconds,visual,actor,previous,keys,shared,layout,group};
  });
  function diagram(shot,u,opacity,retreat=0,baseOpacity=opacity,layout=shot.layout) {
    const {visual:v,actor,previous,seconds}=shot;
    const t=u/v.reveal;
    const time=shot.start+u*seconds;
    layer={shot,nodes:new Map()};
    ctx.save();
    ctx.globalAlpha*=opacity;
    place(layout.x,layout.y,layout.k,()=>{
      if (v.kind!=='custom') {
        ctx.save();
        ctx.globalAlpha=baseOpacity;
        draw[v.kind](v,t,previous,retreat);
        ctx.restore();
      }
      if (v.module) {
        // The overlay can augment a diagram without painting over the character,
        // the note or the subtitle track. The caption layer remains independent.
        ctx.save();
        ctx.beginPath(); ctx.rect(wide?-500:-332,-302,wide?1000:664,604); ctx.clip();
        modules[v.module]({ctx,visual:v,previous,u,t,time,seconds,chip,text,phase,item,illustrate,kit});
        ctx.restore();
      }
    });
    if(v.note) {
      const finish=v.reveal;
      const p=phase(u,finish-.13,finish);
      place(width/2,height*.787+16*(1-p),scale,()=>{
        highlight(0,30,Math.min(590,fontWidth(v.note,35)+16),p);
        text(v.note,0,0,35,ink,606);
      },p);
    }
    actor?.render(ctx,time,{showConnector:false});
    ctx.restore();
    return layer.nodes;
  }
  // No common objects. Reveal the next diagram in reading order without
  // stacking two sets of text or inserting a blank frame between them.
  function revealDiagram(shot,u,top,bottom) {
    if (bottom<=top) return;
    ctx.save();
    ctx.beginPath();
    ctx.rect(0,top,width,bottom-top);
    ctx.clip();
    for (const node of diagram(shot,u,1).values()) paint(node,node,1,node.alpha);
    ctx.restore();
  }
  return {render(time) {
    filmTime=time;
    const index=shots.findIndex(s=>s.end>time);
    const shot=shots.at(index);
    const u=clamp((time-shot.start)/shot.seconds);
    ctx.setTransform(1,0,0,1,0,0);
    ctx.fillStyle=paper; ctx.fillRect(0,0,width,height);
    ctx.lineJoin='round'; ctx.lineCap='round';
    ctx.textAlign='center'; ctx.textBaseline='middle';
    // Reconstruct the outgoing pose at its endpoint even for a random seek
    // directly into a single-shot preview. Never depend on a previous render.
    const duration=Math.min(metrics.transition,shot.seconds*.23,shot.seconds*shot.visual.reveal);
    const p=shot.previous ? ease(u*shot.seconds/duration) : 1;
    if (p<1 && !shot.shared.size && !shot.group) {
      const edge=Math.round(height*p);
      revealDiagram(shots[index-1],1,edge,height);
      revealDiagram(shot,u,0,edge);
      return;
    }
    // Do not superimpose unrelated labels in the same part of the canvas.
    // The matched objects stay visible while the supporting diagram changes.
    const outgoing=1-phase(p,0,.5), incoming=phase(p,.5,1);
    const stable=shot.previous?.kind===shot.visual.kind && ['flow','sequence','choice'].includes(shot.visual.kind);
    let layout;
    if (stable && p<1) {
      const a=shots[index-1].layout, b=shot.layout;
      layout={x:mix(a.x,b.x,p),y:mix(a.y,b.y,p),k:mix(a.k,b.k,p)};
    }
    const prior=p<1 ? diagram(shots[index-1],1,outgoing,phase(p,0,.5),stable?1-p:outgoing,layout) : null;
    const next=diagram(shot,u,incoming,0,stable?p:incoming,layout);
    if (prior && shot.group) {
      const {joining}=shot.group;
      groupLabel(joining?next:prior,shot.group,joining?p:1-p);
    }
    if (prior) for (const [key,a] of prior) {
      if (!next.has(key)) paint(a,a,1,outgoing*a.alpha);
    }
    for (const [key,b] of next) {
      const a=prior?.get(key);
      if (a) paint(a,b,p,mix(a.alpha,b.alpha,p));
      else paint(b,b,1,incoming*b.alpha);
    }
  }};
}
