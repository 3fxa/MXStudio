// Self-contained, deterministic Canvas drawings. The 300 x 210 view box is
// centred at the origin. A location and its label travel as a single item.
const milk='#fff9e9';
const mint='#73ce9c', leaf='#339576', lime='#bedd71', red='#ee6951';
const pi=Math.PI;

export function drawIllustration(ctx,name,time,emphasis=0,theme={}) {
  const {ink='#392950',purple:plum='#724eb1',lilac='#ac90e3',gold:sun='#ffbd41'}=theme;
  const tick=Math.sin(time*2.7);
  const glow=Math.min(1,Math.max(0,emphasis));
  function finish(fill,stroke,size) {
    if (fill) { ctx.fillStyle=fill; ctx.fill(); }
    if (stroke) { ctx.lineWidth=size; ctx.strokeStyle=stroke; ctx.stroke(); }
  }
  function shape(points,fill,stroke=ink,size=3) {
    ctx.beginPath();
    ctx.moveTo(...points[0]);
    for (const p of points.slice(1)) {
      if (p.length===2) ctx.lineTo(...p);
      else if (p.length===4) ctx.quadraticCurveTo(...p);
      else ctx.bezierCurveTo(...p);
    }
    if (fill) ctx.closePath();
    finish(fill,stroke,size);
  }
  const line=(points,color=ink,w=3)=>shape(points,null,color,w);
  function box(x,y,w,h,r,fill,stroke=ink,size=3) {
    ctx.beginPath();
    ctx.roundRect(x,y,w,h,r);
    finish(fill,stroke,size);
  }
  function oval(x,y,w,h,fill,stroke=null,size=3) {
    ctx.beginPath();
    ctx.ellipse(x,y,w,h,0,0,2*pi);
    finish(fill,stroke,size);
  }
  function at(x,y,k,draw,angle=0) {
    ctx.save(); ctx.translate(x,y); ctx.rotate(angle); ctx.scale(k,k);
    draw();
    ctx.restore();
  }
  function sky() {
    oval(0,-4,119,87,'#dff3fa');
    oval(88,-57,20,20,'#ffda77');
    for (const [x,y,k] of [[-93,-50,.87],[101,-26,.64]]) at(x+tick*4,y,k,()=>{
      shape([[-38,6],[-39,-3,-30,-8,-18,-6],[-14,-29,16,-26,19,-6],
        [33,-12,43,-1,39,6]],'#ffffff');
    });
    oval(0,83,141,11,'#ded3ed');
  }
  function tree(x,y,k,bright=false) {
    at(x,y,k,()=>{
      const green=bright?lime:mint;
      shape([[0,-22],[-24,-20,-29,-37,-19,-50],[-23,-78,-3,-91,9,-77],
        [25,-63,14,-58,23,-48],[33,-35,19,-19,0,-22]],green);
      shape([[-18,-35],[-7,-28,14,-40,15,-62],[32,-40,25,-24,1,-24],[-15,-24,-18,-35]],bright?'#89bf57':leaf,null);
      line([[0,-53],[0,0]],ink,4);
      line([[-10,-43],[0,-34],[11,-46]],ink,3);
      line([[-13,-59],[-12,-65,-7,-68]],milk,3);
    });
  }
  function bush(x,y,k) {
    at(x,y,k,()=>{
      shape([[-32,0],[-39,-11,-27,-26,-16,-18],[-9,-39,11,-38,16,-18],
        [30,-26,39,-10,28,0]],mint);
      line([[-15,-9],[-12,-6]],leaf,3);
      line([[0,-16],[4,-19]],leaf,3);
    });
  }
  function flag(x,y,k) {
    at(x,y,k,()=>{
      line([[0,0],[0,-42]],ink,3.5);
      shape([[0,-41],[15,-46,19,-35+tick*4,36,-39+tick*4],[25,-30+tick*4],
        [32,-22+tick*4],[20,-18+tick*4,14,-30,0,-24]],red,ink,2.5);
    });
  }
  function field() {
    sky();
    for (const side of [-1,1]) {
      tree(side*109,27,1.01,side===1);
      tree(side*81,20,.79,side===-1);
    }
    // Bleachers and their awning behind the far straight.
    box(-68,-32,136,48,5,'#ffda8c');
    for (let row=0;row<2;row++) {
      box(-69,-27+row*18,138,16,2,'#bbabe1',ink,2.5);
      for (let i=0;i<8;i++) box(-61+i*16,-23+row*18,10,7,2,i%2?milk:plum,null);
    }
    for (const side of [-1,1]) line([[side*59,-31],[side*59,-51]],ink,4);
    shape([[-77,-43],[-65,-57],[65,-57],[77,-43]],plum);
    line([[-60,-52],[52,-52]],lilac,2.5);
    flag(-10,-57,.94);
    // A foreshortened running track, with three concentric lanes.
    function racetrack(r,fill,stroke,w) {
      const a=76, h=r*.62;
      shape([[-a,36-h],[a,36-h],[a+r*1.38,36-h,a+r*1.38,36+h,a,36+h],
        [-a,36+h],[-a-r*1.38,36+h,-a-r*1.38,36-h,-a,36-h]],fill,stroke,w);
    }
    racetrack(67,red,ink,4);
    racetrack(56,'#f88060',milk,2);
    racetrack(46,'#f58e6c',milk,2);
    for (const x of [-41,-12,17,46]) line([[x,65],[x+3,77]],milk,2);
    racetrack(36,'#58b47b',ink,2.6);
    shape([[-76,19],[76,19],[89,52],[-89,52]],'#96d77b',milk,2.5);
    line([[0,19],[0,52]],milk,2);
    oval(0,35.5,18,9,null,milk,2);
    // Goal posts, crossbar, and the two planes of the net.
    for (const side of [-1,1]) {
      const x=74*side;
      shape([[x,42],[x,14],[x+19*side,9],[x+19*side,32]],'#d5f8eb',ink,2.4);
      line([[x+10*side,12],[x+10*side,37]],'#71969a',1.7);
      line([[x,28],[x+19*side,21]],'#71969a',1.7);
      line([[x,42],[x,14],[x+19*side,9]],milk,3);
    }
    // Roll along the near lane; the ball spins by distance / radius.
    const dx=12*Math.sin(time*1.85);
    oval(-67+dx,89,30,6,'#a998c4');
    at(-67+dx,63,1,()=>{
      oval(0,0,27,27,milk,ink,3.5);
      for (let i=0;i<5;i++) at(0,0,1,()=>{
        line([[0,-7],[0,-21]],ink,2.5);
        shape([[-9,-24],[0,-26],[9,-24],[6,-18],[-6,-18]],ink,null);
      },i*2*pi/5);
      shape([[0,-10],[10,-3],[6,9],[-6,9],[-10,-3]],ink,null);
    },dx/27);
  }
  function openBook(x,y,k,turn) {
    at(x,y,k,()=>{
      shape([[-54,-23],[-26,-31,0,-16],[25,-31,54,-23],[54,22],
        [21,17,0,31],[-22,17,-54,22]],red,ink,4);
      for (const side of [-1,1]) {
        const r=side*47;
        shape([[0,-18],[side*19,-34,r,-29],[r,14],[side*22,10,0,23]],milk,ink,3);
        for (const dy of [-13,-3,7])
          line([[8*side,dy+3],[19*side,dy-4,37*side,dy-4]],'#bc9c75',2.5);
      }
      if (turn) {
        const x=37*Math.cos(time*2.25);
        shape([[0,19],[x*.5,7,x,5],[x,-34],[x*.6,-38,0,-17]],'#ffefb7',ink,2.5);
      }
      line([[0,-16],[0,21]],ink,2.5);
    });
  }
  function steps() {
    for (let i=0;i<3;i++) box(-41-9*i,58+i*9,82+i*18,10,2,i===2?'#bca5d6':milk,ink,2.5);
  }
  function library() {
    sky();
    for (const side of [-1,1]) tree(118*side,72,1.12,side===-1);
    // Golden walls, inset bookcases and a deep violet roof.
    box(-103,-18,206,89,4,'#efad61');
    box(-107,-24,214,12,3,plum);
    for (const side of [-1,1]) {
      const x=side*80;
      box(x-18,-3,36,56,3,'#523e73',ink,2.6);
      for (let j=0;j<2;j++) {
        const bottom=20+25*j;
        for (let i=0;i<4;i++) {
          const h=[16,12,18,14][(i+j)%4];
          box(x-14+i*7,bottom-h,5,h,1,[mint,sun,milk,red][(i+j)%4],null);
        }
        line([[x-17,bottom+2],[x+17,bottom+2]],'#ffdc92',3);
      }
    }
    box(-57,-33,114,99,2,'#ffdc8b');
    shape([[-80,-32],[0,-85],[80,-32]],'#ad89de',ink,4);
    line([[-83,-34],[0,-90],[83,-34]],ink,10);
    line([[-83,-34],[0,-90],[83,-34]],plum,5);
    box(-76,-33,152,12,4,milk);
    openBook(0,-57,.62,false);
    for (const x of [-47,47]) {
      box(x-8,-19,16,77,2,milk);
      box(x+2,-17,4,72,1,'#e4c6ab',null);
      for (const y of [-20,49]) box(x-12,y,24,10,2,'#ffe5a8');
    }
    shape([[-27,59],[-27,19],[-27,-16,27,-16,27,19],[27,59]],plum);
    // The selected entrance opens to warm light.
    shape([[-22,57],[-22,20],[-22,-9,22,-9,22,20],[22,57]],'#ffe487',null);
    const door=21-16*glow;
    for (const s of [-1,1]) {
      const x=s===1?22-door:-22;
      box(x,19,door,39,1,'#76bacc',ink,2.5);
      oval(s*(26-door),40,2,2,milk);
    }
    steps();
    for (const s of [-1,1]) bush(98*s,78,1.23);
  }
  function school() {
    sky();
    for (const s of [-1,1]) tree(112*s,75,1.16,s<0);
    box(-104,-16,208,91,2,'#ffca78');
    shape([[-117,-15],[-101,-35],[101,-35],[117,-15]],red,ink,4);
    box(-105,23,210,8,2,milk);
    for (const s of [-1,1]) {
      for (const y of [-4,40]) for (const x of [53,82]) {
        box(x*s-10,y,20,21,2,'#75c4db');
        line([[x*s-8,y+7],[x*s+8,y+7]],milk,2);
      }
    }
    box(-37,-43,74,114,2,'#fff1bf');
    flag(0,-65,.82);
    shape([[-49,-36],[0,-73],[49,-36]],red,ink,4);
    oval(0,-10,23,23,milk,ink,3);
    line([[0,-24],[0,-10],[-10,-3]],ink,4);
    oval(0,-10,3,3,ink);
    box(-21,24,42,37,2,plum);
    line([[0,26],[0,57]],lilac,3);
    steps();
    for (const s of [-1,1]) bush(94*s,82,1.1);
  }
  function book() {
    oval(0,84,122,11,'#ded3ed');
    for (const [x,y,w,fill] of [[-106,49,214,plum],[-95,20,189,mint]]) {
      box(x,y,w,32,10,fill,ink,4);
      box(x+13,y+7,w-9,18,7,milk,ink,2.8);
      line([[x+29,y+16],[x+w-7,y+16]],'#d1bca1',2);
    }
    shape([[52,60],[73,60],[73,98],[62,90],[52,98]],red);
    openBook(0,-31,2.08,true);
  }

  ctx.save();
  ctx.lineJoin='round'; ctx.lineCap='round';
  if (name==='playground') field();
  else if (name==='library') library();
  else if (name==='school') school();
  else if (name==='book') book();
  else throw Error('未知插画 '+name);
  ctx.restore();
}
