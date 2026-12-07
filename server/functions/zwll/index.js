// 云函数 zwll —— 植物来了的存档。照我要上天的 wst 抄的,和它并列部署在人生清单环境 renshengqingdan-d9fc03opf3bac6ba。
//   POST /zwll/login { code }        wx.login 的 code → jscode2session → openid → 签 JWT(不过期)
//   POST /zwll/call  { action, ... } 带 Authorization: Bearer <token>
//     load          → { save }   自己那条存档(没有 = null)
//     save { save } → {}         整条覆盖
//   一人一条:文档 _id 就是 openid。环境变量:WX_APPID / WX_APPSECRET / JWT_SECRET
const https = require('https');
const { createHmac, timingSafeEqual } = require('crypto');
const cloudbase = require('@cloudbase/node-sdk');

const { WX_APPID, WX_APPSECRET, JWT_SECRET } = process.env;
const db = cloudbase.init({ env: cloudbase.SYMBOL_CURRENT_ENV }).database();
const SAVES = 'zwll_saves', MAX_SAVE = 16 * 1024;

const b64url = (b) => Buffer.from(b).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const hmac = (data) => b64url(createHmac('sha256', JWT_SECRET).update(data).digest());
function sign(sub) {
  const data = `${b64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }))}.${b64url(JSON.stringify({ sub, iat: Math.floor(Date.now() / 1000) }))}`;
  return `${data}.${hmac(data)}`;
}
function verify(token) {
  const [h, p, s] = String(token || '').split('.');
  if (!s) return null;
  const want = hmac(`${h}.${p}`);
  if (s.length !== want.length || !timingSafeEqual(Buffer.from(s), Buffer.from(want))) return null;
  try { return JSON.parse(Buffer.from(p.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8')).sub || null; } catch (e) { return null; }
}

const reply = (statusCode, data) => ({ statusCode, headers: { 'content-type': 'application/json; charset=utf-8' }, body: JSON.stringify(data), isBase64Encoded: false });
const getJson = (url) => new Promise((resolve, reject) => {
  https.get(url, (res) => { let buf = ''; res.on('data', (c) => { buf += c; }); res.on('end', () => { try { resolve(JSON.parse(buf)); } catch (e) { reject(e); } }); }).on('error', reject);
});
function parseBody(event) {
  if (!event.body) return {};
  try { return JSON.parse(event.isBase64Encoded ? Buffer.from(event.body, 'base64').toString('utf8') : event.body) || {}; } catch (e) { return {}; }
}

let ensured = null;
const ensure = () => ensured || (ensured = db.createCollection(SAVES).catch(() => {}));

async function handle(body, openid) {
  switch (body.action) {
    case 'load': {
      const r = await db.collection(SAVES).doc(openid).get();
      const d = Array.isArray(r.data) ? r.data[0] : r.data;
      if (!d) return { ok: true, save: null };
      delete d._id;
      return { ok: true, save: d };
    }
    case 'save': {
      const s = body.save;
      if (!s || typeof s !== 'object' || Array.isArray(s)) return { ok: false, msg: 'bad save' };
      if (JSON.stringify(s).length > MAX_SAVE) return { ok: false, msg: 'save too large' };
      delete s._id;
      await db.collection(SAVES).doc(openid).set(s);
      return { ok: true };
    }
    default:
      return { ok: false, msg: 'unknown action' };
  }
}

exports.main = async (event) => {
  if (!JWT_SECRET || !WX_APPSECRET) return reply(500, { ok: false, msg: '服务未配置密钥' });
  if (String(event.httpMethod || '').toUpperCase() !== 'POST') return reply(405, { ok: false, msg: 'method not allowed' });
  const path = String(event.path || '').split('?')[0].replace(/\/+$/, '');
  const body = parseBody(event);

  if (path.endsWith('/login')) {
    if (!body.code) return reply(400, { ok: false, msg: '缺少 code' });
    const r = await getJson(`https://api.weixin.qq.com/sns/jscode2session?appid=${WX_APPID}&secret=${WX_APPSECRET}&js_code=${encodeURIComponent(body.code)}&grant_type=authorization_code`).catch(() => null);
    if (!r || !r.openid) return reply(401, { ok: false, msg: '登录失败', errcode: r && r.errcode });
    return reply(200, { ok: true, token: sign(r.openid) });
  }

  if (path.endsWith('/call')) {
    const h = event.headers || {};
    const openid = verify(String(h.authorization || h.Authorization || '').replace(/^Bearer\s+/i, ''));
    if (!openid) return reply(401, { ok: false, msg: 'unauthorized' });
    await ensure();
    try { return reply(200, await handle(body, openid)); }
    catch (e) { console.error('[zwll]', body.action, e); return reply(500, { ok: false, msg: String((e && e.message) || e) }); }
  }

  return reply(404, { ok: false, msg: 'not found' });
};
