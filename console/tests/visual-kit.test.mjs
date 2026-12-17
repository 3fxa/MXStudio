import test from 'node:test';
import assert from 'node:assert/strict';
import { createScene } from '../scripts/storyboard-scene.js';
import { compileShots } from '../scripts/storyboard.mjs';

// Exercise the trusted, bundled drawing code without importing any authored
// scene from a task. Record drawing operations just as a canvas would get them.
function recorder(width, height) {
  const commands = [];
  const stack = [];
  let pose = [0,0,1];
  const ctx = new Proxy({
    globalAlpha:1,
    measureText(s) { return {width:parseFloat(this.font.split(' ')[1])*[...s].length}; },
    save() { stack.push([pose.slice(),this.globalAlpha]); },
    restore() { [pose,this.globalAlpha]=stack.pop(); },
    translate(x,y) { pose[0]+=x*pose[2]; pose[1]+=y*pose[2]; },
    scale(k) { pose[2]*=k; },
    getTransform() { return {a:pose[2],b:0,c:0,d:pose[2],e:pose[0],f:pose[1]}; },
    fillText(s,x,y) {
      const [cx,cy,k] = pose;
      const w=this.measureText(s).width*k;
      assert.ok(cx+x*k-w/2>=0 && cx+x*k+w/2<=width, s+' outside left or right edge');
      assert.ok(cy+y*k>0 && cy+y*k<height*.88, s+' in caption area');
      commands.push([s,cx+x*k,cy+y*k,w,this.fillStyle,this.globalAlpha]);
    },
  }, {get(obj,key) {
    if (key in obj) return obj[key];
    return (...args) => commands.push([key,...args]);
  }});
  return {ctx, snapshot() {
    assert.equal(stack.length,0);
    return commands.splice(0);
  }};
}

test('all built-in diagrams change with time and stay deterministic on all aspect ratios', () => {
  const shots = [
    {kind:'flow',items:['已知文字','继续预测','完整回答']},
    {kind:'sequence',items:['今天天气','真','好'],add:1},
    {kind:'sequence',items:['今天天气','真','好','适合','出去','散步'],add:3},
    {kind:'split',items:['今天天气','真','好','适合','出去','散步'],focus:4},
    {kind:'mask',items:['我','想','喝','杯','热','茶'],focus:3},
    {kind:'compare',items:['还在新鲜期','可以复用','已经过期','需要验证']},
    {kind:'choice',items:['返回内容','缓存','新正文'],focus:2},
    {kind:'exchange',items:['浏览器','服务器','版本标签','304']},
    {kind:'weighted',items:['春','夏','秋','冬'],values:[2,0,2,0],weights:[.125,.5,.25,.125]},
  ].map((shot,i)=>({...shot,through:i+1,note:'结果如何成为下一次输入'}));
  const plan=compileShots({shots},shots.map(()=>({text:'看输入怎样发生变化。',seconds:4})));
  for(const [width,height] of [[720,960],[720,1280],[1280,720],[960,960]]) {
    const {ctx,snapshot}=recorder(width,height);
    const scene=createScene({ctx,width,height,plan});
    const draw=t=>{scene.render(t);return snapshot();};
    for(let i=0;i<shots.length;i++) {
      const start=draw(i*4+.05), end=draw(i*4+3.95);
      assert.notDeepEqual(start,end);
      for(let j=1;j<80;j++) draw(i*4+j/20);
      assert.deepEqual(draw(i*4+.05),start);
      assert.deepEqual(draw(i*4+3.95),end);
      if(shots[i].kind==='weighted') assert.ok(end.some(cmd=>cmd[0]==='加权和 = 0.75'));
    }
  }
});

function pair(first,second,modules={},width=720,height=960) {
  const shots=[first,second].map((shot,i)=>({...shot,through:i+1}));
  const plan=compileShots({shots},shots.map(()=>({text:'演示下一步。',seconds:4})));
  const {ctx,snapshot}=recorder(width,height);
  const scene=createScene({ctx,width,height,plan,modules});
  return time=>{
    scene.render(time);
    return snapshot().filter(cmd=>cmd.length===6 && typeof cmd[4]==='string' && cmd[5]>0);
  };
}

const picked={kind:'choice',items:['放学后我想去','操场','图书馆'],focus:3,note:'有借书的线索'};
const continuation={kind:'sequence',items:['放学后','我想去','图书馆']};
test('a result replaces its placeholder and the magnified copy clears the source row throughout motion', () => {
  const flow={kind:'flow',items:['大模型','为什么选择','Decoder-Only']};
  const split={kind:'split',items:['模型扩展','数据扩展','算力与经验'],focus:1};
  for(const [width,height] of [[720,960],[1280,720]]) {
    const draw=pair(flow,split,{},width,height);
    let placeholder=false, result=false, copies=0;
    for(let i=0;i<8*60;i++) {
      const frame=draw(i/60);
      const has=s=>frame.some(cmd=>cmd[0]===s);
      assert.ok(!(has('?') && has('Decoder-Only')));
      placeholder ||= has('?');
      result ||= has('Decoder-Only');
      const cards=frame.filter(c=>c[0]==='模型扩展').sort((a,b)=>a[2]-b[2]);
      if(cards.length===2 && i>=5*60) {
        const [row,copy]=cards;
        // Recorded text widths equal character count times the scaled font size.
        assert.ok(copy[2]-row[2]>row[3]/(4*40)*42+copy[3]/(4*42)*41);
        copies++;
      }
    }
    assert.ok(placeholder && result && copies>30);
  }
});

test('the selected choice persists exactly once while moving to a prediction, even on a cold seek', () => {
  for (const [width,height] of [[720,960],[720,1280],[1280,720],[960,960]]) {
    const draw=pair(picked,continuation,{},width,height);
    const library=t=>{
      const commands=draw(t);
      const matches=commands.filter(c=>c[0]==='图书馆');
      assert.equal(matches.length,1);
      assert.equal(matches[0][5],1);
      assert.ok(!commands.some(c=>c[0]==='放学后我想去') || !commands.some(c=>c[0]==='我想去'));
      return matches[0];
    };
    const first=library(4), middle=library(4.31), end=library(4.625);
    assert.deepEqual(library(4-1/24),first);
    assert.ok(first[1]>middle[1] && middle[1]>end[1]);
    for(let i=1;i<96;i++) library(4+i/24);
    assert.deepEqual(library(4.31),middle);
    assert.deepEqual(library(4),first);
  }
});

test('explicit identities handle renaming, repeated labels, and a deliberate cut', () => {
  const one={kind:'flow',items:['请求','处理','结果'],ids:[null,null,'packet']};
  const two={kind:'flow',items:['响应','返回','客户端'],ids:['packet',null,null]};
  const draw=pair(one,two);
  const before=draw(3.99).find(c=>c[0]==='结果');
  assert.deepEqual(draw(4).find(c=>c[0]==='结果'),before);
  assert.ok(draw(4.62).find(c=>c[0]==='响应')[2]<before[2]);
  assert.equal(pair(one,{...two,cut:true})(4).some(c=>c[0]==='结果'),false);
  for (const ids of [['packet'],[null,1,null],['packet','packet',null]]) {
    assert.throws(()=>pair(one,{...two,ids}),/第 2 镜.*ids/);
  }
  assert.throws(()=>pair(one,{...two,cut:'true'}),/cut/);
  const items=['我','和','我'];
  const repeated=pair({kind:'sequence',items},{kind:'sequence',items:[...items,'的猫']});
  const positions=t=>repeated(t).filter(c=>c[0]==='我').map(c=>c[1]);
  assert.equal(positions(4).length,2);
  assert.deepEqual(positions(3.99),positions(4));
});

test('a focused split retracts while the row becomes the mask column labels', () => {
  const items=['我','想','喝','热茶'];
  const draw=pair({kind:'split',items,focus:4},{kind:'mask',items,focus:3});
  const x=t=>draw(t).find(c=>c[0]==='我')[1];
  assert.equal(x(3.99),x(4));
  assert.notEqual(x(4),x(4.31));
  assert.equal(draw(4).filter(c=>c[0]==='热茶').length,2);
  assert.equal(draw(4.31).filter(c=>c[0]==='热茶').length,1);
  assert.equal(draw(5).filter(c=>c[0]==='热茶').length,2);
});

test('the same browser module can decorate a template and carry an item into a free drawing', () => {
  const module='custom/show.js';
  const draw=pair({...picked,module},{kind:'custom',module,items:['图书馆']},{
    [module]:({visual,previous,item,text,chip,u,time,seconds})=>{
      if (visual.kind==='choice') text('提示',0,-250,24);
      else {
        assert.equal(previous.kind,'choice');
        assert.equal(time,4+u*seconds);
        item(0,-100,0,180,78,'active');
        chip('借一本书',120,0,190,78,'input');
      }
    },
  });
  assert.ok(draw(2).some(c=>c[0]==='提示'));
  assert.deepEqual(draw(4).find(c=>c[0]==='图书馆'),draw(3.99).find(c=>c[0]==='图书馆'));
  const end=draw(5);
  assert.equal(end.find(c=>c[0]==='图书馆')[1],260);
  assert.ok(end.some(c=>c[0]==='借一本书'));
  assert.ok(!end.some(c=>c[0]==='提示'));
});

test('choice options and multiple sequence steps land at distinct beat times', () => {
  const {ctx,snapshot}=recorder(720,960);
  const plan={shots:[
    {seconds:6,visual:{...picked,actor:'none',focus:undefined,reveal:.9,beats:[null,.5,.9]}},
    {seconds:5,visual:{kind:'sequence',items:['我','要','回家'],add:2,reveal:.9,beats:[null,.3,.9],actor:'none'}},
  ]};
  const scene=createScene({ctx,width:720,height:960,plan});
  const draw=(t,key)=>{scene.render(t);return snapshot().find(c=>c[0]===key && c[5]>0);};
  assert.equal(draw(2,'操场'),undefined);
  assert.equal(draw(3,'操场')[5],1);
  assert.equal(draw(3,'图书馆'),undefined);
  assert.equal(draw(5.4,'图书馆')[5],1);
  assert.ok(draw(7.2,'要')[2]>draw(7.5,'要')[2]);
  assert.equal(draw(7.5,'要')[2],draw(10.5,'回家')[2]);
});

test('a row splits out of a prompt and packs into the next input without a second copy', () => {
  const split=pair(picked,continuation);
  const joined={kind:'flow',items:['放学后我想去图书馆','再次预测','下一块']};
  const pack=pair(continuation,joined);
  for(const t of [4,4.125,4.31,4.5,4.6]) {
    for (const frame of [split(t),pack(t)]) {
      const blocks=frame.filter(c=>continuation.items.includes(c[0]));
      assert.equal(blocks.length,3);
      assert.ok(blocks.every(c=>c[5]===1));
      assert.ok(!frame.some(c=>c[0]===joined.items[0] || c[0]===picked.items[0]));
    }
  }
  const sentence=pack(4.625).find(c=>c[0]===joined.items[0]);
  const almost=pack(4.619).filter(c=>continuation.items.includes(c[0]));
  assert.ok(Math.abs(almost[0][1]-almost[0][3]/2 - (sentence[1]-sentence[3]/2))<.01);
  assert.ok(Math.abs(almost.at(-1)[1]+almost.at(-1)[3]/2 - (sentence[1]+sentence[3]/2))<.01);
  assert.deepEqual(pack(4.31),pair(continuation,joined)(4.31));
  assert.ok(pair(continuation,{...joined,cut:true})(4).some(c=>c[0]===joined.items[0]));
});

test('unrelated diagrams have complementary clipping areas, unless the author asks for a cut', () => {
  const {ctx,snapshot}=recorder(720,960);
  const {shots}=compileShots({shots:[{...picked,through:1},
    {kind:'flow',items:['文字','分块','词元'],through:2}]},[1,2].map(()=>({text:'先读文字。',seconds:4})));
  const scene=createScene({ctx,width:720,height:960,plan:{shots}});
  scene.render(4.31);
  assert.deepEqual(snapshot().filter(c=>c[0]==='rect'),[['rect',0,480,720,480],['rect',0,0,720,480]]);
  shots[1].visual.cut=true;
  createScene({ctx,width:720,height:960,plan:{shots}}).render(4.31);
  assert.ok(!snapshot().some(c=>c[0]==='clip'));
});

test('concrete alternatives arrive on their beats and become text when inserted into the sentence', () => {
  const plan=compileShots({shots:[
    {kind:'choice',through:1,items:['放学后我想去','操场','图书馆']},
    {...continuation,through:2},
  ]},[{text:'放学后我想去操场，也可能去图书馆。',seconds:6},{text:'把这个词块接在原句后面。',seconds:4}]);
  const [first]=plan.shots;
  const [,field,library]=first.visual.beats.map(t=>t*first.seconds);
  for (const [width,height] of [[720,960],[720,1280],[1280,720],[960,960]]) {
    const {ctx,snapshot}=recorder(width,height);
    const scene=createScene({ctx,width,height,plan});
    const draw=time=>{scene.render(time);return snapshot();};
    // The sports track has two cubic curves per lane, and each illustrated
    // site has a sky ellipse. Neither should survive as a stray glyph.
    const sites=commands=>commands.filter(c=>c[0]==='ellipse' && c[3]===119).length;
    const track=commands=>commands.some(c=>c[0]==='bezierCurveTo' && c[1]>100);
    assert.equal(sites(draw(0)),1);
    assert.ok(!track(draw(0)));
    assert.equal(sites(draw(field)),2);
    assert.ok(track(draw(field)));
    const assembled=draw(library);
    assert.equal(sites(assembled),3);
    assert.equal(sites(draw(6.8)),1);
    const end=draw(9.8);
    assert.equal(sites(end),0);
    assert.equal(end.filter(c=>c[0]==='图书馆').length,1);
    for(let f=0;f<240;f++) draw(f/24);
    assert.deepEqual(draw(library),assembled);
    assert.deepEqual(draw(9.8),end);
  }
});

test('artwork can be switched off or reused in free drawing without changing captions', () => {
  const items=['学校','操场','图书馆'];
  const cue={text:'看两个选项。',seconds:4};
  const {ctx,snapshot}=recorder(720,960);
  function render(shot,modules) {
    const plan=compileShots({shots:[{...shot,items,through:1}]},[cue]);
    createScene({ctx,width:720,height:960,plan,modules}).render(3.9);
    assert.deepEqual(plan.shots[0].captions,[[0,4,cue.text]]);
    return snapshot();
  }
  assert.ok(!render({kind:'choice',illustrations:['none','none','none']}).some(c=>c[0]==='ellipse'));
  for (const name of ['school','playground','book','library']) {
    const module='custom/show.js';
    const out=render({kind:'custom',module},{[module]:({illustrate})=>illustrate(name,0,0,240,1)});
    assert.ok(out.some(c=>c[0]==='ellipse'));
    assert.ok(out.some(c=>c[0]==='quadraticCurveTo'));
  }
});

test('custom diagrams share the palette and drawing helpers without mutating the next scene', () => {
  const {ctx,snapshot}=recorder(720,960);
  const module='custom/probability.js';
  function create(theme) {
    const plan=compileShots({shots:[{kind:'custom',module,items:['命中'],through:1}]},[{text:'缓存命中。',seconds:4}]);
    plan.theme=theme;
    return createScene({ctx,width:720,height:960,plan,modules:{
      [module]({kit,item,u}) {
        assert.ok(Object.isFrozen(kit.theme));
        assert.equal(kit.theme.gold,theme?.gold || '#ffc64b');
        kit.card(0,-180,450,108);
        kit.probability(0,-180,280,30,.7,u);
        kit.formula([7,'÷',10,'=','70%'],0,-70,{active:4});
        kit.matrix([[2,3],[6,8]],-120,80,{active:[0,1],progress:u});
        kit.icon('book',120,80,172);
        kit.arrow(-20,80,22,80,u);
        item(0,0,246,170,68,'active');
      },
    }});
  }
  const custom=create({gold:'#ffcc77',ink:'#162d70'}), original=create();
  custom.render(3.8);
  const frame=snapshot();
  assert.ok(frame.some(cmd=>cmd[0]==='命中' && cmd[4]==='#162d70'));
  assert.ok(frame.some(cmd=>cmd[0]==='70%'));
  assert.ok(frame.some(cmd=>cmd[0]==='roundRect' && cmd[3]===280));
  original.render(3.8);
  assert.ok(snapshot().some(cmd=>cmd[0]==='命中' && cmd[4]==='#301a4d'));
  custom.render(3.8);
  assert.deepEqual(snapshot(),frame);
});

test('movement helpers retain the source and travel at uniform speed along unequal legs', () => {
  let motion;
  const module='custom/move.js';
  pair(picked,{kind:'custom',module,items:['图书馆']},{[module]:({kit})=>{motion=kit.motion;}})(5);
  const origin=[0,0], center=[40,0], end=[40,60];
  assert.deepEqual(motion.travel([origin,center,end],.7),[40,30]);
  assert.deepEqual(motion.copy(origin,center,.5),[origin,[20,0]]);
  assert.deepEqual(motion.split(origin,[center,end],1),[center,end]);
  assert.deepEqual(motion.merge([center,end],origin,1),[origin,origin]);
  assert.equal(motion.zoom(1,3,.5),2);
  assert.ok(motion.focus(1)>1);
  assert.ok(motion.stagger(.1,0)>motion.stagger(.1,1));
  assert.equal(motion.pulse(.09),1);
  assert.equal(motion.phase(2,1,3),.5);
});

test('custom tracked labels cannot encroach on the subtitle lane', () => {
  const module='custom/unsafe.js';
  const draw=pair(picked,{kind:'custom',module,items:['图书馆']},{
    [module]:({item})=>item(0,0,415,200,84,'active'),
  });
  assert.throws(()=>draw(5),/图书馆.*字幕/);
});

test('actual Xixi sprite bounds avoid the diagram and captions throughout entry, emphasis and exit', async t => {
  const {readFileSync}=await import('node:fs');
  const {createHeadLibrary}=await import('../../skills/animate-character/library.js');
  const manifest=JSON.parse(readFileSync(new URL('../../skills/animate-character/manifest.json',import.meta.url)));
  assert.equal(manifest.expressions.length,12);
  t.mock.method(globalThis,'fetch',async()=>({json:async()=>manifest}));
  const initialImage=globalThis.Image;
  globalThis.Image=class { async decode() {} };
  t.after(()=>{ if (initialImage) globalThis.Image=initialImage; else delete globalThis.Image; });
  const library=await createHeadLibrary();
  for (const [width,height] of [[720,960],[720,1280],[1280,720],[960,960]]) {
    for (const actor of ['opening','explain','memory','warning','inspiration','emphasis','farewell']) {
      const {ctx,snapshot}=recorder(width,height);
      const plan=compileShots({shots:[{kind:'mask',actor,items:['今','天','真','好'],focus:3,through:1}]},
        [{text:'查看当前位置。',seconds:4}]);
      let actual;
      const headLibrary={createMotion(type,options) {
        actual=library.createMotion(type,options);
        return actual;
      }};
      const scene=createScene({ctx,width,height,plan,headLibrary});
      const wide=width>height*1.25;
      for(let f=0;f<96;f++) {
        const time=f/24;
        scene.render(time);
        snapshot();
        const b=actual.sample(time).bounds;
        assert.ok(b.bottom<height*.88);
        if (wide) assert.ok(b.right<=width*.585-500*height/820);
        else assert.ok(b.bottom<=height*.5-302*Math.min(width/720,height/1190));
      }
    }
  }
});
