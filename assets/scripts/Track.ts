import { game, Game, sys, director, Director } from 'cc';
import { Cloud } from './Cloud';

// ─────────────────────────────────────────────────────────────
//  埋点：看玩家走到哪、卡在哪关、在哪流失、帧率如何。
//  事件表 / 怎么看 / 怎么部署：docs/埋点.md。落到云函数 zwll 的 track 动作 → 集合 zwll_events（和我要上天的 wst_events 同一套格式）。
//  ★埋点坏了不许影响游戏：发不出去就攒着下次发，连错 3 次这一局不再试；浏览器预览里没有 wx，什么都不做。
//  ★只记事件和数值，不记昵称头像等个人信息（openid 由服务端从登录态里取）。
// ─────────────────────────────────────────────────────────────
declare const wx: any;
const KEY = 'zwll-track-v1';
const MAX = 200, BATCH = 40, GAP = 15;

/* eslint-disable @typescript-eslint/no-explicit-any */
type Ev = Record<string, string | number>;

export const Track = {
  on: false,
  q: [] as Ev[],
  n: 0, sid: '', env: '', ver: '',
  t0: 0, ch: 0, sc: 'boot', chT: 0,
  bench: 0,
  fT: 0, fN: 0, fLast: 0, fMax: 0,
  fSum: 0, fCnt: 0, fLow: 999, fSlow: 0, fBad: 0,
  hidden: false, busy: false, fails: 0,

  /** 开机接一次（Game.start 里，createGame 之前） */
  init() {
    if (this.on || !Cloud.on()) return;
    this.on = true;
    this.t0 = Date.now();
    this.sid = this.t0.toString(36) + Math.floor(Math.random() * 1296).toString(36);
    try { const a = wx.getAccountInfoSync().miniProgram; this.env = a.envVersion || ''; this.ver = a.version || ''; } catch { /* 拿不到就空着 */ }
    try { const d = JSON.parse(sys.localStorage.getItem(KEY) || '[]'); if (Array.isArray(d)) this.q = d.slice(0, MAX); } catch { /* 坏档当没有 */ }
    try {
      const i = typeof wx.getDeviceInfo === 'function' ? wx.getDeviceInfo() : wx.getSystemInfoSync();
      this.bench = Number(i.benchmarkLevel) || 0;
    } catch { /* 拿不到就空着 */ }
    this.push('open', { bench: this.bench });
    director.on(Director.EVENT_AFTER_DRAW, this.frame, this);
    game.on(Game.EVENT_HIDE, () => { this.fpsReport(); this.hidden = true; this.push('hide', { dur: this.sec(this.t0) }); this.persist(); void this.flush(); });
    game.on(Game.EVENT_SHOW, () => { this.hidden = false; this.fT = 0; this.push('show'); });
    setTimeout(() => void this.flush(), 2000);   // 晚一点：让读档先把登录做掉
    setInterval(() => void this.flush(), GAP * 1000);
  },

  /** 游戏里调的事件：page / enter / clear / lose / chest / shop_buy / rg_* / act / share */
  event(e: string, d?: Ev) {
    if (!this.on) return;
    if (e === 'page') { this.fpsReport(); const p = String((d && d.p) || ''); this.ch = 0; this.sc = p || 'page'; this.chT = Date.now(); this.push('page', d); return; }
    if (e === 'enter') { this.fpsReport(); this.sc = 'play'; this.ch = Number(d && d.lv) || 0; this.chT = Date.now(); this.push('enter', d); return; }
    if (e === 'clear' || e === 'lose') {
      this.push(e, { ...(d || {}), sec: this.sec(this.chT) });
      this.ch = 0; this.sc = 'result'; this.chT = Date.now();
      void this.flush();
      return;
    }
    this.push(e, d);
    if (e === 'chest' || e === 'rg_over') void this.flush();
  },

  // ── 帧率：每满 1 秒取一个样本，离开这一段时报一条汇总 ──
  frame() {
    const now = Date.now();
    if (this.hidden) { this.fT = 0; this.fLast = 0; return; }
    if (this.fLast) { const d = now - this.fLast; if (d > this.fMax && d < 5000) this.fMax = d; }
    this.fLast = now;
    if (!this.fT) { this.fT = now; this.fN = 0; return; }
    this.fN++;
    const el = now - this.fT;
    if (el < 1000) return;
    const f = this.fN * 1000 / el;
    this.fSum += f; this.fCnt++;
    if (f < this.fLow) this.fLow = f;
    if (f < 30) this.fSlow++;
    if (f < 20) this.fBad++;
    this.fT = now; this.fN = 0;
  },
  fpsReport() {
    if (this.fCnt >= 3) this.push('fps', { fps: Math.round(this.fSum / this.fCnt), low: Math.round(this.fLow), slow: this.fSlow, bad: this.fBad, sec: this.fCnt, ms: this.fMax, bench: this.bench });
    this.fSum = 0; this.fCnt = 0; this.fLow = 999; this.fSlow = 0; this.fBad = 0; this.fMax = 0; this.fT = 0; this.fLast = 0;
  },

  // ── 内部 ──
  sec(from: number): number { return from ? Math.round((Date.now() - from) / 1000) : 0; },
  push(e: string, d?: Ev) {
    if (!this.on || this.q.length >= MAX) return;
    this.q.push({ id: `${this.sid}-${this.n++}`, e, t: Date.now(), ch: this.ch, sc: this.sc, env: this.env, ver: this.ver, ...(d || {}) });
  },
  persist() { try { sys.localStorage.setItem(KEY, JSON.stringify(this.q)); } catch { /* 存不上就算了 */ } },
  async flush(): Promise<void> {
    if (!this.on || this.busy || !this.q.length || this.fails >= 3) return;
    this.busy = true;
    const batch = this.q.slice(0, BATCH);
    try { await Cloud.call({ action: 'track', ev: batch }); this.q.splice(0, batch.length); this.fails = 0; }
    catch (e) { this.fails++; console.warn('[Track] 没发出去，先攒着', e); }
    this.busy = false;
    this.persist();
    if (this.q.length >= BATCH && !this.fails) void this.flush();
  },
};
