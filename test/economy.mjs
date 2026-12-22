// 金币 / 军械库 / 补给弹的无界面自检：node --experimental-strip-types test/economy.mjs
import assert from 'node:assert';

// 绘图用的假 2D 上下文：只验证不抛错，不校验像素。每个画布必须是不同的 context，
// 否则 mkSpr 里 C===ctx 的「正在画主画布」判断会误判，递归爆栈。
const mkCtx = () => {
  const grad = { addColorStop() {} };
  const c = {
    measureText: (t) => ({ width: String(t).length * 8 }),
    createLinearGradient: () => grad,
    createRadialGradient: () => grad,
    createPattern: () => ({}),
  };
  for (const m of 'save restore beginPath moveTo lineTo quadraticCurveTo bezierCurveTo closePath ellipse arc rect fill stroke fillRect strokeRect clearRect clip setLineDash fillText strokeText drawImage translate rotate scale setTransform'.split(' ')) c[m] = () => {};
  c.canvas = { width: 540, height: 960 };
  return c;
};
const mkCanvas = () => {
  const c = { width: 540, height: 960 };
  let ctx = null;
  c.getContext = () => (ctx || (ctx = mkCtx()));
  return c;
};
globalThis.document = { createElement: mkCanvas };

const { createGame } = await import('../assets/scripts/GameCore.ts');
const store = {};
const g = createGame({
  canvas: mkCanvas(), scale: 1,
  storage: { get: (k) => store[k] ?? null, set: (k, v) => { store[k] = v; } },
});
const d = g.debug, save = d.getSave();

// 1) 打怪掉金币：用机枪关自动瞄准打一会儿，金币应真实增加
d.load(0);
let n = 0;
for (; n < 60 * 20 && save.coins === 0; n++) {
  const D = (b) => Math.hypot(b.position.x - d.OX, b.position.y - d.OY);
  const bs = d.S.gun.bs;
  const ts = d.targets().filter((b) => b.g.hp > 0 && b.position.x < 540 && b.position.y > 0).sort((a, b) => D(a) - D(b));
  d.S.gun.hold = ts[0] && (!bs || D(ts[0]) < 220) ? { x: ts[0].position.x, y: ts[0].position.y }
    : bs ? { x: bs.x - 5, y: 880 - 140 } : { x: 400, y: 500 };
  d.tick();
}
assert.ok(save.coins > 0, '击杀虫群应该获得金币');
assert.equal(d.S.coinGain, save.coins, '本局金币累计应等于金币余额');
assert.ok(d.S.tot > 0, '应该有击杀');
console.log(`打怪掉金币：${d.S.tot} 杀 → ${save.coins} 金币`);

// 2) 军械库：金币不足不能买；钱够可以一直买，库存不设上限
save.coins = 1000; save.stock = {}; save.walletAt = Date.now();
d.buyAmmo('sugar');
assert.equal(save.coins, 960); assert.equal(save.stock.sugar, 1);
for (let i = 0; i < 3; i++) d.buyAmmo('sugar');
assert.equal(save.coins, 840); assert.equal(save.stock.sugar, 4);
d.buyAmmo('sugar');
assert.equal(save.stock.sugar, 5, '库存不封顶，第 5 枚应能买进来');
assert.equal(save.coins, 800, '买第 5 枚应扣 40 金币');
save.coins = 10; d.buyAmmo('sugar');
assert.equal(save.stock.sugar, 5, '金币不足时不应再买进来');
assert.equal(save.coins, 10, '金币不足时不应扣钱');
console.log('购买（库存不封顶）+ 金币不足拦截：ok');

// 3) 补给弹自动带入 Boss 关（每关最多带 4 枚）；失败/退出不扣，过关才扣
d.startLevel(9);
assert.equal(d.S.supply.length, 4);
assert.equal(d.S.ammo.length, d.LV[9].ammo.length + 4);
assert.deepEqual(d.S.ammo.slice(-4), ['sugar', 'sugar', 'sugar', 'sugar']);
d.finish(false);
assert.equal(save.stock.sugar, 5, '失败不应扣补给弹');
d.startLevel(9);
assert.equal(d.S.supply.length, 4, '重来时应重新带入同样的补给弹');
d.finish(true);
assert.equal(save.stock.sugar, 1, '过关后应扣除带入的 4 枚补给弹，库存多出来的保留');
assert.equal(d.UI.used, 4);
assert.ok(save.stars[9] > 0, '过关应记录星星');
console.log('补给弹：带入 → 失败不扣 → 过关扣除：ok');

// 4) 钱包云同步：walletAt 新的一份覆盖旧的，旧云存档不能把已花掉的金币带回来
const future = Date.now() + 10000;
g.mergeSave({ coins: 777, stock: { melon: 3 }, walletAt: future });
assert.equal(save.coins, 777); assert.equal(save.stock.melon, 3);
g.mergeSave({ coins: 9999, stock: { sugar: 4 }, walletAt: 1 });
assert.equal(save.coins, 777, '旧钱包不能覆盖新钱包');
assert.equal(save.stock.melon, 3);
g.mergeSave({ coins: 5000, stock: { melon: 4, sugar: 4 }, walletAt: future + 1 });
assert.equal(save.coins, 5000);
assert.equal(Object.values(save.stock).reduce((a, b) => a + b, 0), 8, '库存不封顶，云端多枚库存全部保留');
console.log('钱包合并：ok');

// 5) 界面冒烟 + 在军械库点购买、返回（首页不再有军械库按钮，入口在选关页右上角）
save.stock = {};
d.UI.mode = 'shop'; d.UI.msg = ''; d.UI.msgT = 0;
g.draw();
const before = save.coins, beforeStock = save.stock.sugar || 0;
g.down(450, 210); g.up();                         // 第一张卡（火箭弹）的购买按钮
assert.equal(save.coins, before - 40, '点击购买应扣 40 金币');
assert.equal(save.stock.sugar || 0, beforeStock + 1, '点击购买应增加库存');
g.draw();
g.down(100, 850); g.up();                         // 「返回」
assert.equal(d.UI.mode, 'home', '商店返回应回首页');
console.log('界面冒烟与点击流程：ok');

// 6) 主界面/选关/商店/结算都能画（非原生路径）
for (const mode of ['menu', 'shop', 'about', 'result']) {
  d.UI.mode = mode;
  if (mode === 'shop') { d.UI.msg = ''; d.UI.msgT = 0; }
  assert.doesNotThrow(() => g.draw(), 'draw 模式 ' + mode);
}

// 7) 选关页有手绘背景时的分支也要有军械库入口，并且开始关卡走 startLevel
g.setMenuBg({ width: 941, height: 1672 });
d.UI.mode = 'menu'; g.draw();
g.down(480, 30); g.up();
assert.equal(d.UI.mode, 'shop', '手绘选关页的军械库按钮应可用');
g.draw(); g.down(100, 850); g.up();
assert.equal(d.UI.mode, 'menu');
g.draw(); const hit = d.TREE.vis.find(([n]) => n === 2); assert.ok(hit, '赤霞藤梯上应能看到第 2 关'); g.down(hit[1], hit[2]); g.up();
assert.equal(d.UI.mode, 'play', '手绘选关页点第 2 关应能进入游戏');
console.log('ok');
