#!/usr/bin/env node
/*
 * 青龙订阅「自动添加任务」元数据（仅注释，供订阅同步解析）
 * new Env('核对cap')
 * name: 核对cap
 * cron: 0 9 * * *
 */
/**
 * 广轻 Cap 更新检查（青龙面板脚本）
 *
 * 用途：定期检查学校 Cap 验证服务与上游 tiagozip/cap 是否有变化，
 *      并在变化 / 异常时通过青龙通知提醒。不需要学号、密码或 JWT。
 *
 * 检查内容：
 *   1. 学校 Cap challenge 接口、challenge 结构、behavior 策略、JWT 字段；
 *   2. 学校 /assets/widget.js、cap_wasm_bg.wasm、hashwx.wasm 的大小与 SHA-256；
 *   3. 若同目录有 gdipu_activity_enroll.js，则对比其内嵌 wasm，并实际求解一次 capToken；
 *   4. 上游 tiagozip/cap 最新 release（capd / widget / capjs-core / gate）与最新 commit；
 *   5. 与上次检查状态、脚本发布基线对比，只在变化或异常时通知。
 *
 * 运行：
 *   青龙面板：task gdipu_cap_check.js
 *   本地：node gdipu_cap_check.js
 *
 * 常用环境变量（详见 README）：
 *   GDIPU_CAP_CHECK_NOTIFY=change|always|off   通知模式，默认 change
 *   GDIPU_CAP_CHECK_SOLVE=auto|1|0             是否实际求解 capToken，默认 auto
 *   GDIPU_CAP_CHECK_STATE=<文件>               状态文件，默认脚本目录 gdipu_cap_check_state.json；off 关闭
 *   GDIPU_CAP_UPSTREAM=1|0                     是否检查上游，默认 1
 *   GDIPU_CAP_CHECK_TIMEOUT=15000              单次请求超时（毫秒）
 *   GITHUB_TOKEN=<token>                       可选，避免 GitHub API 匿名限流
 */

'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const SCRIPT_VERSION = '1.0.0';
const DEFAULT_ENDPOINT = 'https://verify.gdipu.edu.cn/83f715a1c3/';
const DEFAULT_UPSTREAM_REPO = 'tiagozip/cap';
const CAP_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

// 发布时基线（2026-12-26 实测）。仅作为参考：变化不一定代表脚本失效，以实际求解结果为准。
const BASELINE = {
  checkedAt: '2026-12-26',
  school: {
    challenge: { c: 80, s: 32, d: 4 },
    behavior: true,
    bh: { b: 1, s: 0, r: 1, th: 0.75, ag: 0, va: 0 },
    widget: { version: '0.1.66', bytes: 57588, sha256: '897e168a9df036bf08a9f5bece6c2f670cb0b31faff9c497803775e4a34687ee' },
    capWasm: { version: '0.0.8', bytes: 22608, sha256: 'e4f3c00246a775193661f9277ca1288cd310a6514de166ecc2176ccd26fb06a9' },
    hashwx: { bytes: 12541, sha256: 'b1a0dbb3ef444d3c7069e0a5e0a0273ffa4cf8fef62cbbe43761c02f7cd6aff5' },
  },
  upstream: {
    capd: { tag: '4.1.5', publishedAt: '2026-12-20' },
    widget: { tag: '0.1.69', publishedAt: '2026-12-18' },
    core: { tag: '0.1.26', publishedAt: '2026-12-18' },
    gate: { tag: '0.1.1', publishedAt: '2026-12-22' },
    commit: { sha: 'd8bb2c9', date: '2026-12-22', message: 'fix(gate): stop crashes and policy bypasses, release 0.1.1' },
  },
};

const ASSET_FILES = {
  widget: 'widget.js',
  capWasm: 'cap_wasm_bg.wasm',
  hashwx: 'hashwx.wasm',
};

const FIELD_LABELS = {
  'school.challenge': '学校 challenge 结构',
  'school.behavior': '学校 behavior 开关',
  'school.bh': '学校行为策略 bh',
  'school.widget': '学校 widget.js 哈希',
  'school.capWasm': '学校 cap_wasm_bg.wasm 哈希',
  'school.hashwx': '学校 hashwx.wasm 哈希',
  'school.solveOk': '报名脚本 Cap 求解测试',
  'upstream.capd': '上游 capd 最新版',
  'upstream.widget': '上游 widget 最新版',
  'upstream.core': '上游 capjs-core 最新版',
  'upstream.gate': '上游 gate 最新版',
  'upstream.commit': '上游最新 commit',
};

function envStr(name, def) {
  const v = process.env[name];
  return v == null || v === '' ? def : String(v);
}
function envNum(name, def) {
  const n = Number(process.env[name]);
  return Number.isFinite(n) && n > 0 ? n : def;
}
function envOff(name) {
  const v = envStr(name, '').toLowerCase();
  return v === '0' || v === 'false' || v === 'off' || v === 'no' || v === 'none';
}

function sha256(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}
function shortHash(h, n = 12) {
  return h ? String(h).slice(0, n) + '…' : '-';
}
function stableJson(v) {
  if (v === undefined) return 'undefined';
  if (Array.isArray(v)) return '[' + v.map(stableJson).join(',') + ']';
  if (v && typeof v === 'object') {
    return '{' + Object.keys(v).sort().map((k) => JSON.stringify(k) + ':' + stableJson(v[k])).join(',') + '}';
  }
  return JSON.stringify(v);
}
function shapeStr(s) {
  return s ? `{c:${s.c},s:${s.s},d:${s.d}}` : '-';
}
function bhStr(bh) {
  return bh ? JSON.stringify(bh) : '-';
}
function errMsg(e) {
  return e && e.message ? e.message : String(e);
}
function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function schoolHeaders() {
  return {
    'Origin': 'https://h5.gdipu.edu.cn',
    'Referer': 'https://h5.gdipu.edu.cn/',
    'User-Agent': CAP_UA,
  };
}

async function fetchBuffer(url, options = {}, timeoutMs = 15000) {
  const res = await fetch(url, { ...options, signal: AbortSignal.timeout(timeoutMs) });
  const buf = Buffer.from(await res.arrayBuffer());
  return { res, buf };
}
async function fetchJson(url, options = {}, timeoutMs = 15000) {
  const { res, buf } = await fetchBuffer(url, options, timeoutMs);
  const text = buf.toString('utf8');
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error(`HTTP ${res.status} 返回非 JSON：${text.slice(0, 120)}`);
  }
  if (!res.ok) {
    const msg = json && (json.error || json.message) ? `：${String(json.error || json.message).slice(0, 120)}` : '';
    throw new Error(`HTTP ${res.status}${msg}`);
  }
  return { res, json };
}

function decodeJwtPayload(token) {
  try {
    const part = String(token || '').split('.')[1];
    if (!part) return null;
    return JSON.parse(Buffer.from(part, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
}

function loadEnrollInfo() {
  const enrollPath = path.join(__dirname, 'gdipu_activity_enroll.js');
  if (!fs.existsSync(enrollPath)) return { available: false };
  try {
    const mod = require(enrollPath);
    const embedded = {};
    if (typeof mod.HASHWX_B64 === 'string' && mod.HASHWX_B64) {
      const b = Buffer.from(mod.HASHWX_B64, 'base64');
      embedded.hashwx = { bytes: b.length, sha256: sha256(b) };
    }
    if (typeof mod.CAP_POW_B64 === 'string' && mod.CAP_POW_B64) {
      const b = Buffer.from(mod.CAP_POW_B64, 'base64');
      embedded.capWasm = { bytes: b.length, sha256: sha256(b) };
    }
    return { available: true, path: enrollPath, mod, embedded, canSolve: typeof mod.CapPool === 'function' };
  } catch (e) {
    return { available: true, path: enrollPath, error: errMsg(e), embedded: {}, canSolve: false };
  }
}

async function runSolveTest(enrollInfo, timeoutMs) {
  if (!enrollInfo.available || !enrollInfo.canSolve) {
    return { skipped: true, reason: enrollInfo.error || '未找到 gdipu_activity_enroll.js 或 CapPool 导出' };
  }
  const started = Date.now();
  let pool = null;
  try {
    pool = new enrollInfo.mod.CapPool({ capWorkers: 1, capConcurrency: 1, capSplit: 1 });
    await pool.fill(1);
    const token = await pool.take(Math.max(60000, timeoutMs * 3));
    const elapsedMs = Date.now() - started;
    if (!token) return { ok: false, elapsedMs, error: '等待 capToken 超时' };
    return {
      ok: true,
      elapsedMs,
      tokenLen: token.length,
      stats: pool.stats ? { ...pool.stats } : null,
    };
  } catch (e) {
    return { ok: false, elapsedMs: Date.now() - started, error: errMsg(e) };
  } finally {
    try { if (pool && pool.destroy) await pool.destroy(); } catch {}
  }
}

async function checkSchool(cfg) {
  const out = {
    ok: false,
    endpoint: cfg.endpoint,
    assetsBase: cfg.assetsBase,
    challenge: null,
    assets: {},
    enroll: null,
    solve: null,
    errors: [],
  };

  // 1) challenge
  try {
    const { res, json } = await fetchJson(cfg.endpoint + 'challenge', {
      method: 'POST',
      headers: schoolHeaders(),
    }, cfg.timeoutMs);
    const ch = json && json.challenge;
    const payload = decodeJwtPayload(json && json.token);
    const shape = ch && typeof ch === 'object'
      ? { c: Number(ch.c), s: Number(ch.s), d: Number(ch.d) }
      : null;
    out.challenge = {
      status: res.status,
      shape,
      behavior: json ? json.behavior === true : null,
      instrumentationLen: json && typeof json.instrumentation === 'string' ? json.instrumentation.length : 0,
      hasToken: !!(json && typeof json.token === 'string' && json.token.length),
      jwtKeys: payload ? Object.keys(payload).sort() : [],
      bh: payload && payload.bh && typeof payload.bh === 'object' ? payload.bh : null,
      sk: payload ? payload.sk : null,
    };
    if (!shape || !Number.isFinite(shape.c) || !Number.isFinite(shape.s) || !Number.isFinite(shape.d)) {
      out.errors.push('challenge 响应缺少有效的 challenge 结构');
    }
    if (!out.challenge.hasToken) out.errors.push('challenge 响应缺少 token');
    if (!out.challenge.instrumentationLen) out.errors.push('challenge 响应缺少 instrumentation');
    if (!payload) out.errors.push('challenge token 不是有效的 JWT');
  } catch (e) {
    out.errors.push(`challenge 请求失败：${errMsg(e)}`);
  }

  // 2) assets
  for (const [key, file] of Object.entries(ASSET_FILES)) {
    try {
      const { res, buf } = await fetchBuffer(cfg.assetsBase + file, { headers: schoolHeaders() }, cfg.timeoutMs);
      if (!res.ok) {
        out.errors.push(`资源 ${file} 返回 HTTP ${res.status}`);
        continue;
      }
      out.assets[key] = { file, bytes: buf.length, sha256: sha256(buf) };
    } catch (e) {
      out.errors.push(`资源 ${file} 请求失败：${errMsg(e)}`);
    }
  }

  // 3) 对比报名脚本内嵌 wasm
  const enrollInfo = loadEnrollInfo();
  out.enroll = {
    available: enrollInfo.available,
    canSolve: !!enrollInfo.canSolve,
    error: enrollInfo.error || null,
    embedded: enrollInfo.embedded || {},
  };
  if (out.assets.capWasm && out.enroll.embedded.capWasm) {
    out.enroll.embedded.capWasm.sameAsLive = out.assets.capWasm.sha256 === out.enroll.embedded.capWasm.sha256;
  }
  if (out.assets.hashwx && out.enroll.embedded.hashwx) {
    out.enroll.embedded.hashwx.sameAsLive = out.assets.hashwx.sha256 === out.enroll.embedded.hashwx.sha256;
  }

  // 4) 实际求解一次（可选）
  const solveMode = cfg.solveMode;
  const solveWanted = solveMode === '1' || solveMode === 'true' || solveMode === 'on' || solveMode === 'yes'
    || (solveMode === 'auto' && enrollInfo.canSolve);
  if (!solveWanted) {
    out.solve = {
      skipped: true,
      reason: solveMode === 'auto' ? '同目录未找到可用的报名脚本' : 'GDIPU_CAP_CHECK_SOLVE 已关闭',
    };
  } else {
    out.solve = await runSolveTest(enrollInfo, cfg.timeoutMs);
    if (out.solve && out.solve.skipped && solveMode !== 'auto') {
      out.errors.push(`Cap 求解测试无法执行：${out.solve.reason || '未找到报名脚本'}`);
    } else if (out.solve && out.solve.ok === false) {
      out.errors.push(`Cap 求解测试失败：${out.solve.error || '未知错误'}`);
    }
  }

  out.ok = out.errors.length === 0;
  return out;
}

function semverCmp(a, b) {
  const pa = String(a).replace(/^v/i, '').split(/[.\-+]/).map((x) => (/^\d+$/.test(x) ? parseInt(x, 10) : 0));
  const pb = String(b).replace(/^v/i, '').split(/[.\-+]/).map((x) => (/^\d+$/.test(x) ? parseInt(x, 10) : 0));
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d) return d;
  }
  return 0;
}

function parseReleaseTag(tag) {
  if (typeof tag !== 'string') return null;
  const at = tag.indexOf('@');
  if (at <= 0) return null;
  const prefix = tag.slice(0, at);
  const version = tag.slice(at + 1);
  const map = { capd: 'capd', widget: 'widget', 'capjs-core': 'core', gate: 'gate' };
  const key = map[prefix];
  return key ? { key, version, tag } : null;
}

async function checkUpstream(cfg) {
  const out = { ok: false, repo: cfg.upstreamRepo, releases: {}, commit: null, errors: [] };
  const headers = {
    'User-Agent': 'gdipu-cap-check/' + SCRIPT_VERSION,
    'Accept': 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
  };
  if (cfg.githubToken) headers.Authorization = 'Bearer ' + cfg.githubToken;

  try {
    const { json } = await fetchJson(`https://api.github.com/repos/${cfg.upstreamRepo}/releases?per_page=30`, { headers }, cfg.timeoutMs);
    if (!Array.isArray(json)) throw new Error('GitHub releases 返回格式异常');
    for (const rel of json) {
      const parsed = parseReleaseTag(rel && rel.tag_name);
      if (!parsed) continue;
      const item = {
        tag: parsed.version,
        fullTag: rel.tag_name,
        publishedAt: rel.published_at ? String(rel.published_at).slice(0, 10) : '',
      };
      const cur = out.releases[parsed.key];
      if (!cur || semverCmp(item.tag, cur.tag) > 0) out.releases[parsed.key] = item;
    }
    const missing = ['capd', 'widget', 'core', 'gate'].filter((k) => !out.releases[k]);
    if (missing.length) out.errors.push(`上游 release 缺少：${missing.join(', ')}`);
  } catch (e) {
    out.errors.push(`上游 releases 请求失败：${errMsg(e)}`);
  }

  try {
    const { json } = await fetchJson(`https://api.github.com/repos/${cfg.upstreamRepo}/commits?per_page=1`, { headers }, cfg.timeoutMs);
    const c = Array.isArray(json) ? json[0] : null;
    if (!c || !c.sha) throw new Error('GitHub commits 返回格式异常');
    out.commit = {
      sha: String(c.sha).slice(0, 7),
      fullSha: c.sha,
      date: c.commit && c.commit.author && c.commit.author.date ? String(c.commit.author.date).slice(0, 10) : '',
      message: c.commit && c.commit.message ? String(c.commit.message).split('\n')[0] : '',
    };
  } catch (e) {
    out.errors.push(`上游 commit 请求失败：${errMsg(e)}`);
  }

  out.ok = out.errors.length === 0;
  return out;
}

function buildFingerprint(school, upstream) {
  const s = school.challenge || {};
  const a = school.assets || {};
  const r = upstream.releases || {};
  return {
    school: {
      challenge: s.shape ? `${s.shape.c}/${s.shape.s}/${s.shape.d}` : null,
      behavior: s.behavior == null ? null : !!s.behavior,
      bh: s.bh ? stableJson(s.bh) : null,
      widget: a.widget ? a.widget.sha256 : null,
      capWasm: a.capWasm ? a.capWasm.sha256 : null,
      hashwx: a.hashwx ? a.hashwx.sha256 : null,
      solveOk: school.solve && !school.solve.skipped ? !!school.solve.ok : null,
    },
    upstream: {
      capd: r.capd ? r.capd.tag : null,
      widget: r.widget ? r.widget.tag : null,
      core: r.core ? r.core.tag : null,
      gate: r.gate ? r.gate.tag : null,
      commit: upstream.commit ? upstream.commit.sha : null,
    },
  };
}

function flattenFingerprint(fp) {
  const out = {};
  for (const section of Object.keys(fp || {})) {
    for (const key of Object.keys(fp[section] || {})) out[`${section}.${key}`] = fp[section][key];
  }
  return out;
}

function diffFingerprint(prev, cur) {
  const a = flattenFingerprint(prev);
  const b = flattenFingerprint(cur);
  const diffs = [];
  for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
    if (a[key] === b[key]) continue;
    if (a[key] == null && b[key] != null) continue;      // 首次出现不算变化
    if (b[key] == null) continue;                         // 本次未取到，异常单独处理
    const label = FIELD_LABELS[key] || key;
    const fmt = (v) => {
      if (typeof v === 'string' && /^[0-9a-f]{64}$/i.test(v)) return shortHash(v);
      if (typeof v === 'string' && v.length > 120) return v.slice(0, 120) + '…';
      return String(v);
    };
    diffs.push(`${label}：${fmt(a[key])} → ${fmt(b[key])}`);
  }
  return diffs;
}

function compareBaseline(school, upstream) {
  const diffs = [];
  const s = school.challenge;
  const base = BASELINE.school;

  if (s) {
    if (!s.shape || s.shape.c !== base.challenge.c || s.shape.s !== base.challenge.s || s.shape.d !== base.challenge.d) {
      diffs.push(`学校 challenge 结构：基线 ${shapeStr(base.challenge)} → 当前 ${shapeStr(s.shape)}`);
    }
    if (s.behavior !== base.behavior) {
      diffs.push(`学校 behavior 开关：基线 ${base.behavior} → 当前 ${s.behavior}`);
    }
    if (stableJson(s.bh) !== stableJson(base.bh)) {
      diffs.push(`学校 bh 行为策略：基线 ${bhStr(base.bh)} → 当前 ${bhStr(s.bh)}`);
    }
  }

  const a = school.assets || {};
  const assetChecks = [
    ['widget', 'widget.js', base.widget, base.widget.version ? `（基线 ${base.widget.version}）` : ''],
    ['capWasm', 'cap_wasm_bg.wasm', base.capWasm, base.capWasm.version ? `（基线 wasm ${base.capWasm.version}）` : ''],
    ['hashwx', 'hashwx.wasm', base.hashwx, ''],
  ];
  for (const [key, file, b, note] of assetChecks) {
    if (!a[key]) continue;
    if (a[key].sha256 !== b.sha256) {
      diffs.push(`学校 ${file} 与基线不一致${note}：基线 ${shortHash(b.sha256)}（${b.bytes} B）→ 当前 ${shortHash(a[key].sha256)}（${a[key].bytes} B）`);
    }
  }

  const embedded = school.enroll && school.enroll.embedded ? school.enroll.embedded : {};
  if (a.capWasm && embedded.capWasm && embedded.capWasm.sameAsLive === false) {
    diffs.push(`线上 cap_wasm_bg.wasm 与报名脚本内嵌不一致：脚本 ${shortHash(embedded.capWasm.sha256)} → 线上 ${shortHash(a.capWasm.sha256)}，可能需要更新报名脚本`);
  }
  if (a.hashwx && embedded.hashwx && embedded.hashwx.sameAsLive === false) {
    diffs.push(`线上 hashwx.wasm 与报名脚本内嵌不一致：脚本 ${shortHash(embedded.hashwx.sha256)} → 线上 ${shortHash(a.hashwx.sha256)}，可能需要更新报名脚本`);
  }

  if (upstream && upstream.ok) {
    const up = upstream.releases || {};
    const checks = [
      ['capd', 'capd', BASELINE.upstream.capd],
      ['widget', 'widget', BASELINE.upstream.widget],
      ['core', 'capjs-core', BASELINE.upstream.core],
      ['gate', 'gate', BASELINE.upstream.gate],
    ];
    for (const [key, label, b] of checks) {
      if (up[key] && up[key].tag !== b.tag) {
        diffs.push(`上游 ${label} 最新版：基线 ${b.tag}（${b.publishedAt}）→ 当前 ${up[key].tag}（${up[key].publishedAt || '日期未知'}）`);
      }
    }
    if (upstream.commit && upstream.commit.sha !== BASELINE.upstream.commit.sha) {
      diffs.push(`上游最新 commit：基线 ${BASELINE.upstream.commit.sha}（${BASELINE.upstream.commit.date}）→ 当前 ${upstream.commit.sha}（${upstream.commit.date}）`);
    }
  }

  return diffs;
}

function loadState(file) {
  if (!file) return null;
  try {
    if (!fs.existsSync(file)) return null;
    const obj = JSON.parse(fs.readFileSync(file, 'utf8'));
    return obj && obj.fingerprint ? obj : null;
  } catch (e) {
    return { error: errMsg(e) };
  }
}

function saveState(file, obj) {
  if (!file) return { ok: true, skipped: true };
  try {
    fs.writeFileSync(file, JSON.stringify(obj, null, 2) + '\n', 'utf8');
    return { ok: true };
  } catch (e) {
    return { ok: false, error: errMsg(e) };
  }
}

async function notify(title, content) {
  let sent = false;
  try {
    if (typeof $notification !== 'undefined' && $notification && typeof $notification.send === 'function') {
      const r = $notification.send({ title, content });
      if (r && typeof r.then === 'function') await r;
      sent = true;
    }
  } catch {}
  if (!sent) {
    try {
      if (typeof QLAPI !== 'undefined' && QLAPI && typeof QLAPI.systemNotify === 'function') {
        await QLAPI.systemNotify({ title, content });
        sent = true;
      }
    } catch {}
  }
  try {
    const cmd = process.env.GDIPU_NOTIFY_CMD;
    if (cmd) {
      execFileSync(cmd, [title, content], { stdio: 'ignore', timeout: 15000 });
      sent = true;
    }
  } catch {}
  return sent;
}

function assetLine(label, asset, baseline, embedded) {
  if (!asset) return `  ${label}: 未获取到`;
  const baseSame = asset.sha256 === baseline.sha256 && asset.bytes === baseline.bytes;
  const parts = [
    `  ${label}: ${asset.bytes} B`,
    `sha256 ${shortHash(asset.sha256)}`,
    baseSame ? '基线一致' : '基线不一致',
  ];
  if (baseline.version) parts.push(`基线版本 ${baseline.version}`);
  if (embedded && embedded.sha256) {
    parts.push(embedded.sameAsLive ? '脚本内嵌一致' : '脚本内嵌不一致');
  }
  return parts.join(' | ');
}

function buildReport(cfg, school, upstream, changes, baselineDiffs, errors, prev, notifyInfo) {
  const now = new Date();
  const prevFp = prev && prev.fingerprint ? prev.fingerprint : null;
  const lines = [];
  lines.push(`═══ 广轻 Cap 更新检查 · ${now.toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false })} ═══`);
  lines.push(`脚本版本 ${SCRIPT_VERSION} | 发布基线 ${BASELINE.checkedAt} | 检查地址 ${cfg.endpoint}`);
  lines.push('');

  lines.push('【学校 Cap】');
  if (school.challenge) {
    const c = school.challenge;
    lines.push(`  challenge: ${c.status} OK | ${shapeStr(c.shape)} | behavior=${c.behavior} | instrumentation ${c.instrumentationLen} 字符`);
    lines.push(`  JWT: keys=${c.jwtKeys.join(',') || '-'} | bh=${bhStr(c.bh)} | sk=${c.sk || '-'}`);
  } else {
    lines.push('  challenge: 未获取到');
  }
  lines.push(assetLine('widget.js', school.assets.widget, BASELINE.school.widget, null));
  lines.push(assetLine('cap_wasm_bg.wasm', school.assets.capWasm, BASELINE.school.capWasm, school.enroll && school.enroll.embedded ? school.enroll.embedded.capWasm : null));
  lines.push(assetLine('hashwx.wasm', school.assets.hashwx, BASELINE.school.hashwx, school.enroll && school.enroll.embedded ? school.enroll.embedded.hashwx : null));

  if (school.solve) {
    if (school.solve.skipped) {
      lines.push(`  求解测试: 跳过（${school.solve.reason || '未启用'}）`);
    } else if (school.solve.ok) {
      const st = school.solve.stats ? ` | stats made=${school.solve.stats.made} failed=${school.solve.stats.failed} used=${school.solve.stats.used}` : '';
      lines.push(`  求解测试: 通过 | ${school.solve.elapsedMs} ms | token ${school.solve.tokenLen} 字符${st}`);
    } else {
      lines.push(`  求解测试: 失败 | ${school.solve.elapsedMs || 0} ms | ${school.solve.error || '未知错误'}`);
    }
  } else {
    lines.push('  求解测试: 未执行');
  }
  lines.push('');

  lines.push(`【上游】${cfg.upstreamRepo}`);
  if (!cfg.upstreamEnabled) {
    lines.push('  已关闭（GDIPU_CAP_UPSTREAM=0）');
  } else if (upstream && upstream.ok) {
    const r = upstream.releases || {};
    const rows = [
      ['capd', 'capd', BASELINE.upstream.capd],
      ['widget', 'widget', BASELINE.upstream.widget],
      ['core', 'capjs-core', BASELINE.upstream.core],
      ['gate', 'gate', BASELINE.upstream.gate],
    ];
    for (const [key, label, b] of rows) {
      const it = r[key];
      if (!it) {
        lines.push(`  ${label}: 未获取到`);
      } else {
        const same = it.tag === b.tag;
        lines.push(`  ${label}: ${it.tag} (${it.publishedAt || '日期未知'}) | ${same ? '基线一致' : '基线不一致（基线 ' + b.tag + '）'}`);
      }
    }
    if (upstream.commit) {
      const same = upstream.commit.sha === BASELINE.upstream.commit.sha;
      lines.push(`  最新 commit: ${upstream.commit.sha} (${upstream.commit.date}) ${upstream.commit.message || ''} | ${same ? '基线一致' : '基线不一致（基线 ' + BASELINE.upstream.commit.sha + '）'}`);
    }
  } else {
    lines.push('  检查失败');
  }
  lines.push('');

  lines.push('【结果】');
  if (errors.length) {
    lines.push(`  异常 ${errors.length} 项：`);
    for (const e of errors) lines.push(`   - ${e}`);
  } else {
    lines.push('  检查执行：正常');
  }
  if (changes.length) {
    lines.push(`  与上次检查相比：发现 ${changes.length} 项变化`);
    for (const d of changes) lines.push(`   - ${d}`);
  } else {
    lines.push(`  与上次检查相比：${prevFp ? '无变化' : (cfg.stateDisabled ? '状态记录已关闭' : (prev && prev.error ? '无历史状态（状态文件读取失败）' : '首次检查，已记录当前状态'))}`);
  }
  if (baselineDiffs.length) {
    lines.push(`  与发布基线相比：发现 ${baselineDiffs.length} 项不一致`);
    for (const d of baselineDiffs) lines.push(`   - ${d}`);
  } else {
    lines.push('  与发布基线相比：一致');
  }
  if (notifyInfo) {
    lines.push(`  通知：${notifyInfo.sent ? '已发送' : (notifyInfo.reason || '未发送')}`);
  }
  lines.push('');

  let conclusion;
  if (errors.length) {
    conclusion = '结论：检查存在异常，请查看上方错误并确认学校 Cap 是否变化。';
  } else if (changes.length || baselineDiffs.length) {
    conclusion = '结论：检测到变化。变化不一定代表脚本失效，请结合实际求解结果判断，必要时更新脚本或基线。';
  } else {
    conclusion = '结论：未发现更新，当前 Cap 状态与基线 / 上次检查一致。';
  }
  lines.push(conclusion);

  return { text: lines.join('\n'), conclusion, title: errors.length ? '广轻 Cap 检查异常' : (changes.length || baselineDiffs.length ? '广轻 Cap 检测到变化' : '广轻 Cap 检查正常') };
}

function printHelp() {
  console.log(`gdipu_cap_check.js v${SCRIPT_VERSION}

用法:
  node gdipu_cap_check.js
  task gdipu_cap_check.js            # 青龙面板

检查学校 Cap 与上游 tiagozip/cap 是否有更新，不需要账号密码。

环境变量:
  GDIPU_CAP_ENDPOINT          学校 Cap 地址，默认 ${DEFAULT_ENDPOINT}
  GDIPU_CAP_ASSETS_BASE       静态资源目录，默认取 Endpoint 同源的 /assets/
  GDIPU_CAP_CHECK_SOLVE       auto|1|0，是否实际求解 capToken，默认 auto
  GDIPU_CAP_CHECK_NOTIFY      change|always|off，通知模式，默认 change
  GDIPU_CAP_CHECK_STATE       状态文件路径；off 关闭状态记录
  GDIPU_CAP_CHECK_TIMEOUT     单次请求超时毫秒，默认 15000
  GDIPU_CAP_UPSTREAM          1|0，是否检查上游，默认 1
  GDIPU_CAP_UPSTREAM_REPO     上游仓库，默认 ${DEFAULT_UPSTREAM_REPO}
  GITHUB_TOKEN                可选，避免 GitHub API 匿名限流
  GDIPU_NOTIFY_CMD            可选，自定义通知命令
`);
}

async function main() {
  const args = process.argv.slice(2);
  if (args.includes('--help') || args.includes('-h')) {
    printHelp();
    return;
  }

  const endpoint = envStr('GDIPU_CAP_ENDPOINT', DEFAULT_ENDPOINT).replace(/\/?$/, '/');
  let assetsBase = envStr('GDIPU_CAP_ASSETS_BASE', '');
  if (!assetsBase) {
    try {
      assetsBase = new URL('/assets/', endpoint).href;
    } catch {
      assetsBase = 'https://verify.gdipu.edu.cn/assets/';
    }
  }
  assetsBase = assetsBase.replace(/\/?$/, '/');

  const statePathRaw = envStr('GDIPU_CAP_CHECK_STATE', '');
  const stateDisabled = statePathRaw && /^(off|none|false|0)$/i.test(statePathRaw);
  const statePath = stateDisabled ? null : (statePathRaw || path.join(__dirname, 'gdipu_cap_check_state.json'));

  const cfg = {
    endpoint,
    assetsBase,
    timeoutMs: envNum('GDIPU_CAP_CHECK_TIMEOUT', 15000),
    solveMode: envStr('GDIPU_CAP_CHECK_SOLVE', 'auto').toLowerCase(),
    notifyMode: envStr('GDIPU_CAP_CHECK_NOTIFY', 'change').toLowerCase(),
    upstreamEnabled: !envOff('GDIPU_CAP_UPSTREAM'),
    upstreamRepo: envStr('GDIPU_CAP_UPSTREAM_REPO', DEFAULT_UPSTREAM_REPO),
    githubToken: envStr('GITHUB_TOKEN', ''),
    statePath,
    stateDisabled,
  };

  console.log(`[Cap检查] 开始检查：${cfg.endpoint}`);
  const school = await checkSchool(cfg);
  let upstream = { ok: false, repo: cfg.upstreamRepo, releases: {}, commit: null, errors: [] };
  if (cfg.upstreamEnabled) {
    upstream = await checkUpstream(cfg);
  } else {
    upstream.ok = true;
  }

  const errors = [...school.errors, ...(cfg.upstreamEnabled ? upstream.errors : [])];
  const fingerprint = buildFingerprint(school, upstream);
  const prev = loadState(cfg.statePath);
  if (prev && prev.error) console.log(`[Cap检查] 读取状态文件失败，将按首次检查处理：${prev.error}`);
  const prevFp = prev && prev.fingerprint ? prev.fingerprint : null;
  const changes = prevFp ? diffFingerprint(prevFp, fingerprint) : [];
  const baselineDiffs = compareBaseline(school, upstream);

  // 状态保存（只有无异常时才更新，避免上游限流等临时错误污染状态）
  let stateResult = { ok: true, skipped: true };
  if (!errors.length) {
    stateResult = saveState(cfg.statePath, {
      updatedAt: new Date().toISOString(),
      scriptVersion: SCRIPT_VERSION,
      fingerprint,
    });
  }

  // 是否通知
  let notifyMode = cfg.notifyMode;
  if (!['change', 'always', 'off'].includes(notifyMode)) notifyMode = 'change';
  const shouldNotify = notifyMode === 'always'
    || (notifyMode === 'change' && (errors.length > 0 || changes.length > 0 || (!prevFp && baselineDiffs.length > 0)));

  let notifyInfo = null;
  if (shouldNotify) {
    const reportForNotify = buildReport(cfg, school, upstream, changes, baselineDiffs, errors, prev, null);
    const sent = await notify(reportForNotify.title, reportForNotify.text);
    notifyInfo = { sent, reason: sent ? '已发送' : '未配置通知渠道或通知发送失败' };
  } else {
    notifyInfo = { sent: false, reason: notifyMode === 'off' ? '通知已关闭' : (notifyMode === 'change' ? '无变化 / 无异常' : '未发送') };
  }

  const report = buildReport(cfg, school, upstream, changes, baselineDiffs, errors, prev, notifyInfo);
  console.log(report.text);

  if (stateResult && stateResult.ok === false) {
    console.log(`[Cap检查] 状态文件写入失败（不影响检查结果）：${stateResult.error}`);
  }

  process.exitCode = errors.length ? 1 : 0;
}

module.exports = {
  BASELINE,
  SCRIPT_VERSION,
  checkSchool,
  checkUpstream,
  compareBaseline,
  buildFingerprint,
  diffFingerprint,
  loadEnrollInfo,
  main,
};

if (require.main === module) {
  main().catch((e) => {
    console.error('[Cap检查] 脚本异常：', e && e.stack ? e.stack : e);
    process.exit(1);
  });
}
