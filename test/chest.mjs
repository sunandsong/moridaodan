import assert from 'node:assert';
const mkCtx = () => {
  const grad={addColorStop(){}};
  const c={measureText:(t)=>({width:String(t).length*8}),createLinearGradient:()=>grad,createRadialGradient:()=>grad,createPattern:()=>({})};
  for(const m of 'save restore beginPath moveTo lineTo quadraticCurveTo bezierCurveTo closePath ellipse arc rect fill stroke fillRect strokeRect clearRect clip setLineDash fillText strokeText drawImage translate rotate scale setTransform'.split(' ')) c[m]=()=>{};
  c.canvas={width:540,height:960};return c;
};
const mkCanvas=()=>{const c={width:540,height:960};let ctx=null;c.getContext=()=>(ctx||(ctx=mkCtx()));return c};
globalThis.document={createElement:mkCanvas};
const {createGame}=await import('../assets/scripts/GameCore.ts');
const heard=[]; const store={};
const g=createGame({canvas:mkCanvas(),scale:1,sfx:n=>heard.push(n),storage:{get:k=>store[k]??null,set:(k,v)=>{store[k]=v}}});
const d=g.debug,save=d.getSave();

// 1) 过关 → 宝箱页：点一下宝箱直接开（不需要点两下/按钮）
d.startLevel(1); d.grantCoins(100); d.finish(true);
assert.equal(d.UI.mode,'result'); assert.equal(d.UI.stage,'chest'); assert.equal(d.UI.cphase,'pick');
for(let i=0;i<80;i++) g.draw();
const before=save.coins;
g.draw(); g.down(270,495); g.up();
assert.equal(d.UI.cpick,1,'点中间宝箱应选中它'); assert.equal(d.UI.cphase,'opening','点一下就开箱');
for(let i=0;i<900;i++) g.draw();
assert.equal(d.UI.cphase,'opened');
const rw=d.UI.creward; assert.ok(rw.coins>=30&&rw.coins<=90, 'bonus range '+rw.coins);
assert.equal(d.UI.ccoins.shown, rw.coins, '金币全部飞进钱包后计数应停在奖励总额');
assert.equal(save.coins, before+rw.coins, '奖励金币应加到余额');
assert.ok(heard.includes('coin1')&&heard.includes('coin2'),'应播放金币音效');
console.log('one-tap open OK, bonus',rw.coins,'item',rw.item);

// 2) 底部两个按钮：再来一次 → 同一关重开
g.draw(); g.down(176,813); g.up();
assert.equal(d.UI.mode,'play'); assert.equal(d.S.lv,1,'再来一次应重开当前关');

// 3) 再赢一次，点左边宝箱直接开，然后点下一关
d.finish(true);
for(let i=0;i<80;i++) g.draw();
g.draw(); g.down(104,495); g.up();
assert.equal(d.UI.cpick,0,'点左边宝箱应直接开'); assert.equal(d.UI.cphase,'opening');
for(let i=0;i<900;i++) g.draw();
assert.equal(d.UI.cphase,'opened');
g.draw(); g.down(364,813); g.up();
assert.equal(d.UI.mode,'play'); assert.equal(d.S.lv,2,'下一关应进入下一关');
console.log('chest flow OK');
