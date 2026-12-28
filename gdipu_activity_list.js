/*
 * 青龙订阅「自动添加任务」元数据（仅注释，供订阅同步解析）
 * new Env('查看活动列表')
 * name: 查看活动列表
 * cron: 0 8 * * *
 */
/**
 * gdipu_activity_list.js —— 广轻智慧校园 · 活动列表查询（找 wid + 看报名时间）
 * ==================================================================
 * 单文件零依赖，只用 Node 内置 crypto
 *
 * 用法：
 *   node gdipu_activity_list.js                     列出【未来 30 天所有活动】，带报名开始/结束时间
 *   node gdipu_activity_list.js 招聘                 按关键词过滤（活动名 + 发起单位）
 *   node gdipu_activity_list.js --enroll             报名时间单独成表（最常用的查报名用）
 *   node gdipu_activity_list.js --open               只看【此刻正在报名】的
 *   node gdipu_activity_list.js --upcoming=3         只看【3 天内】要开报的（默认 up 里程碑）
 *   node gdipu_activity_list.js --from=2026-10-20 --to=2026-10-27    自定义活动日期范围
 *   node gdipu_activity_list.js --days=60            从今天起查多少天（默认 30）
 *   node gdipu_activity_list.js --sort=enroll        按报名开始时间排序（默认按活动开始时间）
 *   node gdipu_activity_list.js --json               输出 JSON
 *   node gdipu_activity_list.js --capture=<文件>      离线：直接从抓包/导出的响应文件里解码出报名时间
 *                                          （支持 request.txt 抓包、decrypted_response.json、纯 hex 密文行）
 *   node gdipu_activity_list.js --stale              兼容模式：直接用旧接口 queryActivityInfoByPage
 *   node gdipu_activity_list.js --debug              打印接口原始字段 + 每次请求的 body（排查用）
 *   node gdipu_activity_list.js --limit=200          最多显示多少条（默认 100）
 *
 * 账号来源（按优先级）：
 *   环境变量 GDIPU_TOKEN                    直接给 JWT（最快）
 *   环境变量 GDIPU_USER / GDIPU_PASS         自动登录（只在本次运行内有效，不会写入 token.txt）
 *   同目录 token.txt                       读取里面的 JWT
 *
 * ---------------------------------------------------------------
 * ★ 报名时间来自哪里（由抓包响应反解确认）
 *
 *   接口 A（主用）：POST /api/student/activity/queryActivityByPage
 *     body: {"procStatus":"SPTG","qryIsApp":"Y","qryEnrollCreateSelf":"N",
 *            "pageIndex":1,"pageSize":50,
 *            "selectStartTime":"2026-10-20","selectEndTime":"2026-10-20"}
 *     → 返回的每个活动都直接带：
 *         enrollStartTime / enrollEndTime     ★ 报名开始 / 截止时间（报名截止最多到 23:30）
 *         limitDesc ("54/56") / numberMaxLimit 名额
 *         activityState(1/4/5) + activityStateDesc
 *         activityAddr / hostOrgName / createUserName / college / xqName ...
 *     注意：报名开始时间常常比活动开始时间「早一天」，不能拿活动时间推算。
 *
 *   接口 B（旧，作回退）：POST /api/student/activity/queryActivityInfoByPage
 *     body: {"pageIndex","pageSize","activityState","queryType":"4"}
 *     → 只有 seminarName / startTime / endTime / countNum，**没有报名时间**。
 *     它 service 层还会忽略关键词与时间段条件（只有 activityState/queryType 生效）。
 *
 *   实测：同一个 JWT 下 A 有时返回 {"code":"1001","没有登录请登录！"}（网关鉴权口径
 *   比 B 严），所以脚本会 A 失败自动回退 B，并在输出里标明「报名时间不可用（回退接口）」。
 *   要 100% 稳定拿到报名时间，用 GDIPU_USER + GDIPU_PASS 走完整登录会话，或直接解码抓包。
 *   → 请搭配 --capture=<抓包> 使用，可 100% 取到 enrollStartTime / enrollEndTime：
 *       node gdipu_activity_list.js --capture="<抓包或响应文件>" --enroll
 *       抓包文件里出现的 JWT 会自动被用来派生 SM4 密钥，不必和 token.txt 一致。
 * ==================================================================
 */
'use strict';
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

// ================= 加解密核心（与 gdipu_activity_enroll.js 一致）=================
const APP_KEY = 'zhxy-pc';
const DEF_TOKEN = 'U2FsdGVkX18onKMrOWONQ935AYq/siNMc1CNzjZ4OpSX';
const MARK = '38cb2aea642abe8b';
const BASE = 'https://zhxygateway.gdipu.edu.cn';

const md5hex = s => crypto.createHash('md5').update(s, 'utf8').digest('hex');
const md5upper = s => md5hex(s).toUpperCase();

function desEncrypt(plain, key8) {
  const k24 = Buffer.concat([key8, key8, key8]);
  const ci = crypto.createCipheriv('des-ede3-ecb', k24, null);
  ci.setAutoPadding(true);
  return Buffer.concat([ci.update(Buffer.from(plain, 'utf8')), ci.final()]);
}
function desDecrypt(ct, key8) {
  const k24 = Buffer.concat([key8, key8, key8]);
  const di = crypto.createDecipheriv('des-ede3-ecb', k24, null);
  di.setAutoPadding(true);
  return Buffer.concat([di.update(ct), di.final()]).toString('utf8');
}
function sm4Encrypt(text, keyHex) {
  const ci = crypto.createCipheriv('sm4-ecb', Buffer.from(keyHex, 'hex'), null);
  ci.setAutoPadding(true);
  return Buffer.concat([ci.update(Buffer.from(text, 'utf8')), ci.final()]).toString('hex');
}
function sm4Decrypt(hex, keyHex) {
  const di = crypto.createDecipheriv('sm4-ecb', Buffer.from(keyHex, 'hex'), null);
  di.setAutoPadding(true);
  return Buffer.concat([di.update(Buffer.from(hex, 'hex')), di.final()]).toString('utf8');
}
function aesEncryptB64(text, keyStr) {
  const key = Buffer.from(md5hex(keyStr), 'utf8');
  const ci = crypto.createCipheriv('aes-256-ecb', key, null);
  ci.setAutoPadding(true);
  return Buffer.concat([ci.update(Buffer.from(text, 'utf8')), ci.final()]).toString('base64');
}
function deriveSm4Key(token) {
  const seed = token.split('.')[1] || token.substring(0, 8);
  return md5hex(seed).substring(8, 24)
    .split('').map(ch => ch.charCodeAt(0).toString(16).padStart(2, '0')).join('');
}
function encryptBody(plain, token) {
  const json = typeof plain === 'string' ? plain : JSON.stringify(plain);
  const ct = sm4Encrypt(json, deriveSm4Key(token || DEF_TOKEN));
  return ct.charAt(0) + MARK + ct.slice(1);
}
function decryptBody(hex, token) {
  const p = hex.indexOf(MARK);
  const ct = p >= 0 ? hex.substring(0, p) + hex.substring(p + MARK.length) : hex;
  return sm4Decrypt(ct, deriveSm4Key(token || DEF_TOKEN));
}
const nonce = () => crypto.randomBytes(16).toString('hex');
const sign = (bodyHex, ts, n) => md5upper(`${APP_KEY}${DEF_TOKEN}${bodyHex}${ts}${DEF_TOKEN}${APP_KEY}${n}`);
const requestMode = (ts, token) => aesEncryptB64('Y#' + ts, token || DEF_TOKEN);
const pwKey = ts => Buffer.from(`${APP_KEY}${ts}${ts}${APP_KEY}`.substring(0, 8), 'utf8');
const encryptPassword = (pw, ts) => desEncrypt(pw, pwKey(ts)).toString('base64');
function parseResponse(json, token) {
  if (!json || json.isDataEncode !== 'Y') return json;
  const s = decryptBody(json.data, token);
  const t = String(s).trim();
  try {
    if (t.startsWith('{') || t.startsWith('[')) { json.data = JSON.parse(t); return json; }
    if (t === 'true' || t === 'false') { json.data = t === 'true'; return json; }
    if (t !== '' && !isNaN(t)) { json.data = Number(t); return json; }
  } catch { /* ignore */ }
  json.data = s;
  return json;
}

// ================= HTTP =================
const DEBUG = process.argv.includes('--debug');
let jar = {};
const cookieHeader = () => Object.entries(jar).map(([k, v]) => `${k}=${v}`).join('; ');
function absorb(res) {
  const raw = res.headers.getSetCookie ? res.headers.getSetCookie() : [];
  for (const c of raw) { const [kv] = c.split(';'); const i = kv.indexOf('='); if (i > 0) jar[kv.slice(0, i).trim()] = kv.slice(i + 1).trim(); }
}
async function rawPost(urlPath, bodyHex, token, menuAddress) {
  const ts = Date.now();
  const n = nonce();
  const headers = {
    'Content-Type': 'application/json;charset=utf-8',
    'accessSource': 'zhyc-h5', 'menuAddress': menuAddress, 'AppKey': APP_KEY,
    'TimeStamp': String(ts), 'X-Real-Timestamp': String(ts), 'Nonce': n,
    'Sign': sign(bodyHex, ts, n), 'Request-Mode': requestMode(ts, token),
    'Authorization': token,
    'Accept': 'application/json, text/plain, */*', 'Accept-Language': 'zh-CN',
    'Origin': 'https://h5.gdipu.edu.cn', 'Referer': 'https://h5.gdipu.edu.cn/',
  };
  if (cookieHeader()) headers['Cookie'] = cookieHeader();
  if (DEBUG) console.log(`[debug] POST ${urlPath} menu=${menuAddress}\n[debug]   body=${decryptBodyOrEmpty(bodyHex, token)}`);
  const res = await fetch(BASE + urlPath, { method: 'POST', headers, body: bodyHex });
  absorb(res);
  const text = await res.text();
  let json; try { json = JSON.parse(text); } catch { return { code: '-1', message: '非JSON:' + text.substring(0, 80) }; }
  return (json.code === '0' && json.isDataEncode === 'Y') ? parseResponse(json, token) : json;
}
function decryptBodyOrEmpty(hex, token) { try { return decryptBody(hex, token); } catch { return '(密文)'; } }
const api = (p, payload, token, menu) =>
  rawPost(p, payload ? encryptBody(payload, token) : '', token || DEF_TOKEN, menu || '/study/SchoolActivityList');

async function login(user, pass, device = crypto.randomBytes(8).toString('hex')) {
  const ts = Date.now();
  const bodyHex = encryptBody({
    userName: user, passWord: encryptPassword(pass, ts),
    smsCode: '', passWordType: '1', appVersion: '1.3.45', deviceNo: device,
  }, DEF_TOKEN);
  const j = await rawPost('/userApi/login', bodyHex, DEF_TOKEN, '/study/SchoolActivityList');
  if (j.code !== '0') throw new Error('登录失败: ' + j.message);
  return { token: j.data.token, userId: JSON.parse(Buffer.from(j.data.token.split('.')[1], 'base64').toString()).sub };
}

// ================= 时间工具 =================
const pad = n => String(n).padStart(2, '0');
/** 服务器时间字符串（"2026-10-13 18:50:00"）→ epoch（服务器是 UTC+8） */
const parseSrv = s => (!s ? NaN : Date.parse(String(s).trim().replace(' ', 'T') + '+08:00'));
const fmtSpan = (a, b) => (!a || !b) ? '' : `${a} ~ ${b}`;
const dayOf = s => String(s || '').substring(0, 10);
const hm = s => String(s || '').substring(11, 16);
const today = (offsetDays = 0) => {
  const d = new Date(Date.now() + 8 * 3600e3 + offsetDays * 86400e3);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
};
const dayDiff = dateStr => (!dateStr ? NaN
  : Math.round((Date.parse(dayOf(dateStr) + 'T00:00:00+08:00') - Date.parse(today() + 'T00:00:00+08:00')) / 86400e3));

// ================= 接口 A：queryActivityByPage（带报名时间）=================
/** 一次按日期区间拉全量；逐天查更稳（抓包就是单日），这里按天循环 */
async function fetchByDateRange(token, from, to, maxPages = 20, pageSize = 50) {
  const out = [];
  let totalAll = 0, failed = 0, firstError = '';
  const end = Date.parse(to + 'T00:00:00+08:00');
  for (let cur = Date.parse(from + 'T00:00:00+08:00'); cur <= end; cur += 86400e3) {
    const day = new Date(cur + 8 * 3600e3).toISOString().slice(0, 10);
    for (let p = 1; p <= maxPages; p++) {
      const body = {
        procStatus: 'SPTG', qryIsApp: 'Y', qryEnrollCreateSelf: 'N',
        pageIndex: p, pageSize,
        selectStartTime: day, selectEndTime: day,
      };
      const r = await api('/api/student/activity/queryActivityByPage', body, token, '/student/StuActivityDetail');
      if (r.code !== '0') { failed++; if (!firstError) firstError = `${r.code} ${r.message}`; break; }
      const rows = Array.isArray(r.data) ? r.data : [];
      totalAll = Math.max(totalAll, Number(r.totalSize) || 0);
      out.push(...rows);
      if (rows.length < pageSize) break;
      await new Promise(x => setTimeout(x, 100));
    }
    await new Promise(x => setTimeout(x, 80));
  }
  return { rows: out, failed, firstError };
}

// ================= 接口 B：queryActivityInfoByPage（旧，无报名时间）=================
const STATE_NAME = { '': '全部', '1': '未开始', '4': '进行中', '5': '已结束' };
async function fetchLegacy(token, state, maxPages = 30, pageSize = 50, queryType = '4') {
  const out = [];
  let total = null;
  for (let p = 1; p <= maxPages; p++) {
    const r = await api('/api/student/activity/queryActivityInfoByPage',
      { pageIndex: p, pageSize, activityState: state, queryType }, token);
    if (r.code !== '0') throw new Error('拉列表失败: ' + r.message);
    const rows = Array.isArray(r.data) ? r.data : [];
    if (total == null) total = Number(r.totalSize) || 0;
    out.push(...rows);
    if (rows.length < pageSize) break;
    await new Promise(x => setTimeout(x, 120));
  }
  return { rows: out, total };
}

// ================= 报名状态 =================
/**
 * 只用真实字段 enrollStartTime / enrollEndTime 判定，不再从活动时间推算。
 * 返回 { open, label, leftMs }
 */
function enrollStatus(a, nowMs) {
  const t0 = parseSrv(a.enrollStartTime), t1 = parseSrv(a.enrollEndTime);
  if (!Number.isFinite(t0) && !Number.isFinite(t1)) return { open: false, label: '—', leftMs: NaN };
  if (Number.isFinite(t0) && nowMs < t0) return { open: false, label: '未开报', leftMs: t0 - nowMs };
  if (Number.isFinite(t1)) {
    if (nowMs > t1) return { open: false, label: '已截止', leftMs: 0 };
    return { open: true, label: '报名中', leftMs: t1 - nowMs };
  }
  return { open: true, label: '报名中', leftMs: NaN };
}
/** 兜底推断（仅当接口 B 回退、完全拿不到报名字段时用于 --open） */
function isLikelyOpen(a, nowMs) {
  const st = a.activityState || '';
  if (st === '4') return true;
  if (st === '1' || st === '5') return false;
  const t1 = parseSrv(a.endTime);
  return Number.isFinite(t1) && nowMs <= t1;
}

/**
 * ★ 精确报名时间离线解码：直接从抓包/导出的 queryActivityByPage 原始响应里取。
 * 支持三种输入：
 *   1) 抓包里 {"code":"0","data":"<hex>","isDataEncode":"Y"} 的原始响应 JSON 行
 *   2) 已解密的 JSON 数组（decrypt_traffic.js 输出的 decrypted_response.json）
 *   3) 上面任意一种的 .txt 整个文件（自动找第一个 {"code": 开头的行）
 * 密文用「文件里出现的 JWT」派生 SM4 密钥解：抓包用的会话常常不是你现在的
 * token.txt，所以先取文件自己的 Authorization，再试传入 token，最后 DEF_TOKEN。
 */
function decodeCaptureFile(file, token) {
  const raw = fs.readFileSync(file, "utf8");
  const lines = raw.split(/\r?\n/);
  const jwts = [];
  for (const l of lines) {
    const m = l.match(/eyJ[A-Za-z0-9_-]+\.eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/);
    if (m && !jwts.includes(m[0])) jwts.push(m[0]);
  }
  if (token && !jwts.includes(token)) jwts.push(token);
  const keys = [...jwts, DEF_TOKEN];
  const jsonLine = lines.find(l => l.trim().startsWith('{"code"'));
  let obj = null;
  try { obj = JSON.parse(jsonLine ? jsonLine.trim() : raw); } catch { obj = null; }
  if (Array.isArray(obj)) return { rows: obj, note: `直接读取已解密 JSON（${obj.length} 条）` };
  if (obj && typeof obj === "object") {
    if (Array.isArray(obj.data)) return { rows: obj.data, note: `读取明文 data 数组（${obj.data.length} 条）` };
    if (Array.isArray(obj.rows)) return { rows: obj.rows, note: `读取 rows（${obj.rows.length} 条）` };
    if (obj.isDataEncode === "Y" && typeof obj.data === "string") {
      for (const k of keys) {
        try {
          const rows = JSON.parse(decryptBody(obj.data, k));
          const who = k === DEF_TOKEN ? "DEF_TOKEN" : (k === token ? "当前 JWT" : "文件里的 JWT");
          return { rows, note: `解密响应密文（${rows.length} 条，密钥来源：${who}）` };
        } catch { /* 换下一个密钥 */ }
      }
      throw new Error("响应密文解不开：抓包时要把当时的 Authorization 头一起抓下来");
    }
  }
  const hexLine = lines.map(l => l.trim()).find(l => /^[0-9a-fA-F]{64,}$/.test(l));
  if (hexLine) {
    for (const k of keys) {
      try { return { rows: JSON.parse(decryptBody(hexLine, k)), note: "解密 hex 密文行" }; } catch { /* next */ }
    }
    throw new Error("hex 密文行解不开");
  }
  throw new Error("文件里找不到可解析的响应（需要 queryActivityByPage 的响应 JSON 或密文）");
}
const humanLeft = ms => {
  if (!Number.isFinite(ms) || ms <= 0) return '';
  const d = Math.floor(ms / 86400e3), h = Math.floor((ms % 86400e3) / 3600e3), m = Math.floor((ms % 3600e3) / 60e3);
  if (d > 0) return `${d}天${h}小时`;
  if (h > 0) return `${h}小时${m}分`;
  return `${m}分钟`;
};
const cntOf = a => a.limitDesc || (a.numberMaxLimit != null && a.countNum != null ? `${a.countNum}/${a.numberMaxLimit}` : (a.countNum != null ? `${a.countNum}人` : ''));
const nameOf = a => a.activityName || a.seminarName || '(无名称)';
const stateOf = a => a.activityStateDesc || STATE_NAME[a.activityState] || '';

// ================= 主流程 =================
(async () => {
  const args = process.argv.slice(2);
  const has = f => args.includes(f);
  const val = (f, d) => { const a = args.find(x => x.startsWith(`--${f}=`)); return a ? a.split('=').slice(1).join('=') : d; };
  const opt = {
    json: has('--json'),
    enrollTable: has('--enroll'),
    openOnly: has('--open'),
    stale: has('--stale'),
    limit: Number(val('limit', '100')) || 100,
    pages: Number(val('pages', '20')) || 20,
    queryType: val('queryType', '4'),
    capture: val('capture', ''),           // 从抓包/导出的响应文件里读（离线，免接口）
    sort: val('sort', 'start'),            // start | enroll | end | name
    upcoming: val('upcoming', ''),         // 只看 N 天内开报的
    from: val('from', today(0)),
    to: val('to', today(Number(val('days', '30')) || 30)),
    keyword: args.filter(a => !a.startsWith('--')).join(' ').trim(),
  };

  // ---- 取 token ----
  let token = (process.env.GDIPU_TOKEN || '').trim(), userId = '';
  const tf = path.join(__dirname, 'token.txt');
  if (!token && fs.existsSync(tf)) { token = fs.readFileSync(tf, 'utf8').trim(); }
  if (token) {
    try {
      const p = JSON.parse(Buffer.from(token.split('.')[1], 'base64').toString());
      userId = p.sub;
      console.log(`使用已有 JWT（userId=${userId}，过期 ${new Date(p.exp * 1000).toLocaleString('zh-CN')}）`);
    } catch { console.log('使用已有 JWT'); }
  } else {
    const u = (process.env.GDIPU_USER || '').trim(), p = (process.env.GDIPU_PASS || '').trim();
    if (!u || !p) { console.error('请设置 GDIPU_TOKEN，或 GDIPU_USER + GDIPU_PASS'); process.exit(1); }
    try { jar = {}; await fetch(BASE + '/', { redirect: 'manual' }).then(absorb); } catch {}
    const r = await login(u, p);
    token = r.token; userId = r.userId;
    console.log(`登录成功（userId=${userId}）`);
  }

  const nowMs = Date.now();
  let list = [], sourceBanner = '';

  // ---- 离线：直接解码抓包文件 ----
  if (opt.capture) {
    const { rows, note } = decodeCaptureFile(opt.capture, token);
    list = rows;
    sourceBanner = `抓包文件 ${path.basename(opt.capture)} · ${note}`;
    console.log(`  ✅ ${sourceBanner}`);
    if (!list.length) { console.log('文件里没有活动记录。'); return; }
  }

  // ---- 主：接口 A ----
  if (!list.length && !opt.stale) {
    console.log(`查询活动日期 ${opt.from} ~ ${opt.to}（接口 queryActivityByPage，含报名时间）`);
    const { rows, failed, firstError } = await fetchByDateRange(token, opt.from, opt.to, opt.pages);
    if (rows.length) {
      list = rows; sourceBanner = 'queryActivityByPage（含报名时间）';
      console.log(`  ✅ 拿到 ${rows.length} 个活动（带 enrollStartTime/enrollEndTime）`);
    } else {
      console.log(`  ⚠️ 接口 A 没拿到数据${failed ? '（' + firstError + '）' : ''} → 回退旧接口；`);
      console.log('     想离线看抓包里的报名时间：node gdipu_activity_list.js --capture=<抓包或响应文件> --enroll');
    }
  }

  // ---- 回退：接口 B ----
  if (!list.length) {
    sourceBanner = '旧接口 queryActivityInfoByPage（无报名时间）';
    for (const s of ['1', '4']) {
      const { rows, total } = await fetchLegacy(token, s, 30, 50, opt.queryType);
      const more = total && total > rows.length ? `（共 ${total} 条，取到 ${rows.length}，用 --pages= 加大）` : '';
      console.log(`  ${STATE_NAME[s]}: ${rows.length} 条${more}`);
      list.push(...rows.map(a => ({ ...a, activityState: s, activityStateDesc: STATE_NAME[s] })));
    }
    console.log('  ⚠️ 当前用的是旧接口：它没有报名时间字段，报名时间列会显示 —');
  }

  const hasEnroll = list.some(a => a.enrollStartTime || a.enrollEndTime);

  // ---- 去重 ----
  const seen = new Set();
  list = list.filter(a => (seen.has(a.wid) ? false : (seen.add(a.wid), true)));

  // ---- 关键词 ----
  if (opt.keyword) list = list.filter(a => `${nameOf(a)} ${a.createUserName || ''} ${a.hostOrgName || ''} ${a.activityAddr || a.addressName || ''}`.includes(opt.keyword));

  // ---- 报名筛选 ----
  if (opt.openOnly) list = list.filter(a => hasEnroll ? enrollStatus(a, nowMs).open : isLikelyOpen(a, nowMs));
  if (opt.upcoming) {
    const n = Number(opt.upcoming);
    list = list.filter(a => {
      const t0 = parseSrv(a.enrollStartTime);
      return Number.isFinite(t0) && t0 >= nowMs && (t0 - nowMs) <= n * 86400e3;
    });
  }

  // ---- 排序 ----
  const keyMap = { start: 'startTime', end: 'endTime', enroll: 'enrollStartTime' };
  const key = keyMap[opt.sort];
  if (key) list.sort((x, y) => (parseSrv(x[key]) || Infinity) - (parseSrv(y[key]) || Infinity));
  else list.sort((x, y) => String(nameOf(x)).localeCompare(String(nameOf(y)), 'zh'));

  if (opt.json) { console.log(JSON.stringify({ source: sourceBanner, rows: list }, null, 2)); return; }

  if (DEBUG && list[0]) console.log('\n[debug] 字段：' + Object.keys(list[0]).join(', '));

  const shown = list.slice(0, opt.limit);
  console.log('\n' + '='.repeat(110));
  console.log(`共 ${list.length} 个活动${opt.keyword ? `（关键词「${opt.keyword}」）` : ''}${opt.openOnly ? '（仅报名中）' : ''}${opt.upcoming ? `（${opt.upcoming} 天内开报）` : ''}  数据源=${sourceBanner}`);
  console.log('='.repeat(110));
  if (!list.length) { console.log('没有匹配的活动。可加大 --days= 或试 --sort=enroll。'); return; }

  // ---- 报名时间表 ----
  if (opt.enrollTable) {
    const W = 40;
    console.log(`${'报名开始 / 报名截止'.padEnd(W)} ${'状态'.padEnd(18)} ${'活动时间'.padEnd(40)} ${'名额'.padEnd(9)} 活动名`);
    console.log('-'.repeat(150));
    for (const a of shown) {
      const rs = enrollStatus(a, nowMs);
      const win = (a.enrollStartTime || a.enrollEndTime) ? fmtSpan(a.enrollStartTime, a.enrollEndTime) : '— 无报名时间字段 —';
      const tail = rs.open ? `剩 ${humanLeft(rs.leftMs)}` : (rs.label === '未开报' ? `${humanLeft(rs.leftMs)}后开报` : '');
      console.log(`${win.padEnd(W)} ${(rs.label + (tail ? '·' + tail : '')).padEnd(18)} ${fmtSpan(a.startTime, a.endTime).padEnd(40)} ${cntOf(a).padEnd(9)} ${nameOf(a).slice(0, 40)}`);
      console.log(`${''.padEnd(W)} wid=${a.wid}  ${stateOf(a)}  ${a.hostOrgName || a.createUserName || ''}  ${a.activityAddr || a.addressName || ''}`);
    }
    if (list.length > opt.limit) console.log(`\n… 还有 ${list.length - opt.limit} 条未显示（--limit= 调整）`);
    console.log('\n报名时间取自 queryActivityByPage 的 enrollStartTime / enrollEndTime（抓包响应已核验）。');
    return;
  }

  // ---- 卡片 ----
  shown.forEach((a, i) => {
    const rs = enrollStatus(a, nowMs);
    console.log(`\n[${String(i + 1).padStart(3)}] ${nameOf(a)}`);
    console.log(`      wid  = ${a.wid}`);
    console.log(`      状态 = ${stateOf(a)}   名额 = ${cntOf(a)}${a.enrollAudit === 'Y' ? '   需审核' : ''}`);
    if (a.enrollStartTime || a.enrollEndTime) {
      const tail = rs.open ? `   ⏳ 报名剩 ${humanLeft(rs.leftMs)}`
        : rs.label === '未开报' ? `   ⏳ ${humanLeft(rs.leftMs)}后开报`
          : '   ⛔ 已截止';
      console.log(`      ★ 报名 = ${fmtSpan(a.enrollStartTime, a.enrollEndTime)}  [${rs.label}]${tail}`);
    } else {
      console.log(`      报名 = —（本条没有报名时间字段，可加 --capture=<抓包文件> 离线补）`);
    }
    console.log(`      活动时间 = ${fmtSpan(a.startTime, a.endTime)}`);
    if (a.activityAddr || a.addressName) console.log(`      地点 = ${a.activityAddr || a.addressName}${a.hostOrgName ? '   主办 = ' + a.hostOrgName : ''}`);
  });
  if (list.length > opt.limit) console.log(`\n… 还有 ${list.length - opt.limit} 条未显示（--limit= 调整）`);

  // ---- 报名进行中 / 即将开抢 ----
  const openNow = shown.filter(a => enrollStatus(a, nowMs).open);
  const soon = shown.filter(a => { const r = enrollStatus(a, nowMs); return !r.open && r.label === '未开报' && r.leftMs <= 3 * 86400e3; });
  if (openNow.length || soon.length) {
    console.log('\n' + '-'.repeat(110));
    if (openNow.length) {
      console.log(`★ 正在报名（${openNow.length}）：`);
      for (const a of openNow) {
        const rs = enrollStatus(a, nowMs);
        console.log(`  ${a.wid}  ${fmtSpan(a.enrollStartTime, a.enrollEndTime)}  剩 ${humanLeft(rs.leftMs)}  ${nameOf(a).slice(0, 28)}`);
      }
      console.log(`  GDIPU_WID=${openNow.slice(0, 5).map(a => a.wid).join(' & ')}`);
    }
    if (soon.length) {
      console.log(`★ 3 天内开抢：`);
      for (const a of soon) {
        const rs = enrollStatus(a, nowMs);
        console.log(`  ${a.wid}  ${a.enrollStartTime} 开报（${humanLeft(rs.leftMs)}后）  ${nameOf(a).slice(0, 28)}`);
      }
    }
    console.log('-'.repeat(110));
  }
})().catch(e => { console.error('出错:', e.message); process.exit(1); });
