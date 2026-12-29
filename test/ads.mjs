// node --experimental-strip-types test/ads.mjs
import assert from 'node:assert/strict';
import { AD_UNITS, WechatAds } from '../assets/scripts/WechatAds.ts';
import { createGame } from '../assets/scripts/GameCore.ts';

const units = { ...AD_UNITS, home: 'home', map: 'map', start: 'start' };
function mockWx() {
  const slots = {}, modals = [], tips = [];
  function create({ adUnitId, style }) {
    const ad = slots[adUnitId] = {
      style, shows: 0, loads: 0,
      show() { this.shows++; return Promise.resolve(); },
      load() { this.loads++; return Promise.resolve(); },
      destroy() { this.destroyed = true; },
    };
    for (const event of ['Close', 'Error', 'Load', 'Resize']) {
      ad['on' + event] = fn => { ad[event] = fn; };
      ad['off' + event] = fn => { assert.equal(ad[event], fn); delete ad[event]; };
    }
    return ad;
  }
  return {
    slots, modals, tips, createCustomAd: create, createInterstitialAd: create, createRewardedVideoAd: create,
    getWindowInfo: () => ({ windowWidth: 360, windowHeight: 640, safeArea: { bottom: 620 } }),
    showModal: options => modals.push(options),
    showToast: ({ title }) => tips.push(title),
    showLoading() { this.loading = true; },
    hideLoading() { this.loading = false; },
  };
}

// 走真实首页、巨藤地图和关卡输入，只替换画布和微信 API。
function canvas() {
  const cv = { width: 540, height: 960 };
  const ctx = new Proxy({
    canvas: cv, measureText: t => ({ width: t.length * 8 }),
    createLinearGradient: () => ({ addColorStop() {} }),
    createRadialGradient: () => ({ addColorStop() {} }),
  }, { get: (obj, key) => obj[key] ?? (() => {}) });
  cv.getContext = () => ctx;
  return cv;
}
globalThis.document = { createElement: canvas };
const wx = mockWx(), ads = new WechatAds(wx, 960, units);
const { map, start } = wx.slots;
let saved;
const g = createGame({
  ads, canvas: canvas(), scale: 1,
  storage: { get: () => null, set: (_, val) => { saved = JSON.parse(val); } },
});
g.setMenuBg(canvas());
const tap = (x, y) => { g.down(x, y); g.up(); g.draw(); };
map.Load(); start.Load();
g.draw(); g.draw();
const banner = wx.slots.home;
assert.equal(banner.shows, 1);
banner.Resize({ width: 320, height: 80 });
assert.equal(banner.style.left, 20);
assert.equal(banner.style.top, Math.ceil((522 + 54 + 40) * 640 / 960));
assert.equal(ads.bannerBottom, Math.ceil((banner.style.top + 80) * 960 / 640));
assert.equal(wx.modals.length, 0);
tap(270, 549);
assert.equal(g.debug.UI.mode, 'about');
assert.ok(banner.destroyed);
assert.equal(ads.bannerBottom, 0);
tap(360, 752);
assert.equal(g.debug.UI.mode, 'home');
const restored = wx.slots.home;
assert.notEqual(restored, banner);
assert.equal(restored.style.top, banner.style.top);
assert.equal(ads.bannerBottom, Math.ceil((restored.style.top + 360 * 7 / 20) * 960 / 640));
tap(270, 470);
assert.equal(g.debug.UI.mode, 'menu');
assert.ok(restored.destroyed);
banner.Resize({ width: 320, height: 100 });
assert.equal(ads.bannerBottom, 0);
const [, x, y] = g.debug.TREE.vis.find(([n]) => n === 1);
tap(x, y);
assert.equal(map.shows, 1);
assert.equal(wx.modals.length, 0, '插屏未关时不能穿透选关');
map.Close(); map.Load(); g.draw();
assert.equal(map.shows, 1);
tap(x, y); tap(x, y);
assert.equal(wx.modals.length, 1);
assert.equal(start.shows, 0);
const decline = wx.modals.shift();
assert.equal(decline.cancelText, '取消');
assert.doesNotMatch(decline.content, /直接开始|直接开局/);
if (!units.coins) assert.doesNotMatch(decline.content, /金币/);
decline.success({ confirm: false });
assert.equal(g.debug.UI.mode, 'menu');
assert.equal(start.shows, 0);
tap(x, y);
wx.modals.shift().success({ confirm: true });
start.Close({ isEnded: false });
assert.equal(g.debug.UI.mode, 'menu');
assert.equal(g.inBattle(), false);
assert.equal(ads.busy, false);
assert.equal(g.debug.getSave().coins, 0);
assert.match(wx.tips.pop(), /看完/);
tap(x, y);
wx.modals.shift().success({ confirm: true });
assert.equal(wx.loading, true);
start.Close({ isEnded: true }); // 上一次关闭事件迟到，当前视频还在加载
assert.equal(g.inBattle(), false);
await Promise.resolve();
assert.equal(wx.loading, false);
assert.equal(start.shows, 2);
assert.equal(g.inBattle(), false, '广告期间不提前创建战斗');
start.Close({ isEnded: true });
const first = g.debug.S;
start.Close({ isEnded: true });
assert.ok(g.inBattle());
assert.equal(g.debug.S, first);
assert.equal(first.coinGain, units.coins);
assert.equal(g.debug.getSave().coins, units.coins);
if (units.coins) assert.equal(saved.coins, units.coins);
g.draw();

// 结算页重试、下一关、无尽模式均需要完整看完，失败后可重试。
g.debug.finish(false);
g.draw();
assert.equal(g.debug.UI.mode, 'result');
start.Load();
g.debug.startLevel(1);
wx.modals.shift().success({ confirm: true });
start.Close();
assert.equal(g.debug.S, first);
assert.equal(g.debug.UI.mode, 'result');
start.Load();
g.debug.startLevel(2);
wx.modals.shift().success({ confirm: false });
assert.equal(g.debug.S, first);
assert.equal(start.shows, 3);
start.Load();
const show = start.show;
start.show = () => Promise.reject(new Error('no fill'));
g.debug.rgStart();
wx.modals.shift().success({ confirm: true });
await Promise.resolve();
assert.equal(g.debug.S, first);
assert.equal(ads.busy, false);
assert.equal(g.debug.getSave().coins, units.coins);
assert.match(wx.tips.pop(), /重试/);
start.show = show;
const load = start.load;
start.load = () => Promise.reject(new Error('offline'));
g.debug.rgStart();
wx.modals.shift().success({ confirm: true });
await Promise.resolve();
assert.equal(wx.loading, false);
assert.equal(ads.busy, false);
assert.equal(g.debug.S, first);
start.load = load;
start.Load();
g.debug.rgStart();
wx.modals.shift().success({ confirm: true });
start.Close({ isEnded: true });
assert.ok(g.debug.S.rogue);
start.Load();
g.debug.rgPick(g.debug.rgOffer()[0]);
assert.equal(wx.modals.length, 0, '无尽模式换波不触发广告');
g.debug.startLevel(3);
const stale = wx.modals.shift();
ads.destroy();
stale.success({ confirm: true });
assert.ok(g.debug.S.rogue);
assert.ok(map.destroyed);
assert.equal(start.Close, undefined);

// 已配置广告位时，旧版微信、弹窗失败和请求超时都不能绕过观看要求。
const old = new WechatAds({}, 960, units);
let entered = 0;
const begin = () => { entered++; };
old.beforeStart(begin);
assert.equal(entered, 0);
old.destroy();
const slow = mockWx(), gate = new WechatAds(slow, 960, units);
gate.beforeStart(begin);
slow.modals.shift().fail();
assert.equal(gate.busy, false);
const realTimeout = globalThis.setTimeout;
let timedOut, resolveLoad;
try {
  globalThis.setTimeout = fn => { timedOut = fn; };
  slow.slots.start.load = () => new Promise(resolve => { resolveLoad = resolve; });
  gate.beforeStart(begin);
  slow.modals.shift().success({ confirm: true });
  timedOut();
  resolveLoad();
  await Promise.resolve();
  assert.equal(slow.slots.start.shows, 0);
  assert.equal(slow.loading, false);
  slow.slots.start.Load();
  slow.slots.start.show = () => new Promise(() => {});
  gate.beforeStart(begin);
  slow.modals.shift().success({ confirm: true });
  timedOut();
  slow.slots.start.Close({ isEnded: true });
  assert.equal(gate.busy, false);
  assert.equal(entered, 0);
} finally {
  globalThis.setTimeout = realTimeout;
  gate.destroy();
}
console.log('首页横幅、地图插屏、完整观看开局、取消、失败、重试和超时通过');
