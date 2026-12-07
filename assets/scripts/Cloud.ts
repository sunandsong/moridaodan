import { sys } from 'cc';

// ─────────────────────────────────────────────────────────────
//  云存档：和我要上天同一台后端（人生清单环境），云函数 zwll，源码在 server/functions/zwll/。
//  wx.login 换 JWT 认身份，wx.request 调。照我要上天的 Api.ts 抄的：主域名发不出去才退备用域名。
//  ★小游戏后台「服务器域名 → request 合法域名」要加 https://api.51rensheng.com（备用那个也加上），不然真机请求被拦。
//  ★浏览器预览没有 wx：on() = false，只走本地存档。
// ─────────────────────────────────────────────────────────────
const BASES = ['https://api.51rensheng.com/zwll', 'https://renshengqingdan-d9fc03opf3bac6ba-1478597699.ap-shanghai.app.tcloudbase.com/zwll'];
let base = 0;
const TOKEN_KEY = 'zwll-token';

/* eslint-disable @typescript-eslint/no-explicit-any */
type Res = { statusCode: number; data: any };
const wxApi = (): any => { const wx = (globalThis as any).wx; return wx?.request && wx?.login ? wx : null; };

export const Cloud = {
  token: '',

  on(): boolean { return !!wxApi(); },

  /** 调后端：没 token 先登录；401（token 失效）重登一次。失败 throw */
  async call(body: Record<string, unknown>): Promise<any> {
    for (let i = 0; i < 2; i++) {
      const token = await this.ensureToken();
      const res = await this.post('/call', body, token);
      if (res.statusCode === 401 && i === 0) { this.dropToken(); continue; }
      if (res.statusCode !== 200 || !res.data?.ok) throw new Error(`[zwll] ${body.action} ${res.statusCode} ${res.data?.msg ?? ''}`);
      return res.data;
    }
  },

  async ensureToken(): Promise<string> {
    if (!this.token) { try { this.token = sys.localStorage.getItem(TOKEN_KEY) || ''; } catch { /* 读不到就重登 */ } }
    if (this.token) return this.token;
    const wx = wxApi();
    const code = await new Promise<string>((ok, fail) => wx.login({ success: (r: any) => ok(r.code), fail }));
    const res = await this.post('/login', { code });
    if (res.statusCode !== 200 || !res.data?.token) throw new Error(`[zwll] 登录失败 ${res.statusCode} ${res.data?.errcode ?? ''}`);
    this.token = res.data.token;
    try { sys.localStorage.setItem(TOKEN_KEY, this.token); } catch { /* 存不上下次再登 */ }
    return this.token;
  },
  dropToken() { this.token = ''; try { sys.localStorage.removeItem(TOKEN_KEY); } catch { /* 无所谓 */ } },
  async post(path: string, data: unknown, token?: string): Promise<Res> {
    const from = base;
    try { return await this.send(BASES[from], path, data, token); }
    catch (e) {
      if (from + 1 >= BASES.length) throw e;
      console.warn('[zwll] 主域名请求失败，换备用域名', e);
      const res = await this.send(BASES[from + 1], path, data, token);
      base = from + 1;
      return res;
    }
  },
  send(url: string, path: string, data: unknown, token?: string): Promise<Res> {
    return new Promise((ok, fail) => wxApi().request({
      url: url + path, method: 'POST', data, timeout: 10000,
      header: token ? { Authorization: 'Bearer ' + token } : {},
      success: ok, fail,
    }));
  },
};
