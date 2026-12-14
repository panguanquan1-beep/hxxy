#!/usr/bin/env node
'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');
const { spawnSync } = require('child_process');
const game = require('./game');
const world = require('./world');

const APP = __dirname;
const DATA = path.join(APP, 'data', 'pages.json');
const HTML_DIR = path.join(APP, 'data', 'html');
const CSS_PATH = path.join(APP, 'game.css');
const STATIC_DIR = path.join(APP, 'static');
const RECORDS = '/workspace/wap-replica/records';
const HOST = process.env.HOST || '0.0.0.0';
const PORT = Number(process.env.PORT || 18102);
const GID = 'g1570';

const RECORD_FILES = [
  '00-register.html', '01-after-register.html', '02-after-register.html', '03-after-register.html',
  '04-after-register.html', '05-notice.html', '06-terms.html', '07-enter.html', '08-continue.html',
  '09-return-game.html', '10-return-scene.html', '11-open-entrance.html', '12-return-game.html',
  '13-tianbing.html', '14-wudaogang.html', '15-start.html', '16-cunmin.html', '17-return-scene.html',
  '18-cunzhangjia.html', '19-enter-game.html', '20-cunzhangjia-refresh.html',
];

function mustDb() {
  if (!fs.existsSync(DATA)) {
    console.error('还没有整理好的页面。请先在 app 目录运行 npm run build');
    process.exit(1);
  }
  return JSON.parse(fs.readFileSync(DATA, 'utf8'));
}

const db = mustDb();
const pages = db.pages;
const edges = db.edges;
const gameId = db.entry;
const htmlExtra = new Map();
const sessions = new Map();
const usedNames = new Set();
const TAKEN = new Set(['黑雨', '雪中莲', '幽思']);

function decodeText(s) {
  return String(s)
    .replace(/&nbsp;/g, ' ')
    .replace(/&#160;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"');
}

function linkText(inner) {
  const alts = [];
  String(inner).replace(/alt="([^"]*)"/g, (_, a) => {
    alts.push(decodeText(a));
    return _;
  });
  let t = decodeText(String(inner).replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]+>/g, ''));
  t = t.replace(/\s+/g, ' ').trim();
  if (!t && alts.length) t = alts.join('');
  return t || '(空文字)';
}

function parseAnchors(html) {
  const out = [];
  const re = /<a\b([^>]*)>([\s\S]*?)<\/a>/gi;
  let m;
  while ((m = re.exec(html))) {
    const hrefM = /href\s*=\s*["']([^"']*)["']/i.exec(m[1]);
    const href = hrefM ? decodeText(hrefM[1]) : '';
    const external = /^https?:/i.test(href) && !/gCmd\.do/i.test(href);
    out.push([external ? '' : 'x', linkText(m[2]), external ? 1 : 0]);
  }
  return out;
}

for (let i = 0; i < RECORD_FILES.length; i++) {
  const id = 'r' + String(i).padStart(2, '0');
  const file = RECORD_FILES[i];
  const html = fs.readFileSync(path.join(RECORDS, file), 'utf8');
  htmlExtra.set(id, html);
  pages[id] = {
    rel: 'records/' + file,
    loc: id === 'r19' || id === 'r20' ? '村长家' : '',
    links: parseAnchors(html),
  };
}

function findRel(rel) {
  for (const id of Object.keys(pages)) {
    if (pages[id].rel === rel) return id;
  }
  return '';
}

const termsId = findRel('pages/w099-tiaokuan.html');
const bagId = findRel('pages/w011-wupin.html');
const auctionId = findRel('pages/w033-zahuo.html');
const marketId = findRel('pages/w034-zonghe.html');
const auctionMineId = findRel('pages/w036-shop-我拍卖的物品.html');
const mallId = findRel('quest-pages/q816-商城79_商城.html');
const shopAllId = findRel('pages/w035-shop-全部(406).html');
const sleepPoorId = findRel('quest-pages/q213-睡觉_10万银两_睡觉_10万银两_.html');
const sellPrice = new Map();
const sellFormBy = new Map();
for (const id of Object.keys(pages)) {
  const links = (pages[id] && pages[id].links) || [];
  for (let i = 0; i < links.length; i++) {
    const m = String(links[i][1] || '').match(/^(?:\d+\.)(.+)\((\d+)两x\d+\)$/);
    if (!m || sellPrice.has(m[1])) continue;
    sellPrice.set(m[1], Number(m[2]));
  }
}
const equipId = findRel('pages/w010-zhuangbei.html');
const statusId = findRel('status.html');
const questId = findRel('pages/w030-q-【查看已接任务】.html');
const nickEditId = findRel('pages/w025-nicheng-xiugai.html');
const signEditId = findRel('pages/w027-shuoshuo-xiugai.html');

function normLoc(s) {
  return String(s || '').replace(/\s+/g, '').replace(/（危）|\(危\)/g, '').replace(/，/g, ',');
}

function linkEdge(id, label) {
  const links = (pages[id] && pages[id].links) || [];
  for (let i = 0; i < links.length; i++) {
    if (links[i][1] === label) return edges[id + ':' + i] || '';
  }
  return '';
}

function plainHead(id) {
  let html = '';
  try { html = readPage(id); } catch (e) { return ''; }
  return html.replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 180);
}

const canonical = new Map();
const mapByLoc = new Map();
const itemPage = new Map();
const questPage = new Map();
const attackPage = new Map();
const winByMob = new Map();
const mobPage = new Map();
const viewPage = new Map();
const bagPages = new Set();
const shopPages = new Set();
const groundPages = new Set();
const buyPage = new Map();
const articleOf = new Map();
const sceneMob = new Map();
const playerSeen = new Set();
let achieveId = '';
let newsId = '';
let talkHubId = '';
let fastStartId = '';
let vipNpcId = '';
let chengId = '';
let qinId = '';
let qinJobId = '';
let chengJobId = '';
let chengLaterId = '';
let chengCrystalId = '';
const westJobIds = [];
let westAppleAt = -1;
let westCrystalAt = -1;
const featureGoto = new Map();
const mobFallback = new Map();
const listSpanBy = new Map();
const talkFile = new Map();
const charPage = new Map();
const CHAR_BAN = new Set([
  '物品', '任务', '状态', '技能', '装备', '宠物', '国家', '聊天', '商城', '队伍', '排行', '功能',
  '修炼', '福利', '娱乐', '攻略', '宝宝', '天赋', '拍卖', '好友', '住宅', '攻城', '腾云', '刷新',
  '继续', '返回', '关闭', '确定', '购买', '查看', '使用', '修改', '重置', '活动', '角色', '法术',
  '武功', '奇门', '公共', '个人', '玩家', '设置', '拜师', '捕捉', '废除', '私聊', '普攻', '快捷',
  '买东西', '卖东西', '宠物装备强化处', '返回战斗', '返回城镇', '返回游戏', '返回场景', '返回列表',
  '返回上一级', '返回物品列表', '返回任务列表', '创建国家', '加入国家', '桂树', '枫树', '雪莲',
  '物品上锁', '丢弃', '丢弃全部', '短剑', '鱼巾', '破皮靴', '木筏', '石碑', '沙袋', '金钟',
  '设为默认', '撤消默认', '自创新技能', '查看被动心法', '挂牌物品列表', '废除', '存取物品',
]);
const tpByLabel = new Map();

for (const id of Object.keys(pages)) {
  if (id.startsWith('qd-')) continue;
  const page = pages[id];
  let html = '';
  try { html = readPage(id); } catch (e) { html = ''; }
  const head = html.replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 180);
  if (page.loc) {
    const key = normLoc(page.loc);
    let score = 0;
    const st = linkEdge(id, '状态');
    const bag = linkEdge(id, '物品');
    if (st && st === statusId) score += 200;
    else if (st && st !== statusId) score -= 80;
    if (bag && bag === bagId) score += 200;
    else if (bag && bag !== bagId) score -= 80;
    if (/失去|得到|经验\+|银两\+|你赢了|升级了/.test(head)) score -= 60;
    if (/等级达到[4-9]0级|等级达到60/.test(head)) score -= 70;
    const links = page.links || [];
    for (let i = 0; i < links.length; i++) {
      if (links[i][1] === '螃蟹' && edges[id + ':' + i]) score += 40;
    }
    const prev = canonical.get(key);
    if (!prev || score > prev.score || (score === prev.score && id < prev.id)) {
      canonical.set(key, { id, score });
    }
  }
  const alt = /showSceneImg\.do[^>]*alt="([^"]+)"/.exec(html);
  if (alt && /往[北南东西]移/.test(html)) {
    const key = normLoc(alt[1]);
    if (!mapByLoc.has(key)) mapByLoc.set(key, id);
  }
  if (html.includes('[我的物品]') && html.includes('请输入你要卖掉的数量')) {
    const sellNamed = html.match(/\[我的物品\](?:<br\s*\/?>|\s)*([^<\n]{1,40})/i);
    if (sellNamed && !sellFormBy.has(sellNamed[1].trim())) sellFormBy.set(sellNamed[1].trim(), id);
  }
  if (html.includes('[我的物品]') && !html.includes('你身上有物品')) {
    const m = html.match(/\[我的物品\](?:<br\s*\/?>|\s)*([^<]{1,40})<br/i);
    if (m) itemPage.set(m[1].trim(), id);
  }
  if (html.includes('[我的物品]') && html.includes('购买+5')) {
    const m = html.match(/\[我的物品\](?:<br\s*\/?>|\s)*([^<]{1,40})<br/i);
    if (m && !buyPage.has(m[1].trim())) buyPage.set(m[1].trim(), id);
  }
  if (/ps:到主线|著作权人:/.test(html)) {
    const links = page.links || [];
    for (let i = 0; i < links.length; i++) {
      const t = links[i][1] || '';
      if (t.indexOf('等级升级篇') >= 0 && !articleOf.has(t)) articleOf.set(t, id);
    }
  }
  if (html.includes('[我的任务]') && !/<a\b[^>]*>\s*\d+\./.test(html)) {
    const m = html.match(/\[我的任务\](?:<br\s*\/?>|\s)*([^<]{1,40})<br/i);
    if (m && !/^\d+\./.test(m[1].trim())) questPage.set(m[1].trim(), id);
  }
  if (/你身上有|你身上没有/.test(html) && !/请选择你要购买/.test(html)) bagPages.add(id);
  if (/请选择你要购买|\[综合超市\]/.test(html)) shopPages.add(id);
  if (html.includes('地上掉落')) groundPages.add(id);
  if (html.includes('返回战斗') && /等级:\d+级/.test(html) && /体力:\d+\//.test(html)) {
    const nm = html.match(/<p>\s*([^<\n]{1,24})<br/i);
    if (nm) {
      const name = nm[1].replace(/&nbsp;/g, '').trim();
      const bare = name.replace(/^【|】$/g, '');
      if (name && !viewPage.has(name)) viewPage.set(name, id);
      if (bare && !viewPage.has(bare)) viewPage.set(bare, id);
    }
  }
  if (html.includes('[成就中心]') && !achieveId) achieveId = id;
  if (html.includes('请选择出口')) {
    const cut = html.split('请选择出口')[0];
    const mobNames = [];
    const mobRe = /<a\b[^>]*>([\s\S]*?)<\/a>/gi;
    let mobMatch;
    while ((mobMatch = mobRe.exec(cut))) {
      const mobText = linkText(mobMatch[1]);
      const mobBare = mobText.replace(/^【|】$/g, '');
      if (/(精|怪|俑|狼|兔|贼|龟|龙|鲨|鳌|蟹|妖)$/.test(mobBare)) mobNames.push(mobText);
    }
    if (mobNames.length) sceneMob.set(id, mobNames);
    const seenPart = html.split('你看到')[1];
    if (seenPart) {
      const chunk = seenPart.split('请选择出口')[0];
      const seenRe = /<a\b[^>]*>([\s\S]*?)<\/a>/gi;
      let seenMatch;
      while ((seenMatch = seenRe.exec(chunk))) {
        const seenText = linkText(seenMatch[1]);
        const seenBare = seenText.replace(/^【|】$/g, '');
        if (!seenText || seenText.length > 16) continue;
        if (/(精|怪|俑|狼|兔|贼|龟|龙|鲨|鳌|蟹|妖)$/.test(seenBare)) continue;
        if (/^(上|下|左|右)/.test(seenText)) continue;
        playerSeen.add(seenText);
      }
    }
  }
  let headName = '';
  if (/请选择你要卖掉的物品/.test(html)) headName = '卖掉的物品';
  else {
    const bagHead = html.match(/你身上有(?!银两)([^<:：]{1,20})[:：]/);
    const buyHead = html.match(/请选择你要购买的([^<：:]{1,20})/);
    if (bagHead) headName = bagHead[1].replace(/\s+/g, '');
    else if (buyHead) headName = buyHead[1].replace(/\s+/g, '');
  }
  if (headName) {
    const nums = [];
    const numRe = />(?:\[重\])?(\d+)\./g;
    let nm;
    while ((nm = numRe.exec(html))) nums.push(Number(nm[1]));
    if (nums.length) {
      const silverM = html.match(/银两:([^<两\n]{1,20})两/);
      listSpanBy.set(id, {
        head: headName,
        first: nums[0],
        last: nums[nums.length - 1],
        silver: silverM ? silverM[1].replace(/\s+/g, '') : '',
      });
    }
  }
  if (!/请选择出口/.test(html) && /自己:/.test(html) && /普攻/.test(html)) {
    const named = fightName(html);
    const vit = html.match(/生命\((\d+)\/(\d+)\)/);
    if (named) {
      const cur = vit ? Number(vit[1]) : 0;
      const max = vit ? Number(vit[2]) : 0;
      const start = !!vit && cur === max && !/一拳|你赢了|经验\+/.test(html.slice(0, 400));
      const bare = named.replace(/^【|】$/g, '').replace(/\(虚弱\)(?:\[[^\]]+\])?$/, '').replace(/^【|】$/g, '');
      const keys = ['攻击' + named, '攻击' + bare];
      for (let k = 0; k < keys.length; k++) {
        if (keys[k] === keys[k - 1]) continue;
        if (!attackPage.has(keys[k])) attackPage.set(keys[k], []);
        attackPage.get(keys[k]).push({ id, max, start });
      }
    }
  }
  if (!html.includes('请选择出口')) {
    const cardLinks = page.links || [];
    for (let i = 0; i < cardLinks.length; i++) {
      const label = cardLinks[i][1] || '';
      if (label.indexOf('攻击') !== 0 || label.length < 3) continue;
      const raw = label.slice(2);
      const bare = raw.replace(/^【|】$/g, '');
      if (bare && !mobPage.has(bare)) mobPage.set(bare, id);
      if (raw && raw !== bare && !mobPage.has(raw)) mobPage.set(raw, id);
    }
  }
  if (html.includes('你赢了') && html.includes('揍向了')) {
    const foe = html.match(/揍向了【?([\u4e00-\u9fff]{1,12})】?/);
    const count = html.match(/任务:[^(\s<]{1,20}\((\d+)\/(\d+)\)/);
    if (foe) {
      const row = { id, n: count ? Number(count[1]) : 0 };
      if (!winByMob.has(foe[1])) winByMob.set(foe[1], []);
      winByMob.get(foe[1]).push(row);
    }
  }
}

const exitMap = new Map();
for (const [key, row] of canonical) {
  const dirs = {};
  const links = (pages[row.id] && pages[row.id].links) || [];
  for (let i = 0; i < links.length; i++) {
    const mv = String(links[i][1] || '').match(/^(上|下|左|右):(.+)$/);
    if (mv && !dirs[mv[1]]) dirs[mv[1]] = normLoc(mv[2]);
  }
  exitMap.set(key, dirs);
}
const relBy = new Map();
for (const id of Object.keys(pages)) {
  const rel = pages[id] && pages[id].rel;
  if (rel && !relBy.has(rel)) relBy.set(rel, id);
}
const nextOf = new Map();
const prevOf = new Map();
for (const id of Object.keys(pages)) {
  const links = (pages[id] && pages[id].links) || [];
  for (let i = 0; i < links.length; i++) {
    const label = links[i][1] || '';
    if (label !== '下.页' && label !== '下页') continue;
    const dest = edges[id + ':' + i];
    if (!dest || !pages[dest] || nextOf.has(id)) continue;
    nextOf.set(id, dest);
    if (!prevOf.has(dest)) prevOf.set(dest, id);
  }
}
const listNext = new Map();
const listPrev = new Map();
const listGroups = new Map();
for (const [id, span] of listSpanBy) {
  if (!listGroups.has(span.head)) listGroups.set(span.head, []);
  listGroups.get(span.head).push({ id, first: span.first, last: span.last });
}
for (const rows of listGroups.values()) {
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const nexts = [];
    const prevs = [];
    for (let j = 0; j < rows.length; j++) {
      if (rows[j].id === row.id) continue;
      if (rows[j].first === row.last + 1) nexts.push(rows[j].id);
      if (rows[j].last + 1 === row.first) prevs.push(rows[j].id);
    }
    if (nexts.length === 1) listNext.set(row.id, nexts[0]);
    if (prevs.length === 1) listPrev.set(row.id, prevs[0]);
  }
}
const silverNext = new Map();
const silverPrev = new Map();
const silverGroups = new Map();
for (const [id, span] of listSpanBy) {
  if (!span.silver || span.head === '银两') continue;
  const key = span.head + '|' + span.silver;
  if (!silverGroups.has(key)) silverGroups.set(key, []);
  silverGroups.get(key).push({ id, first: span.first, last: span.last });
}
function oneRange(arr) {
  if (!arr.length) return '';
  const key0 = arr[0].first + '-' + arr[0].last;
  for (let k = 1; k < arr.length; k++) {
    if (arr[k].first + '-' + arr[k].last !== key0) return '';
  }
  const sorted = arr.slice().sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return sorted[0].id;
}
for (const rows of silverGroups.values()) {
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const nexts = [];
    const prevs = [];
    for (let j = 0; j < rows.length; j++) {
      if (rows[j].id === row.id) continue;
      if (rows[j].first === row.last + 1) nexts.push(rows[j]);
      if (rows[j].last + 1 === row.first) prevs.push(rows[j]);
    }
    const n = oneRange(nexts);
    const p = oneRange(prevs);
    if (n && !listNext.has(row.id)) silverNext.set(row.id, n);
    if (p && !listPrev.has(row.id)) silverPrev.set(row.id, p);
  }
}
function parseSilver(s) {
  const m = String(s || '').match(/^(?:(\d+)万)?(\d+)$/);
  if (!m) return null;
  return (m[1] ? Number(m[1]) * 10000 : 0) + Number(m[2]);
}
const nearNext = new Map();
const nearPrev = new Map();
const spanRows = [];
for (const [id, span] of listSpanBy) {
  const rel = (pages[id] && pages[id].rel) || '';
  if (/-p\d+\.html$/.test(rel)) continue;
  const v = parseSilver(span.silver);
  if (v == null || !span.head) continue;
  spanRows.push({ id, head: span.head, first: span.first, last: span.last, silver: span.silver, v });
}
const spanCount = new Map();
for (let i = 0; i < spanRows.length; i++) {
  const key = spanRows[i].head + '|' + spanRows[i].silver + '|' + spanRows[i].first + '-' + spanRows[i].last;
  spanCount.set(key, (spanCount.get(key) || 0) + 1);
}
function spanKey(row) {
  return row.head + '|' + row.silver + '|' + row.first + '-' + row.last;
}
for (let i = 0; i < spanRows.length; i++) {
  const row = spanRows[i];
  if (spanCount.get(spanKey(row)) !== 1) continue;
  if (!listNext.has(row.id) && !silverNext.has(row.id)) {
    const sameNext = spanRows.some((x) => x.head === row.head && x.silver === row.silver && x.first === row.last + 1);
    if (!sameNext) {
      const nexts = spanRows.filter((x) => x.head === row.head && x.first === row.last + 1 && Math.abs(x.v - row.v) > 0 && Math.abs(x.v - row.v) <= 1500 && spanCount.get(spanKey(x)) === 1);
      const ok = nexts.filter((d) => !spanRows.some((x) => x.head === d.head && x.silver === d.silver && x.last + 1 === d.first));
      if (ok.length === 1) nearNext.set(row.id, ok[0].id);
    }
  }
  if (!listPrev.has(row.id) && !silverPrev.has(row.id)) {
    const samePrev = spanRows.some((x) => x.head === row.head && x.silver === row.silver && x.last + 1 === row.first);
    if (!samePrev) {
      const prevs = spanRows.filter((x) => x.head === row.head && x.last + 1 === row.first && Math.abs(x.v - row.v) > 0 && Math.abs(x.v - row.v) <= 1500 && spanCount.get(spanKey(x)) === 1);
      const ok = prevs.filter((d) => !spanRows.some((x) => x.head === d.head && x.silver === d.silver && x.first === d.last + 1));
      if (ok.length === 1) nearPrev.set(row.id, ok[0].id);
    }
  }
}
const nearMap = new Map();
for (const [key, dirs] of exitMap) {
  const names = Object.keys(dirs);
  for (let i = 0; i < names.length; i++) {
    const nxt = dirs[names[i]];
    if (!nxt) continue;
    if (!nearMap.has(key)) nearMap.set(key, []);
    if (!nearMap.has(nxt)) nearMap.set(nxt, []);
    nearMap.get(key).push(nxt);
    nearMap.get(nxt).push(key);
  }
}
const FISH_HUB = '渔村广场';
const STREET_HUB = '十字街头';

function coordNeighbor(loc, dir) {
  const m = String(loc || '').match(/^(.*)\((\d+),(\d+)\)$/);
  if (!m) return '';
  let x = Number(m[2]);
  let y = Number(m[3]);
  if (dir === '上') y += 1;
  else if (dir === '下') y -= 1;
  else if (dir === '左') x -= 1;
  else if (dir === '右') x += 1;
  else return '';
  if (x < 0 || y < 0) return '';
  const name = m[1] + '(' + x + ',' + y + ')';
  return canonical.has(normLoc(name)) ? name : '';
}

function chainPage(pageId, text) {
  if (text === '下.页' || text === '下页') return nextOf.get(pageId) || '';
  if (text === '上.页' || text === '上页' || text === '上一页') return prevOf.get(pageId) || '';
  if (text === '首页') {
    let cur = pageId;
    const seen = new Set();
    while (prevOf.has(cur) && !seen.has(cur)) {
      seen.add(cur);
      cur = prevOf.get(cur);
    }
    return cur !== pageId ? cur : '';
  }
  if (text === '末页') {
    let cur = pageId;
    const seen = new Set();
    while (nextOf.has(cur) && !seen.has(cur)) {
      seen.add(cur);
      cur = nextOf.get(cur);
    }
    return cur !== pageId ? cur : '';
  }
  return '';
}

function fileTurn(pageId, text) {
  const rel = (pages[pageId] && pages[pageId].rel) || '';
  const pm = rel.match(/^(.*?)-p(\d+)\.html$/);
  if (!pm) return '';
  const stem = pm[1];
  const n = Number(pm[2]);
  let to = 0;
  if (text === '下.页' || text === '下页') to = n + 1;
  else if (text === '上.页' || text === '上页' || text === '上一页') to = n - 1;
  else if (text === '首页') {
    for (let k = 1; k < n; k++) {
      if (relBy.has(stem + '-p' + k + '.html')) {
        to = k;
        break;
      }
    }
  } else if (text === '末页') {
    let best = 0;
    for (let k = 1; k < n + 80; k++) {
      if (relBy.has(stem + '-p' + k + '.html')) best = k;
    }
    to = best;
  }
  if (to < 1 || to === n) return '';
  return relBy.get(stem + '-p' + to + '.html') || '';
}

function turnPage(pageId, text) {
  const chained = chainPage(pageId, text) || fileTurn(pageId, text);
  if (chained) return chained;
  if (text === '下.页' || text === '下页') return listNext.get(pageId) || silverNext.get(pageId) || nearNext.get(pageId) || '';
  if (text === '上.页' || text === '上页' || text === '上一页') return listPrev.get(pageId) || silverPrev.get(pageId) || nearPrev.get(pageId) || '';
  if (text === '首页') {
    let cur = pageId;
    const seen = new Set();
    while (listPrev.has(cur) && !seen.has(cur)) {
      seen.add(cur);
      cur = listPrev.get(cur);
    }
    if (cur === pageId) {
      while (silverPrev.has(cur) && !seen.has(cur)) {
        seen.add(cur);
        cur = silverPrev.get(cur);
      }
    }
    const span = listSpanBy.get(cur);
    if (cur !== pageId && span && span.first === 1) return cur;
    return '';
  }
  if (text === '末页') {
    let cur = pageId;
    const seen = new Set();
    while (listNext.has(cur) && !seen.has(cur)) {
      seen.add(cur);
      cur = listNext.get(cur);
    }
    if (cur === pageId) {
      while (silverNext.has(cur) && !seen.has(cur)) {
        seen.add(cur);
        cur = silverNext.get(cur);
      }
    }
    return cur !== pageId ? cur : '';
  }
  return '';
}

function cityHub(player) {
  const start = normLoc((player && player.loc) || '村长家');
  const dist = new Map();
  const queue = [start];
  dist.set(start, 0);
  for (let q = 0; q < queue.length; q++) {
    const cur = queue[q];
    const next = nearMap.get(cur) || [];
    for (let i = 0; i < next.length; i++) {
      if (dist.has(next[i])) continue;
      dist.set(next[i], dist.get(cur) + 1);
      queue.push(next[i]);
    }
  }
  const fish = normLoc(FISH_HUB);
  const street = normLoc(STREET_HUB);
  const haveFish = dist.has(fish) && canonical.has(fish);
  const haveStreet = dist.has(street) && canonical.has(street);
  let name = '';
  if (haveFish && haveStreet) name = dist.get(fish) <= dist.get(street) ? fish : street;
  else if (haveFish) name = fish;
  else if (haveStreet) name = street;
  else if (/长安|街头|朱雀|玄武|青龙|白虎|城南|城北|东市|西市|大雁|化生|皇宫/.test(start)) name = street;
  else name = fish;
  return canonical.has(name) ? name : '';
}

function bestAttack(player, label) {
  const raw = String(label || '');
  const bare = raw.replace(/^攻击/, '').replace(/^【|】$/g, '');
  const keys = [];
  function add(k) {
    if (k && keys.indexOf(k) < 0) keys.push(k);
  }
  if (raw.indexOf('攻击') === 0) add(raw);
  add('攻击' + raw);
  add('攻击' + bare);
  add('攻击【' + bare + '】');
  const want = game.sheet(player).hp;
  let best = null;
  let backup = null;
  for (let i = 0; i < keys.length; i++) {
    const rows = attackPage.get(keys[i]);
    if (!rows) continue;
    for (let r = 0; r < rows.length; r++) {
      const row = rows[r];
      const gap = Math.abs((row.max || 0) - want);
      if (!row.start) {
        if (!backup || gap < backup.gap || (gap === backup.gap && row.id < backup.id)) {
          backup = { gap, id: row.id, name: bare };
        }
        continue;
      }
      if (!best || gap < best.gap || (gap === best.gap && row.id < best.id)) {
        best = { gap, id: row.id, name: bare };
      }
    }
  }
  return best || backup;
}

function fightName(html) {
  const hp = String(html || '').match(/(【[^<\n】]{1,24}】(?:\([^)<\n]{0,16}\))?(?:\[[^\]<\n]{1,8}\])?|[\u4e00-\u9fff]{2,12}(?:\([^)<\n]{0,40}\))?)(?:<br\s*\/?>|\s)*HP:/i);
  if (hp) return hp[1];
  const br = String(html || '').match(/(【[\u4e00-\u9fff]{1,12}】|[\u4e00-\u9fff]{1,12})\[/);
  if (br && !/^(普攻|快捷|自己|拔草|灵蛇|挥砍)/.test(br[1])) return br[1];
  return '';
}

function anyFight(label) {
  const raw = String(label || '');
  const bare = raw.replace(/^【|】$/g, '');
  const rows = attackPage.get('攻击' + raw) || attackPage.get('攻击' + bare) || attackPage.get('攻击【' + bare + '】');
  if (!rows || !rows.length) return '';
  for (let i = 0; i < rows.length; i++) if (rows[i].start) return rows[i].id;
  return rows[0].id;
}

function placeStem(loc) {
  return normLoc(loc).replace(/\(\d+,\d+\)$/, '');
}

function looseFight(label) {
  const bare = String(label || '').replace(/^【|】$/g, '');
  if (bare.length < 2) return '';
  let best = '';
  let bestLen = 99;
  for (const key of attackPage.keys()) {
    const name = String(key).replace(/^攻击/, '').replace(/^【|】$/g, '');
    if (name.length <= bare.length || name.slice(-bare.length) !== bare) continue;
    if (name.length >= bestLen) continue;
    const id = anyFight(name);
    if (!id) continue;
    best = id;
    bestLen = name.length;
  }
  return best;
}

function buildMobFallback() {
  const placeDonor = new Map();
  for (const [id, names] of sceneMob) {
    const stem = placeStem((pages[id] && pages[id].loc) || '');
    if (!stem || placeDonor.has(stem)) continue;
    for (let i = 0; i < names.length; i++) {
      const hit = anyFight(names[i]);
      if (hit) { placeDonor.set(stem, hit); break; }
    }
  }
  for (const [id, names] of sceneMob) {
    let donor = '';
    for (let i = 0; i < names.length; i++) {
      const hit = anyFight(names[i]);
      if (hit) { donor = hit; break; }
    }
    if (!donor) {
      const stem = placeStem((pages[id] && pages[id].loc) || '');
      donor = (stem && placeDonor.get(stem)) || '';
    }
    for (let i = 0; i < names.length; i++) {
      const bare = names[i].replace(/^【|】$/g, '');
      if (anyFight(names[i]) || anyFight(bare)) continue;
      const use = looseFight(bare) || donor;
      if (!use) continue;
      if (!mobFallback.has(names[i])) mobFallback.set(names[i], use);
      if (!mobFallback.has(bare)) mobFallback.set(bare, use);
    }
  }
}

function fightFoe(pageId) {
  const here = pages[pageId];
  const links = (here && here.links) || [];
  let fight = false;
  for (let i = 0; i < links.length; i++) {
    if (links[i][1] === '普攻' || links[i][1] === '查看') fight = true;
  }
  if (!fight) return '';
  let html = '';
  try { html = readPage(pageId); } catch (e) { html = ''; }
  const named = fightName(html);
  return named ? named.replace(/^【|】$/g, '').replace(/\(虚弱\)(?:\[[^\]]+\])?$/, '').replace(/^【|】$/g, '') : '';
}

const EQUIP_NAMES = new Set(['短剑', '鱼巾', '破皮靴', '牛皮鞋', '〖玄冰头盔〗']);
const HEAL_NAMES = new Set(['饭团', '清酒', '金创药', '云南白药', '混元丹', '灵丹', '桂花酒', '冰糖葫芦', '红苹果', '猕猴桃干', '苹果', '精灵果', '【精灵果】']);
const BOOK_NAMES = new Set(['回城卷', '打猎心得', '宠物指南', '【休战符】', '【剧场票】']);
const QUEST_ITEM_NAMES = new Set(['村长的信', '〖妖气石〗', '妖气的结晶']);

function bagKind(name) {
  if (EQUIP_NAMES.has(name)) return 'equip';
  if (/蟠桃|礼包/.test(name)) return 'other';
  if (HEAL_NAMES.has(name) || /药$|丹|酒$|葫芦|苹果|果$|箱$/.test(name)) return 'heal';
  if (BOOK_NAMES.has(name) || (/卷|符|票/.test(name) && name.indexOf('经验卷') < 0)) return 'book';
  if (/宝石|镶/.test(name) && name.indexOf('箱') < 0) return 'gem';
  if (QUEST_ITEM_NAMES.has(name) || /的信|妖气|令$/.test(name)) return 'quest';
  return 'other';
}

function bagNames(player, tab) {
  const query = tab === 'find' ? String(player.bagQuery || '') : '';
  const names = Object.keys(player.items || {}).filter((name) => {
    if (!((player.items[name] || 0) > 0)) return false;
    if (query) return name.indexOf(query) >= 0;
    if (tab === 'all') return true;
    return bagKind(name) === tab;
  });
  return names;
}

function bagSentence(tab, count) {
  const word = {
    all: '物品',
    equip: '装备',
    gem: '镶物',
    heal: '药品',
    book: '书籍',
    quest: '任务',
    other: '其它',
    find: '物品',
  }[tab] || '物品';
  if (tab === 'other') {
    return count ? '你身上有其它物品:' : '你身上没有任何其它';
  }
  if (!count && tab !== 'all' && tab !== 'find' && tab !== 'equip' && tab !== 'heal') {
    return '你身上没有任何' + word;
  }
  if (!count && (tab === 'gem' || tab === 'book' || tab === 'quest')) return '你身上没有任何' + word;
  if (!count && tab !== 'all' && tab !== 'find') return '你身上没有任何' + word;
  return '你身上有' + word + ':';
}

function shortcutSlot(pageId, index, text) {
  const links = (pages[pageId] && pages[pageId].links) || [];
  let n = 0;
  for (let i = 0; i <= index; i++) {
    if ((links[i][1] || '') === text) n += 1;
  }
  if (text === '快捷') return n + 1;
  if (text === '快捷(宠物)') return n + 7;
  return 0;
}

function hotkeysOf(player) {
  const blank = { 1: '普攻', 2: '', 3: '', 4: '', 5: '', 6: '', 7: '', 8: '', 9: '' };
  if (!player) return blank;
  if (!player.hotkeys) player.hotkeys = blank;
  return player.hotkeys;
}

function hotkeyHtml(player) {
  const book = hotkeysOf(player);
  const lines = ['[战斗场景快捷键设置]<br>'];
  for (let i = 1; i <= 9; i++) {
    const label = book[i] || '选择';
    const title = i >= 8 ? '快捷键' + i + '(宠物)' : '快捷键' + i;
    lines.push(title + ':<a href="gCmd.do?cmd=hold" data-act="hotkey:' + i + '">' + game.esc(label) + '</a><br>');
  }
  lines.push('<a href="gCmd.do?cmd=hold" accesskey="0">返回游戏</a><br>');
  return wrapBody(lines.join('\n'));
}

function hotkeyPickHtml(player) {
  const names = ['普攻', '捕捉', '挥砍', '灵蛇', '拔草'];
  const lines = [
    '技能 <a href="gCmd.do?cmd=hold">药品</a> <a href="gCmd.do?cmd=hold">装备</a> <a href="gCmd.do?cmd=hold">其它</a><br>',
    '请选择指定的技能作为快捷键以便在战斗中直接使用<br>',
  ];
  for (let i = 0; i < names.length; i++) {
    const name = names[i];
    const label = name === '普攻' ? '普攻' : name + '(1)';
    lines.push('<a href="gCmd.do?cmd=hold" data-act="sethot:' + name + '">' + label + '</a><br>');
  }
  lines.push('<a href="gCmd.do?cmd=hold">返回快捷键设置</a><br>');
  lines.push('<a href="gCmd.do?cmd=hold" accesskey="0">返回游戏</a><br>');
  return wrapBody(lines.join('\n'));
}

const WORRY_ID = 'qd-worry';
pages[WORRY_ID] = {
  rel: 'quests/村长的担心',
  loc: '',
  links: [['', '返回任务列表', 0], ['', '返回游戏', 0]],
};
htmlExtra.set(WORRY_ID, [
  '<?xml version="1.0" encoding="UTF-8"?>',
  '<!DOCTYPE html PUBLIC "-//WAPFORUM//DTD XHTML Mobile 1.0//EN" "http://www.wapforum.org/DTD/xhtml-mobile10.dtd">',
  '<html xmlns="http://www.w3.org/1999/xhtml">',
  '<head><title>西游情人谷(18~20区)</title>',
  '<link href="game.css" type="text/css" rel="stylesheet"/>',
  '</head><body><p>[我的任务]<br>',
  '村长的担心(新)<br>',
  '村长<br>',
  '跟村长说话<br>',
  '<a href="gCmd.do?cmd=hold">返回任务列表</a><br>',
  '----------<br>',
  '<a href="gCmd.do?cmd=hold">返回游戏</a><br>',
  '</p></body></html>',
].join('\n'));

const crabDetail = findRel('quest-pages/q003-s01-1_螃蟹泛滥_新_.html');
if (crabDetail) questPage.set('螃蟹泛滥(新)', crabDetail);

function wrapBody(inner) {
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE html PUBLIC "-//WAPFORUM//DTD XHTML Mobile 1.0//EN" "http://www.wapforum.org/DTD/xhtml-mobile10.dtd">',
    '<html xmlns="http://www.w3.org/1999/xhtml">',
    '<head><title>西游情人谷(18~20区)</title>',
    '<link href="game.css" type="text/css" rel="stylesheet"/>',
    '</head><body><p>',
    inner,
    '</p></body></html>',
  ].join('\n');
}

function publishPage(id, html) {
  pages[id] = { rel: 'generated/' + id, loc: '', links: parseAnchors(html) };
  htmlExtra.set(id, html);
  return id;
}

function itemDetailHtml(name, extra) {
  const lines = [
    '[我的物品]<br>',
    game.esc(name) + '<br>',
    '<a href="gCmd.do?cmd=hold">使用</a><br>',
  ];
  if (extra) lines.push(game.esc(extra) + '<br>');
  lines.push('<a href="gCmd.do?cmd=hold">返回列表</a><br>');
  lines.push('<a href="gCmd.do?cmd=hold" accesskey="0">返回游戏</a><br>');
  return wrapBody(lines.join('\n'));
}

function hintHtml(line) {
  return wrapBody(
    '<font color="red">【' + game.esc(line) + '】</font><br>\n'
    + '<a href="gCmd.do?cmd=hold" accesskey="0">返回游戏</a><br>'
  );
}

function questBlurbHtml(title, line) {
  return wrapBody([
    '[我的任务]<br>',
    game.esc(title) + '<br>',
    '<font color="red">【' + game.esc(line) + '】</font><br>',
    '<a href="gCmd.do?cmd=hold">返回任务列表</a><br>',
    '----------<br>',
    '<a href="gCmd.do?cmd=hold" accesskey="0">返回游戏</a><br>',
  ].join('\n'));
}

const SKILL_INFO = {
  '捕捉': { coef: 1, blurb: '', extra: '' },
  '挥砍': { coef: 2, blurb: '东海渔村强壮的渔夫多年的打猎心得', extra: '造成20~25点额外伤害' },
  '灵蛇': { coef: 5, blurb: '灵蛇出洞 霸王枪法第一卷', extra: '攻击一个敌人，基础伤害300点，附加造成自身物理攻击上限0.35倍的额外伤害' },
  '拔草': { coef: 4, weapon: '枪', blurb: '拔草寻蛇 霸王枪法第二卷', extra: '攻击多个目标，基础伤害200点，附加造成自身物理攻击上限0.2倍的额外伤害' },
};
const CAST_PAGE = { '挥砍': 'cast-slash', '灵蛇': 'cast-snake', '拔草': 'cast-grass' };

function skillHtml(player) {
  const learned = (player && player.skills) || [];
  const order = ['捕捉', '挥砍', '灵蛇', '拔草'].filter((name) => learned.indexOf(name) >= 0);
  let view = player && player.skillView;
  if (order.indexOf(view) < 0) view = order[0] || '';
  const lines = ['[我的技能]<br>'];
  if (player && player.skillFlash) lines.push(game.esc(player.skillFlash) + '<br>');
  if (!view) {
    lines.push('<a href="gCmd.do?cmd=hold" accesskey="0">返回游戏</a><br>');
    return wrapBody(lines.join('\n'));
  }
  const info = SKILL_INFO[view] || { coef: 1, blurb: '', extra: '' };
  const isDefault = player.defaultSkill === view;
  lines.push(game.esc(view) + (isDefault ? '(默认)' : '') + '<br>');
  if (info.blurb) lines.push(game.esc(info.blurb) + '<br>');
  if (info.extra) lines.push(game.esc(info.extra) + '<br>');
  lines.push('技能等级:1<br>');
  lines.push('伤害系数:' + info.coef + '<br>');
  lines.push('兵器类型:' + (info.weapon || '任意') + '<br>');
  lines.push('技能熟练度:0<br>');
  lines.push('<a href="gCmd.do?cmd=hold">查看被动心法</a><br>');
  lines.push('=====================<br>');
  lines.push('<a href="gCmd.do?cmd=hold">' + (isDefault ? '撤消默认' : '设为默认') + '</a> <a href="gCmd.do?cmd=hold">废除</a><br>');
  lines.push('<a href="gCmd.do?cmd=hold">自创新技能</a><br>');
  lines.push('----------<br>');
  for (let i = 0; i < order.length; i++) {
    const name = order[i];
    const mark = (i + 1) + '.' + name + '(1)' + (player.defaultSkill === name ? '(默认)' : '');
    if (name === view) lines.push(game.esc(mark) + '<br>');
    else lines.push('<a href="gCmd.do?cmd=hold">' + game.esc(mark) + '</a><br>');
  }
  lines.push('----------<br>');
  lines.push('<a href="gCmd.do?cmd=hold">我的状态</a><br>');
  lines.push('<a href="gCmd.do?cmd=hold" accesskey="0">返回游戏</a><br>');
  return wrapBody(lines.join('\n'));
}

publishPage('item-book', itemDetailHtml('打猎心得', '东海渔村强壮的渔夫多年的打猎心得'));
publishPage('item-pet', itemDetailHtml('宠物指南', ''));
publishPage('qd-fisher', questBlurbHtml('找强壮的渔夫', '到漁舍跟强壮的渔夫说话'));
publishPage('qd-book', questBlurbHtml('使用打猎心得', '使用打猎心得，跟强壮的渔夫说话'));
publishPage('qd-use-fisher', hintHtml('使用打猎心得，跟强壮的渔夫说话'));
publishPage('qd-use-chief', hintHtml('使用打猎心得，到村长家跟村长说话'));
publishPage('skills', skillHtml(null));
itemPage.set('打猎心得', 'item-book');
itemPage.set('宠物指南', 'item-pet');

function questDetailId(name) {
  if (name === '村长的担心(新)') return WORRY_ID;
  if (name === '找强壮的渔夫') return 'qd-fisher';
  if (name === '使用打猎心得') return 'qd-book';
  if (questPage.has(name)) return questPage.get(name);
  return '';
}

function sceneFor(player) {
  const key = (player && player.loc) || '村长家';
  const hit = canonical.get(key);
  if (hit) return hit.id;
  return gameId;
}

function cleanLine(s) {
  return decodeText(String(s).replace(/<[^>]+>/g, '')).replace(/\u00a0/g, ' ').replace(/\s+/g, '');
}

function aroundLink(html, index) {
  const re = /<a\b[^>]*>[\s\S]*?<\/a>/gi;
  const marks = [];
  let m;
  while ((m = re.exec(html))) marks.push({ start: m.index, end: m.index + m[0].length });
  if (!marks[index]) return null;
  const start = marks[index].start;
  const end = marks[index].end;
  const prevBr = html.lastIndexOf('<br', start);
  const from = prevBr < 0 ? html.indexOf('<p') : html.indexOf('>', prevBr) + 1;
  const nextBr = html.indexOf('<br', end);
  const to = nextBr < 0 ? html.length : nextBr;
  return {
    before: cleanLine(html.slice(Math.max(0, from), start)),
    after: cleanLine(html.slice(end, to)),
  };
}

function parseDeal(before, after) {
  const paren = String(before || '').match(/^(.*?)[（(]([【〖][^】〗]+[】〗])x(\d+)[）)]$/);
  if (paren) {
    let gainName = '';
    const gainItem = paren[1].match(/[【〖][^】〗]+[】〗]/);
    if (gainItem) gainName = gainItem[0];
    else gainName = paren[1].replace(/[★*]/g, '').replace(/^.*?购买/, '');
    if (gainName && gainName !== paren[2]) {
      return { pay: paren[2], payN: Number(paren[3]), gain: gainName, gainN: 1 };
    }
  }
  const use = String(before || '').match(/使用([【〖][^】〗]+[】〗])兑换([【〖][^】〗]+[】〗])x(\d+)/);
  if (use) return { pay: use[1], payN: 1, gain: use[2], gainN: Number(use[3]) };
  const cost = String(before || '').match(/([【〖][^】〗]+[】〗])x(\d+)$/);
  if (cost) {
    const head = before.slice(0, cost.index).replace(/[-—–]+/g, '').replace(/[（(]\d+[）)]/g, '');
    const gainItem = head.match(/[【〖][^】〗]+[】〗]/);
    if (gainItem && gainItem[0] !== cost[1]) {
      return { pay: cost[1], payN: Number(cost[2]), gain: gainItem[0], gainN: 1 };
    }
  }
  const rightParen = String(after || '').match(/^[（(]([【〖][^】〗]+[】〗])x(\d+)[）)]/);
  const left = String(before || '').match(/([【〖][^】〗]+[】〗])x(\d+)$/);
  if (rightParen) {
    const gainItem = (left && left[1]) || ((String(before || '').match(/[【〖][^】〗]+[】〗]/) || [])[0]);
    const gainN = left ? Number(left[2]) : 1;
    if (gainItem && gainItem !== rightParen[1]) {
      return { pay: rightParen[1], payN: Number(rightParen[2]), gain: gainItem, gainN: gainN };
    }
  }
  const rightItem = String(after || '').match(/^([【〖][^】〗]+[】〗])(?:x(\d+))?/);
  if (left && rightItem && left[1] !== rightItem[1]) {
    return {
      pay: rightItem[1],
      payN: rightItem[2] ? Number(rightItem[2]) : 1,
      gain: left[1],
      gainN: Number(left[2]),
    };
  }
  return null;
}

function applyDeal(player, deal) {
  if (!player || !deal) return false;
  const items = player.items || (player.items = {});
  const paySilver = deal.pay === '银两';
  const have = paySilver ? (player.silver || 0) : (items[deal.pay] || 0);
  if (have < deal.payN) return false;
  if (paySilver) player.silver -= deal.payN;
  else {
    items[deal.pay] -= deal.payN;
    if (items[deal.pay] <= 0) delete items[deal.pay];
  }
  items[deal.gain] = (items[deal.gain] || 0) + deal.gainN;
  return true;
}

function exchangeDeal(pageId, index) {
  let html = '';
  try { html = readPage(pageId); } catch (e) { return null; }
  const ctx = aroundLink(html, index);
  if (!ctx) return null;
  return parseDeal(ctx.before, ctx.after);
}

function claimTarget(player, line) {
  if (!player.claimed) player.claimed = {};
  const day = game.clockNow().stamp.slice(0, 10);
  const done = findRel('quest-pages/q686-如意特权_领取_0_领取_.html');
  if (/vip仙丹[（(]血[）)]/.test(line)) {
    if (player.claimed['vip-blood'] === day) return done || 'stay';
    player.claimed['vip-blood'] = day;
    return findRel('quest-pages/q684-如意特权_领取_0_领取_.html') || 'stay';
  }
  if (/vip仙丹[（(]防[）)]/.test(line)) {
    if (player.claimed['vip-def'] === day) return done || 'stay';
    player.claimed['vip-def'] = day;
    return findRel('quest-pages/q685-如意特权_领取_1_领取_.html') || 'stay';
  }
  if (/仓库上限/.test(line)) {
    if (player.claimed['vip-wh'] === day) return done || 'stay';
    player.claimed['vip-wh'] = day;
    player.warehouseMax = (player.warehouseMax || 1075) + 10000;
    return 'stay';
  }
  const levelPages = [
    [/(?:^|[^0-9])10级|绝版法宝/, 'quest-pages/q081-10级法宝_领取.html', 'lv10'],
    [/(?:^|[^0-9])20级/, 'quest-pages/q168-20级奖励_20级领取.html', 'lv20'],
    [/(?:^|[^0-9])30级/, 'quest-pages/q316-30级奖励_30级领取.html', 'lv30'],
    [/(?:^|[^0-9])40级/, 'quest-pages/q541-40级领取_领取.html', 'lv40'],
    [/(?:^|[^0-9])50级/, 'quest-pages/q703-50级领取仙魔灵丹_领取.html', 'lv50'],
    [/(?:^|[^0-9])79级/, 'quest-pages/q782-79级领取_领取.html', 'lv79'],
    [/(?:^|[^0-9])60级/, 'quest-pages/q782-79级领取_领取.html', 'lv60'],
  ];
  for (let i = 0; i < levelPages.length; i++) {
    if (!levelPages[i][0].test(line)) continue;
    const key = levelPages[i][2];
    if (player.claimed[key] === 'once') return 'stay';
    player.claimed[key] = 'once';
    return findRel(levelPages[i][1]) || 'stay';
  }
  return '';
}

function parseWan(s) {
  const m = String(s || '').match(/^(?:(\d+)万)?(\d+)$/);
  if (!m) return 0;
  return (m[1] ? Number(m[1]) * 10000 : 0) + Number(m[2]);
}

function finishBuy(player, count) {
  const buy = player && player.buy;
  const n = Math.floor(Number(count) || 0);
  if (!buy || n < 1) return 'buy-now';
  const cost = buy.unit * n;
  if ((player.silver || 0) < cost) return 'buy-now';
  player.silver -= cost;
  const items = player.items || (player.items = {});
  items[buy.name] = (items[buy.name] || 0) + n;
  player.buyFlash = '你花了' + cost + '两银两购买了' + buy.name + 'x' + n;
  return buy.from && pages[buy.from] ? buy.from : (shopAllId || 'buy-now');
}

function buyHtml(player) {
  const buy = (player && player.buy) || { name: '', unit: 0 };
  const lines = [
    '[我的物品]<br>',
    game.esc(buy.name) + '<br>',
    '你身上有银两:' + ((player && player.silver) || 0) + '两<br>',
    '负重:' + ((player && player.carry) || 0) + '/' + ((player && player.carryMax) || 21000) + '<br>',
    '<a href="gCmd.do?cmd=hold">购买+5</a><br>',
    '<a href="gCmd.do?cmd=hold">购买+10</a><br>',
    '<a href="gCmd.do?cmd=hold">购买+20</a><br>',
    '<form action="gCmd.do?cmd=hold" method="post">',
    '请输入你要购买的数量：<input name="count" type="text" value="1" maxlength="5"><br>',
    '<input name="submit" type="submit" title="购买" value="购买">',
    '</form><br>',
    '<a href="gCmd.do?cmd=hold">返回列表</a><br>',
    '<a href="gCmd.do?cmd=hold" accesskey="0">返回游戏</a><br>',
  ];
  return wrapBody(lines.join('\n'));
}

function equipPickHtml(player) {
  const slot = (player && player.equipPick) || '';
  const lines = ['[我的装备]<br>', game.esc(slot) + '<br>'];
  const names = Object.keys((player && player.items) || {});
  for (let i = 0; i < names.length; i++) {
    const name = names[i];
    if (!(player.items[name] > 0)) continue;
    if (SLOT_OF[name] !== slot) continue;
    lines.push('<a href="gCmd.do?cmd=hold" data-act="equip:' + game.esc(name) + '">' + game.esc(name) + '</a><br>');
  }
  lines.push('<a href="gCmd.do?cmd=hold">返回</a><br>');
  lines.push('<a href="gCmd.do?cmd=hold" accesskey="0">返回游戏</a><br>');
  return wrapBody(lines.join('\n'));
}

const SLOT_OF = {
  '短剑': '兵器',
  '鱼巾': '头戴',
  '破皮靴': '脚穿',
  '牛皮鞋': '脚穿',
  '〖玄冰头盔〗': '头戴',
};

function directionShown(pageId, text) {
  const links = (pages[pageId] && pages[pageId].links) || [];
  for (let i = 0; i < links.length; i++) {
    if ((links[i][1] || '') !== text) continue;
    if (edges[pageId + ':' + i]) return true;
  }
  const mv = String(text).match(/^(上|下|左|右):(.+)$/);
  if (mv) return !!canonical.get(normLoc(mv[2]));
  if (/^(上|下|左|右)$/.test(text)) {
    const loc = normLoc((pages[pageId] && pages[pageId].loc) || '');
    if (!loc) return false;
    const named = (exitMap.get(loc) || {})[text];
    const destName = named || coordNeighbor(loc, text);
    return !!(destName && canonical.get(normLoc(destName)));
  }
  return true;
}

function hideDeadDirections(html, pageId) {
  if (!pages[pageId]) return html;
  return html.replace(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi, (full, attrs, inner) => {
    const text = linkText(inner);
    if (!/^(?:上|下|左|右)(?::|$)/.test(text)) return full;
    if (directionShown(pageId, text)) return full;
    return '';
  });
}

function playerCardId(name) {
  const recorded = featureGoto.get('who:' + name);
  if (recorded && pages[recorded]) return recorded;
  const id = 'who-' + crypto.createHash('md5').update(String(name)).digest('hex').slice(0, 10);
  if (!pages[id]) {
    publishPage(id, wrapBody(
      '昵称:' + game.esc(name) + '<br>\n等级:<br>\n门派:<br>\n' +
      '<a href="gCmd.do?cmd=hold">返回</a><br>\n' +
      '<a href="gCmd.do?cmd=hold" accesskey="0">返回游戏</a><br>'
    ));
  }
  return id;
}

function monsterViewId(name) {
  const bare = String(name || '').replace(/^【|】$/g, '');
  if (viewPage.has(name)) return viewPage.get(name);
  if (viewPage.has(bare)) return viewPage.get(bare);
  const id = 'mv-' + crypto.createHash('md5').update(bare).digest('hex').slice(0, 10);
  if (!pages[id]) {
    const fight = anyFight(bare);
    let hp = '';
    if (fight) {
      let html = '';
      try { html = readPage(fight); } catch (e) { html = ''; }
      const row = html.match(/HP:([^<\n]{1,40})/);
      const vit = html.match(/生命\(\d+\/(\d+)\)/);
      if (row) hp = row[1].split(',')[0].split('-')[0].replace(/&nbsp;/g, '').trim();
      else if (vit) hp = vit[1];
    }
    const lines = [game.esc(bare) + '<br>'];
    if (hp) lines.push('体力:' + game.esc(hp) + '/' + game.esc(hp) + '<br>');
    lines.push('<a href="gCmd.do?cmd=hold">返回战斗</a><br>');
    lines.push('<a href="gCmd.do?cmd=hold">我的状态</a><br>');
    publishPage(id, wrapBody(lines.join('\n')));
  }
  viewPage.set(bare, id);
  return id;
}

function applyHud(html, player) {
  if (!player) return html;
  if (html.indexOf('杀戮') >= 0) {
    if (player.pk) html = html.replace(/杀戮:\s*关\s*\/\s*(<a\b[^>]*>)\s*开/g, '杀戮:开/$1关');
  }
  if (html.indexOf('基础操作') < 0) return html;
  if (!player.hudOff) return html.replace(/基础操作显示/g, '基础操作屏蔽');
  html = html.replace(/基础操作屏蔽/g, '基础操作显示');
  const mark = html.indexOf('基础操作显示');
  if (mark < 0) return html;
  const lineBreak = html.lastIndexOf('<br', mark);
  const lineStart = lineBreak < 0 ? mark : html.indexOf('>', lineBreak) + 1;
  const tail = html.slice(mark);
  const endRel = tail.search(/游戏首页|小Q报时|-{5,}/);
  const end = endRel < 0 ? html.length : mark + endRel;
  return html.slice(0, lineStart) + '<a href="gCmd.do?cmd=hold">基础操作显示</a><br>\n' + html.slice(end);
}

function bestTalk(text) {
  const key = talkKey(text);
  if (!key || key.length < 2) return '';
  const file = talkFile.get(key);
  if (!file) return '';
  return ensureCraft('quest-pages/' + file) || '';
}

function routePlayer(session, hit) {
  const player = session.player;
  if (!player || !player.entered) return '';
  let text = (hit && (hit.text || hit.orig)) || '';
  const act = (hit && hit.act) || '';
  const move = text.match(/^(?:上|下|左|右):(.+)$/);
  if (move) {
    const dest = canonical.get(normLoc(move[1]));
    if (dest) return dest.id;
  }
  if (text === '状态' || text === '我的状态') return statusId;
  if (text === '领取' || text === '【领取】') {
    const edge = hit.index >= 0 ? (edges[hit.pageId + ':' + hit.index] || '') : '';
    if (!(edge && pages[edge])) {
      let html = '';
      try { html = readPage(hit.pageId); } catch (e) { html = ''; }
      const ctx = aroundLink(html, hit.index);
      const dest = claimTarget(player, (ctx && ctx.before) || '');
      if (dest === 'stay') return hit.pageId;
      if (dest && pages[dest]) return dest;
      return hit.pageId;
    }
  }
  if (text === '返回列表' && hit.pageId === 'buy-now' && player.buy && player.buy.from && pages[player.buy.from]) {
    return player.buy.from;
  }
  if (text === '物品' || text === '我的物品' || text === '返回列表') return bagId;
  if (text === '返回任务列表') return questId;
  if (text === '任务') {
    if (bagPages.has(hit.pageId) || String(hit.pageId).indexOf('bag-') === 0) return 'bag-quest';
    return questId;
  }
  if (text === '快速回城') {
    const hub = cityHub(player);
    if (hub) {
      const items = player.items || (player.items = {});
      if ((items['回城卷'] || 0) > 0) {
        items['回城卷'] -= 1;
        if (items['回城卷'] <= 0) delete items['回城卷'];
        player.returnFlash = '失去回城卷x1';
      }
      player.fighting = '';
      player.loc = hub;
      const dest = canonical.get(hub);
      if (dest) return dest.id;
    }
  }
  if (text === '商城' && mallId) return mallId;
  if (text === '最新活动' && newsId) return newsId;
  if (text === '玩法交流中心' && talkHubId) return talkHubId;
  if (text === '快速开始！' && fastStartId) return fastStartId;
  if (text === '成就' && achieveId) return achieveId;
  if (text === '如意特权大使' && vipNpcId) return vipNpcId;
  if ((text === '【转职-将军府大将军】' || text === '【转职】将军府大将军') && qinJobId) return qinJobId;
  if (text === '【转职-一路向西】' && westJobIds.length) {
    const flags = player.flags || (player.flags = {});
    const step = flags.westStep || 0;
    const idx = Math.min(step, westJobIds.length - 1);
    if (idx === westCrystalAt) {
      const items = player.items || (player.items = {});
      const have = items['【冰晶】'] || 0;
      if (have < 2) return westJobIds[idx - 1] || hit.pageId;
      if (!flags.westCrystal) {
        flags.westCrystal = true;
        items['【冰晶】'] = have - 2;
        if (items['【冰晶】'] <= 0) delete items['【冰晶】'];
      }
    }
    if (idx === westAppleAt && !flags.westApple) {
      flags.westApple = true;
      const items = player.items || (player.items = {});
      items['红苹果'] = (items['红苹果'] || 0) + 1;
    }
    if (step < westJobIds.length - 1) flags.westStep = step + 1;
    return westJobIds[idx];
  }
  if (text.indexOf('攻击') !== 0 && text.indexOf('秦琼') >= 0 && text.indexOf('79') >= 0 && qinId) return qinId;
  if (text.indexOf('攻击') !== 0 && text.indexOf('程咬金') >= 0) {
    const flags = player.flags || (player.flags = {});
    if (!flags.metCheng && chengId) {
      flags.metCheng = true;
      return chengId;
    }
    if (!flags.metChengLater && chengLaterId) {
      flags.metChengLater = true;
      return chengLaterId;
    }
    if (chengCrystalId) return chengCrystalId;
    if (chengLaterId) return chengLaterId;
    if (chengId) return chengId;
  }
  if (text === '桂树') {
    const here = pages[hit.pageId] || {};
    const hereRel = here.rel || '';
    const hereLoc = here.loc || '';
    if (hereLoc.indexOf('桂花林') >= 0 || hereRel.indexOf('桂花林') >= 0) return hit.pageId;
    const grove = canonical.get('桂花林');
    if (grove) {
      player.fighting = '';
      player.loc = '桂花林';
      return grove.id;
    }
    return hit.pageId;
  }
  if (text === '【查看已接任务】' || text === '查看已接任务') return questId;
  if (featureGoto.has(text)) return featureGoto.get(text);
  if (text === '我的装备') return equipId;
  if (text === '装备') {
    let statusHtml = '';
    try { statusHtml = readPage(hit.pageId); } catch (e) { statusHtml = ''; }
    if (statusHtml.indexOf('杀戮') >= 0 && statusHtml.indexOf('技能') >= 0) return equipId;
  }
  if (text === '技能') {
    const learned = player.skills || [];
    player.skillView = player.defaultSkill && learned.indexOf(player.defaultSkill) >= 0
      ? player.defaultSkill
      : (learned[0] || '');
    player.skillFlash = '';
    return 'skills';
  }
  if (CAST_PAGE[text] && game.hasSkill(player, text)) {
    const here = pages[hit.pageId];
    const onFight = player.fighting || (here && (here.links || []).some((link) => link[1] === '普攻'));
    if (onFight) {
      if (!player.fighting) player.fighting = '战斗';
      player.fightBack = hit.pageId || '';
      player.fightPage = player.fightBack;
      return CAST_PAGE[text];
    }
  }
  const skillLink = String(text).match(/^(?:\d+\.)?(挥砍|捕捉|灵蛇|拔草)(?:\(\d+\))?(?:\(默认\))?$/);
  if (skillLink && game.hasSkill(player, skillLink[1])) {
    player.skillView = skillLink[1];
    player.skillFlash = '';
    return 'skills';
  }
  if (text === '设为默认' && player.skillView === '挥砍' && game.hasSkill(player, '挥砍')) {
    player.defaultSkill = '挥砍';
    player.skillView = '挥砍';
    player.skillFlash = '你设置挥砍为默认技能';
    return 'skills';
  }
  if (text === '返回' && hit.pageId === 'hotkey-pick') return 'hotkeys';
  if (text === '返回快捷键设置') return 'hotkeys';
  if (text === '返回' && hit.pageId === 'equip-pick') return equipId;
  if (text === '刷新' || text === '返回游戏' || text === '返回场景') {
    if (text === '返回游戏' || text === '返回场景') player.fighting = '';
    return sceneFor(player);
  }
  if (/^查看地图/.test(text)) {
    const key = player.loc || '村长家';
    if (mapByLoc.has(key)) return mapByLoc.get(key);
    return ensureMap(key, 'ns');
  }
  if (text === '放大' || text === '横向扩展显示' || text === '纵向扩展显示' || text === '缩小') {
    const edged = hit.index >= 0 && !!edges[hit.pageId + ':' + hit.index];
    if (!edged) {
      const here = pages[hit.pageId] || {};
      const key = here.mapKey || player.loc || '村长家';
      const mode = text === '放大' ? 'zoom' : (text === '横向扩展显示' ? 'ew' : 'ns');
      return ensureMap(key, mode);
    }
  }
  const named = text.match(/^(?:\d+\.)(.+?)x\d+$/);
  if (named && itemPage.has(named[1])) return itemPage.get(named[1]);
  if (act.indexOf('look:') === 0 && itemPage.has(act.slice(5))) return itemPage.get(act.slice(5));
  if (act.indexOf('quest:') === 0) return questDetailId(act.slice(6));
  const qname = text.replace(/^\d+\./, '').trim();
  if (qname && player.quests && player.quests.indexOf(qname) >= 0) {
    const detail = questDetailId(qname);
    if (detail) return detail;
  }
  if (text === '未接') return 'board';
  if (text === '支线' || text === '每日' || text === '赏金' || text === '副本' || text === '关键') return 'board-' + text;
  if (text.indexOf('存钱罐') >= 0 && player.level < 60) return relPage('quest-pages/q018-村长家_村长的存钱罐.html');
  const opened = world.openQuest(text);
  if (opened && /支|每日|赏金|副本|转职/.test(text)) {
    if (!player.quests) player.quests = [];
    if (player.quests.indexOf(text) < 0) player.quests.push(text);
    return opened;
  }
  if (text === '污水源') {
    const items = player.items || (player.items = {});
    const have = items['〖妖气石〗'] || 0;
    const got = items['妖气的结晶'] || 0;
    const well = relPage('quest-pages/q580-污水源_污水源.html');
    if (have >= 1 && got < 4 && well) {
      items['〖妖气石〗'] = have - 1;
      if (items['〖妖气石〗'] <= 0) delete items['〖妖气石〗'];
      items['妖气的结晶'] = got + 1;
      return well;
    }
    return hit.pageId;
  }
  if (text === '卖东西') {
    const recorded = ensureCraft('quest-pages/q805-杂货_卖东西_卖东西.html');
    if (recorded) return recorded;
    return 'sell';
  }
  if (text === '香客' || text === '张果老(开封传送)' || text === '李白(国家传送)') {
    const talked = bestTalk(text);
    if (talked) return talked;
  }
  if (text === '返回列表') return 'sell';
  if (text === '睡觉（10万银两）') {
    if ((player.silver || 0) < 100000 && sleepPoorId) return sleepPoorId;
    return '';
  }
  const sold = String(text).match(/^(?:\d+\.)(.+)\((\d+)两x\d+\)$/);
  if (sold && sellPrice.has(sold[1])) {
    const name = sold[1];
    const formId = sellFormBy.get(name);
    if (formId && pages[formId]) return formId;
    const unit = sellPrice.get(name);
    const n = (player.items && player.items[name]) || 0;
    if (n > 0 && unit > 0) {
      const gross = unit * n;
      const pay = Math.floor(gross / 10);
      delete player.items[name];
      const slots = player.equip || {};
      for (const slot of Object.keys(slots)) {
        if (slots[slot] === name) delete slots[slot];
      }
      player.silver = (player.silver || 0) + pay;
      player.sellNote = '你卖掉了' + name + 'x' + n + '，物品原价值' + gross + '两银两，折价后获得了' + pay + '两银两';
      return 'sell-done';
    }
    return 'sell';
  }
  if (text === '全部' && shopPages.has(hit.pageId) && shopAllId) return shopAllId;
  const bagTabNow = { '全部': 'all', '镶物': 'gem', '药品': 'heal', '书籍': 'book', '其它': 'other' }[text];
  if (bagTabNow) return 'bag-' + bagTabNow;
  if (text === '装备' && (bagPages.has(hit.pageId) || String(hit.pageId).indexOf('bag-') === 0)) return 'bag-equip';
  const noEdgeYet = !(hit.index >= 0 && edges[hit.pageId + ':' + hit.index]);
  if (noEdgeYet) {
    const priceLink = String(text).match(/^\d+\.(.+)\(((?:\d+万)?\d+)两\)$/);
    if (priceLink) {
      const name = priceLink[1];
      const unit = parseWan(priceLink[2]);
      player.buy = { name: name, unit: unit, from: hit.pageId };
      if (buyPage.has(name)) return buyPage.get(name);
      return 'buy-now';
    }
    const pack = String(text).match(/^\d+\.(.+)x(\d+)$/);
    if (pack && text.indexOf('两') < 0) {
      if (itemPage.has(pack[1])) return itemPage.get(pack[1]);
      return detailId(pack[1]);
    }
    if (text === '兑换' || text === '批量兑换' || text === '批量使用' || text === '【兑换】') {
      const deal = exchangeDeal(hit.pageId, hit.index);
      if (deal) {
        applyDeal(player, deal);
        return hit.pageId;
      }
    }
    if (tpByLabel.has(text)) {
      const tp = tpByLabel.get(text);
      if (tp.cost && (player.silver || 0) < tp.cost) return hit.pageId;
      if (tp.cost) player.silver -= tp.cost;
      if (tp.loc) {
        player.fighting = '';
        player.loc = tp.loc;
      }
      return tp.id;
    }
    if (text === '不再提示！') {
      player.noHint = true;
      return hit.pageId;
    }
    if (text === '修改') {
      let html = '';
      try { html = readPage(hit.pageId); } catch (e) { html = ''; }
      const ctx = aroundLink(html, hit.index);
      const before = (ctx && ctx.before) || '';
      if (/昵称/.test(before) && nickEditId) return nickEditId;
      if (/说说/.test(before) && signEditId) return signEditId;
    }
    if (text === '选择') {
      let html = '';
      try { html = readPage(hit.pageId); } catch (e) { html = ''; }
      if (html.indexOf('快捷键') >= 0) {
        const links = (pages[hit.pageId] && pages[hit.pageId].links) || [];
        let n = 0;
        for (let i = 0; i <= hit.index; i++) if ((links[i][1] || '') === '选择') n += 1;
        player.hotkeyPick = String(n || 1);
        return 'hotkey-pick';
      }
    }
    const plus = String(text).match(/^购买\+(\d+)$/);
    if (plus && player.buy && player.buy.unit) {
      const dest = finishBuy(player, Number(plus[1]));
      if (!player.buyFlash && hit.pageId !== 'buy-now' && pages[hit.pageId]) return hit.pageId;
      return dest;
    }
    const tp = String(text).match(/^快速传送:(.+)$/);
    if (tp) {
      const place = tp[1] === '新手训练员' ? '十字街头' : (tp[1] === '西域商人' ? '朱雀大街' : '');
      const dest = place && canonical.get(place);
      if (dest) {
        player.fighting = '';
        player.loc = place;
        return dest.id;
      }
    }
    if (articleOf.has(text)) return articleOf.get(text);
    if (text === '挂出销售') {
      let detail = '';
      try { detail = readPage(hit.pageId); } catch (e) { detail = ''; }
      const named = detail.match(/\[我的物品\](?:<br\s*\/?>|\s)*([^<\n]{1,40})/i);
      const stallName = named ? named[1].trim() : '';
      if (stallName) {
        player.stall = { name: stallName, from: hit.pageId };
        return 'stall-form';
      }
    }
  }
  if (!CAST_PAGE[text] && text.indexOf('攻击') !== 0 && text.length <= 16 && !/^(上|下|左|右)/.test(text) && !/[:：]/.test(text)) {
    let edgeIsFight = false;
    if (hit.index >= 0 && edges[hit.pageId + ':' + hit.index]) {
      const edgeId = edges[hit.pageId + ':' + hit.index];
      const edgeLinks = (pages[edgeId] && pages[edgeId].links) || [];
      for (let i = 0; i < edgeLinks.length; i++) {
        if (edgeLinks[i][1] === '普攻') edgeIsFight = true;
      }
    }
    if (!edgeIsFight) {
      const namedAtk = bestAttack(player, text);
      if (namedAtk) {
        player.fighting = namedAtk.name;
        player.fightPage = namedAtk.id;
        return namedAtk.id;
      }
      const bareName = text.replace(/^【|】$/g, '');
      const fallback = mobFallback.get(text) || mobFallback.get(bareName);
      if (fallback && pages[fallback]) {
        player.fighting = bareName;
        player.fightPage = fallback;
        return fallback;
      }
    }
  }
  if (text === '家将') {
    const meet = relPage('quest-pages/q792-主线对话_家将.html');
    if (meet) return meet;
  }
  if (playerSeen.has(text)) return playerCardId(text);
  const npc = npcPage(player, text, hit);
  if (npc) return npc;
  const via = world.actorVia(player.loc, text);
  if (via && pages[via] && via !== hit.pageId) return via;
  const hasEdge = hit.index >= 0 && !!edges[hit.pageId + ':' + hit.index];
  if (!hasEdge) {
    if (hit.pageId === 'shop-find' && player.shopFrom && pages[player.shopFrom]) {
      const shopLinks = pages[player.shopFrom].links || [];
      for (let i = 0; i < shopLinks.length; i++) {
        if ((shopLinks[i][1] || '') !== text) continue;
        const edge = edges[player.shopFrom + ':' + i];
        if (edge && pages[edge]) return edge;
      }
    }
    const rel = (pages[hit.pageId] && pages[hit.pageId].rel) || '';
    if (text === '拜师' && rel.indexOf('q088-门派') >= 0 && hit.index === 1) {
      return relPage('quest-pages/q089-拜师_拜师将军府.html');
    }
    if (text === '【宠物装备强化处】') return 'pet-forge';
    if (game.exchange(player, text)) return hit.pageId;
    if ((text === '杂货拍卖行' || text === '拍卖市场' || text === '返回拍卖行' || text === '拍卖行') && auctionId) return auctionId;
    if ((text === '返回综合超市' || text === '综合超市') && marketId) return marketId;
    if (text === '我拍卖的物品' && auctionMineId) return auctionMineId;
    if (text === '返回物品列表') return bagId;
    if (text === '铁算盘' || text === '相记银庄' || text.indexOf('返回铁算盘') === 0) {
      return relPage('quest-pages/q893-银庄铁算盘_铁算盘_开户存钱_.html');
    }
    if (text === '存取物品' || text === '仓库') {
      return relPage('quest-pages/q892-银庄存取物品_存取物品.html');
    }
    const go = String(text).match(/^(?:去|进入)(.+)$/);
    if (go) {
      const dest = canonical.get(normLoc(go[1]));
      if (dest) return dest.id;
    }
    if (text === '查看') {
      const pageLinks = (pages[hit.pageId] && pages[hit.pageId].links) || [];
      const prev = hit.index > 0 ? (pageLinks[hit.index - 1][1] || '') : '';
      const prevBare = prev.replace(/^【|】$/g, '').replace(/^\d+\./, '');
      const mobish = prev && (anyFight(prev) || anyFight(prevBare) || viewPage.has(prev) || viewPage.has(prevBare) || mobFallback.has(prev) || mobFallback.has(prevBare) || /(精|怪|俑|狼|兔|贼|龟|龙|鲨|鳌|蟹|妖)$/.test(prevBare));
      if (mobish) {
        if (!player.fightPage) player.fightPage = hit.pageId;
        return monsterViewId(prevBare || prev);
      }
      if (prev && (itemPage.has(prev) || itemPage.has(prevBare))) return itemPage.get(prev) || itemPage.get(prevBare);
      const counted = String(prev).match(/^(?:\d+\.)?(.+?)x\d+$/);
      if (counted) {
        const name = counted[1];
        if (itemPage.has(name)) return itemPage.get(name);
        return detailId(name);
      }
      if (prev && playerSeen.has(prev)) return playerCardId(prev);
      const foe = player.fighting && player.fighting !== '战斗' ? player.fighting : fightFoe(hit.pageId);
      if (foe) {
        if (!player.fightPage) player.fightPage = hit.pageId;
        return monsterViewId(foe);
      }
    }
    if (text === '返回战斗') {
      const back = player.fightPage || player.fightBack || '';
      if (back && pages[back]) return back;
    }
    if (groundPages.has(hit.pageId)) {
      const pick = String(text).match(/^(.+)\((\d+)\)$/);
      if (pick && Number(pick[2]) > 0 && pick[1].indexOf('地图') < 0) {
        const name = pick[1];
        if (!player.gather) player.gather = {};
        const key = hit.pageId + '|' + name;
        const left = player.gather[key] == null ? Number(pick[2]) : player.gather[key];
        if (left > 0) {
          const items = player.items || (player.items = {});
          items[name] = (items[name] || 0) + 1;
          player.gather[key] = left - 1;
        }
        return hit.pageId;
      }
    }
    if (text === '全部' && shopPages.has(hit.pageId) && shopAllId) return shopAllId;
    const bagTab = { '全部': 'all', '镶物': 'gem', '药品': 'heal', '书籍': 'book', '其它': 'other' }[text];
    if (bagTab) return 'bag-' + bagTab;
    if (text === '装备' && (bagPages.has(hit.pageId) || String(hit.pageId).indexOf('bag-') === 0)) return 'bag-equip';
    if (text === '物品搜索') return hit.pageId;
    const bare = String(text).replace(/^【|】$/g, '');
    const mobHit = mobPage.get(text) || mobPage.get(bare);
    if (mobHit && pages[mobHit] && mobHit !== hit.pageId) return mobHit;
    if (text === '快捷键设置') return 'hotkeys';
    if (/^(上|下|左|右)$/.test(text)) {
      const here = pages[hit.pageId] || {};
      const loc = normLoc(here.loc || '');
      if (loc) {
        const named = (exitMap.get(loc) || {})[text];
        const destName = named || coordNeighbor(loc, text);
        const dest = destName && canonical.get(normLoc(destName));
        if (dest && dest.id !== hit.pageId) return dest.id;
      }
    }
    const turned = turnPage(hit.pageId, text);
    if (turned) return turned;
    const talked = bestTalk(text);
    if (talked && talked !== hit.pageId) return talked;
  }
  if ((text === '杂货拍卖行' || text === '拍卖市场' || text === '返回拍卖行') && auctionId && hit.index >= 0 && !edges[hit.pageId + ':' + hit.index]) {
    return auctionId;
  }
  if (text === '继续' && player.step === 'worry') {
    player.step = 'crab';
    player.quests = ['螃蟹泛滥(新)'];
    return sceneFor(player);
  }
  const compass = String(text).match(/^往([北南东西])移/);
  if (compass) {
    const dir = { '北': '上', '南': '下', '西': '左', '东': '右' }[compass[1]];
    const scene = pages[sceneFor(player)];
    const links = (scene && scene.links) || [];
    for (let i = 0; i < links.length; i++) {
      const mv = String(links[i][1] || '').match(/^(上|下|左|右):(.+)$/);
      if (!mv || mv[1] !== dir) continue;
      const dest = canonical.get(normLoc(mv[2]));
      if (dest) return dest.id;
    }
  }
  if (text.indexOf('攻击') === 0) {
    const best = bestAttack(player, text);
    if (best) {
      player.fighting = best.name;
      player.fightPage = best.id;
      return best.id;
    }
  }
  if (text === '返回游戏' || text === '返回场景' || text === '逃跑') player.fighting = '';
  if ((text === '快捷' || text === '快捷(宠物)') && !(hit.index >= 0 && edges[hit.pageId + ':' + hit.index])) {
    const slot = shortcutSlot(hit.pageId, hit.index, text);
    const skill = hotkeysOf(player)[slot] || '';
    if (skill && skill !== '选择' && CAST_PAGE[skill] && game.hasSkill(player, skill)) {
      if (!player.fighting) player.fighting = '战斗';
      player.fightBack = hit.pageId;
      player.fightPage = hit.pageId;
      return CAST_PAGE[skill];
    }
    if (skill === '普攻') {
      text = '普攻';
      const links = (pages[hit.pageId] && pages[hit.pageId].links) || [];
      for (let i = 0; i < links.length; i++) {
        if (links[i][1] === '普攻') {
          hit.index = i;
          break;
        }
      }
    } else {
      return hit.pageId;
    }
  }
  let pokePage = hit.pageId;
  let pokeIndex = hit.index;
  if (text === '普攻' && String(hit.pageId).indexOf('cast-') === 0 && player.fightBack && pages[player.fightBack]) {
    const links = pages[player.fightBack].links || [];
    for (let i = 0; i < links.length; i++) {
      if (links[i][1] === '普攻') {
        pokePage = player.fightBack;
        pokeIndex = i;
        player.fightBack = '';
        break;
      }
    }
  }
  if (text === '普攻' && pokeIndex >= 0) {
    const edge = edges[pokePage + ':' + pokeIndex] || '';
    const foe = winFoe(edge);
    if (foe) {
      const have = (player.tally && player.tally[foe]) || 0;
      const next = have + 1;
      const options = winByMob.get(foe) || [];
      for (const row of options) {
        if (row.n === next) return row.id;
      }
    }
    if (pokePage !== hit.pageId && edge && pages[edge]) return edge;
    if (!edge || !pages[edge]) {
      let cur = '';
      try { cur = readPage(pokePage || hit.pageId); } catch (e) { cur = ''; }
      const named = cur.match(/揍向了【?([\u4e00-\u9fff]{1,12})】?/) || cur.match(/【([\u4e00-\u9fff]{1,12})】\[/);
      if (named) {
        const have = (player.tally && player.tally[named[1]]) || 0;
        const options = (winByMob.get(named[1]) || []).slice().sort((a, b) => a.n - b.n);
        for (let i = 0; i < options.length; i++) {
          if (options[i].n === have + 1 || (options[i].n === 0 && have === 0)) return options[i].id;
        }
      }
    }
  }
  if (hit.index >= 0) {
    const edge = edges[hit.pageId + ':' + hit.index] || '';
    const cost = world.costOf(edge);
    if (cost && player.silver < cost) return hit.pageId;
  }
  if (!(hit.index >= 0 && edges[hit.pageId + ':' + hit.index])) {
    if (text === '普攻' || text === '快捷' || text === '快捷(宠物)' || CAST_PAGE[text]) return hit.pageId;
  }
  const edgeNow = hit.index >= 0 ? (edges[hit.pageId + ':' + hit.index] || '') : '';
  if (!(edgeNow && pages[edgeNow])) {
    const person = charTalk(text);
    if (person && person !== hit.pageId) return person;
  }
  return '';
}

function winFoe(id) {
  if (!id || !pages[id]) return '';
  let html = '';
  try { html = readPage(id); } catch (e) { return ''; }
  if (!html.includes('你赢了')) return '';
  const foe = html.match(/揍向了【?([\u4e00-\u9fff]{1,12})】?/);
  return foe ? foe[1] : '';
}

function relPage(rel) {
  return findRel(rel);
}

function npcPage(player, text, hit) {
  const step = player.step || 'worry';
  const flags = player.flags || {};
  const tally = player.tally || {};
  const chief = text.indexOf('村长') >= 0 && text.indexOf('万能仙果') >= 0;
  if (chief) {
    if (step === 'worry') return relPage('pages/w038-cunzhang.html');
    if (step === 'crab' && (tally['螃蟹'] || 0) < 4) return relPage('quest-pages/q003-s01-1_螃蟹泛滥_新_.html');
    if (step === 'crab') return relPage('quest-pages/q027-s02-村长_万能仙果_兑换_.html');
    if (step === 'fisher' || step === 'goFisher') return relPage('quest-pages/q020-村长家_村长_万能仙果_兑换_.html');
    if (step === 'fisher2') return 'qd-use-fisher';
    if (step === 'caveAsk' && !game.hasSkill(player, '挥砍')) return 'qd-use-chief';
    if (step === 'caveAsk' || (step === 'cave' && (tally['洞穴蟹'] || 0) < 4)) return relPage('quest-pages/q038-村长3_村长_万能仙果_兑换_.html');
    if (step === 'cave') return relPage('quest-pages/q048-村长交洞穴_村长_万能仙果_兑换_.html');
    if (step === 'bossAsk' || (step === 'boss' && (tally['大螃蟹'] || 0) < 1)) return relPage('quest-pages/q050-村长4_村长_万能仙果_兑换_.html');
    if (step === 'boss') return relPage('quest-pages/q058-村长交蟹_村长_万能仙果_兑换_.html');
    if (step === 'leave') return relPage('quest-pages/q061-村长7_村长_万能仙果_兑换_.html');
  }
  if (text.indexOf('强壮的渔夫') >= 0) {
    if (step === 'goFisher') return relPage('quest-pages/q024-渔夫_强壮的渔夫.html');
    if (step === 'fisher2' && !game.hasSkill(player, '挥砍')) return 'qd-use-fisher';
    if (step === 'fisher2' || step === 'caveAsk') return relPage('quest-pages/q032-渔夫2_强壮的渔夫.html');
  }
  if (text === '小兰' || text.indexOf('返回小兰') >= 0) {
    if (flags.turtleFound && !flags.turtleDone) return relPage('quest-pages/q011-交海龟_小兰.html');
    if (flags.turtleDone) return relPage('quest-pages/q012-小兰后_返回小兰.html');
    return relPage('quest-pages/q009-s02-小兰.html');
  }
  if (text.indexOf('小海龟欢欢') >= 0) return relPage('quest-pages/q009-海龟_小海龟欢欢.html');
  if (text.indexOf('渔夫海生') >= 0) {
    const claws = (player.items && player.items['蟹钳']) || 0;
    if (claws >= 4 && !flags.tastyDone) return relPage('quest-pages/q043-海生交_渔夫海生.html');
    if (!flags.tastyDone) return relPage('quest-pages/q016-s01-渔夫海生.html');
  }
  if (text.indexOf('船夫') >= 0 && step === 'boat') {
    if (flags.boatAsk) return relPage('quest-pages/q077-船夫2_船夫_传送_.html');
    return relPage('quest-pages/q075-船夫_船夫_传送_.html');
  }
  if (text === '继续' && hit && hit.pageId) {
    const relNow = (pages[hit.pageId] && pages[hit.pageId].rel) || '';
    if (relNow.indexOf('q689-如意特权') >= 0) {
      const vipScene = relPage('quest-pages/q690-vip冲级区场景_返回游戏.html');
      if (vipScene) {
        player.loc = 'vip练级专区';
        player.fighting = '';
        return vipScene;
      }
    }
    let cur = '';
    try { cur = readPage(hit.pageId); } catch (e) { cur = ''; }
    if (cur.includes('你是说这个吗')) return relPage('quest-pages/q078-船夫对话_继续.html');
    const edge = hit.index >= 0 ? edges[hit.pageId + ':' + hit.index] : '';
    if (edge && pages[edge]) return edge;
    const where = cur.match(/所在地点：([^\s<]{2,24})/);
    if (where) {
      const named = where[1].replace(/^长安城/, '');
      const dest = canonical.get(normLoc(named)) || canonical.get(normLoc(where[1]));
      if (dest) return dest.id;
    }
    const follow = world.continueFrom(player, hit.pageId, cur);
    if (follow && follow !== hit.pageId) return follow;
  }
  if (text === '【副本材料兑换处】') {
    const desk = ensureCraft('quest-pages/q938-副本材料兑换_副本材料兑换处.html');
    if (desk) return desk;
  }
  const later = world.nextTalk(player, text);
  if (later) return later;
  return '';
}

function walkMap(key, mode) {
  const step = mode === 'ew' ? ['左', '右'] : ['上', '下', '左', '右'];
  const seen = new Set([normLoc(key)]);
  const found = [];
  let frontier = [normLoc(key)];
  for (let depth = 1; depth <= 2; depth++) {
    const next = [];
    for (let i = 0; i < frontier.length; i++) {
      const ex = exitMap.get(frontier[i]) || {};
      for (let d = 0; d < step.length; d++) {
        const name = ex[step[d]];
        if (!name || seen.has(name) || !canonical.has(name)) continue;
        seen.add(name);
        next.push(name);
        found.push(name);
      }
    }
    frontier = next;
  }
  return found;
}

function ensureMap(key, mode) {
  const kind = mode || 'ns';
  const id = 'map-' + kind + '-' + crypto.createHash('md5').update(String(key)).digest('hex').slice(0, 10);
  if (pages[id] && pages[id].mapKey) return id;
  const scene = canonical.get(normLoc(key)) || canonical.get(key);
  let blurb = key;
  if (scene) {
    let html = '';
    try { html = readPage(scene.id); } catch (e) { html = ''; }
    const found = html.match(/快速回城<\/a><br>\s*(?:<font[^>]*>)?([^<]{2,80})/i);
    if (found) blurb = decodeText(found[1]).trim();
  }
  const arrow = { '北': '↑', '南': '↓', '西': '←', '东': '→' };
  const access = { '北': '2', '南': '8', '西': '4', '东': '6' };
  const have = {};
  const links = (scene && pages[scene.id].links) || [];
  for (let i = 0; i < links.length; i++) {
    const mv = String(links[i][1] || '').match(/^(上|下|左|右):(.+)$/);
    if (!mv) continue;
    const dir = { '上': '北', '下': '南', '左': '西', '右': '东' }[mv[1]];
    have[dir] = '<a href="gCmd.do?cmd=hold" accesskey="' + access[dir] + '">往' + dir + '移' + arrow[dir] + '</a>';
  }
  const dirs = ['北', '南', '西', '东'].filter((d) => have[d]).map((d) => have[d]);
  const extra = [];
  if (kind !== 'ns') {
    const names = walkMap(normLoc(key), kind);
    const order = kind === 'ew' ? ['左', '右'] : ['上', '下', '左', '右'];
    for (let i = 0; i < names.length; i++) {
      const ex = exitMap.get(names[i]) || {};
      const bits = [];
      for (let d = 0; d < order.length; d++) {
        if (!ex[order[d]]) continue;
        bits.push('<a href="gCmd.do?cmd=hold">' + order[d] + ':' + game.esc(ex[order[d]]) + '</a>');
      }
      extra.push(game.esc(names[i]) + (bits.length ? ' ' + bits.join(' ') : '') + '<br>');
    }
  }
  const size = kind === 'ns' ? '0' : '1';
  const vertical = kind === 'ew' ? '1' : '0';
  const zoomLink = kind === 'zoom'
    ? '<a href="gCmd.do?cmd=hold" accesskey="3">缩小</a><br>'
    : '<a href="gCmd.do?cmd=hold" accesskey="1">放大</a><br>';
  const wideLink = kind === 'ew'
    ? '<a href="gCmd.do?cmd=hold" accesskey="1">纵向扩展显示</a><br>'
    : '<a href="gCmd.do?cmd=hold" accesskey="1">横向扩展显示</a><br>';
  const body = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE html PUBLIC "-//WAPFORUM//DTD XHTML Mobile 1.0//EN" "http://www.wapforum.org/DTD/xhtml-mobile10.dtd">',
    '<html xmlns="http://www.w3.org/1999/xhtml">',
    '<head><title>西游情人谷(18~20区)</title>',
    '<link href="game.css" type="text/css" rel="stylesheet"/>',
    '</head><body><p>',
    '<img src="showSceneImg.do?id=s0&amp;size=' + size + '&amp;vertical=' + vertical + '&amp;gid=g1570" alt="' + game.esc(key) + '"><br>',
    dirs.join('<br>\n') + (dirs.length ? '<br>\n' : ''),
    extra.join('\n'),
    zoomLink,
    wideLink,
    game.esc(blurb) + '<br>',
    '<a href="gCmd.do?cmd=hold" accesskey="0">返回游戏</a><br>',
    '提示：横向扩展显示表示除中心位置以外的所有地点只显示东、西两边的地点，<br>',
    '此时如果标示红色的地点表示它南、北两边可能还有地点未显示；<br>',
    '纵向扩展显示与之相反，即除中心位置以外的所有地点只显示南、北两边的地点，<br>',
    '此时如果标示红色的地点表示它东、西两边可能还有地点未显示。<br>',
    '其中默认为纵向扩展显示<br>',
    '</p></body></html>',
  ].join('\n');
  publishPage(id, body);
  pages[id].mapKey = normLoc(key);
  pages[id].loc = '';
  return id;
}

function readPage(id) {
  if (htmlExtra.has(id)) return htmlExtra.get(id);
  return fs.readFileSync(path.join(HTML_DIR, id + '.html'), 'utf8');
}

world.load(pages, edges, HTML_DIR);
publishPage('board', wrapBody('当前的可接任务有：<br>\n<a href="gCmd.do?cmd=hold">支线</a>|<a href="gCmd.do?cmd=hold">关键</a>|<a href="gCmd.do?cmd=hold">副本</a>|<a href="gCmd.do?cmd=hold">每日</a>|<a href="gCmd.do?cmd=hold">赏金</a><br>\n<a href="gCmd.do?cmd=hold">返回游戏</a><br>'));
for (const groupName of ['支线', '每日', '赏金', '副本', '关键']) {
  publishPage('board-' + groupName, wrapBody('当前的可接任务有：<br>\n<a href="gCmd.do?cmd=hold">返回游戏</a><br>'));
}
publishPage('cast-slash', wrapBody('你使用了挥砍<br>\n造成20~25点额外伤害<br>\n<a href="gCmd.do?cmd=hold">普攻</a><br>\n<a href="gCmd.do?cmd=hold" accesskey="0">返回游戏</a><br>'));
publishPage('cast-snake', wrapBody('你使用了灵蛇<br>\n攻击一个敌人，基础伤害300点，附加造成自身物理攻击上限0.35倍的额外伤害<br>\n<a href="gCmd.do?cmd=hold">普攻</a><br>\n<a href="gCmd.do?cmd=hold" accesskey="0">返回游戏</a><br>'));
publishPage('cast-grass', wrapBody('你使用了拔草<br>\n攻击多个目标，基础伤害200点，附加造成自身物理攻击上限0.2倍的额外伤害<br>\n<a href="gCmd.do?cmd=hold">普攻</a><br>\n<a href="gCmd.do?cmd=hold" accesskey="0">返回游戏</a><br>'));
publishPage('pet-forge', wrapBody('这里可以对宠物装备部位进行强化！<br>\n<a href="gCmd.do?cmd=hold">【宠物武器强化】</a><br>\n<a href="gCmd.do?cmd=hold">【宠物衣服强化】</a><br>\n<a href="gCmd.do?cmd=hold">【宠物头盔强化】</a><br>\n<a href="gCmd.do?cmd=hold">【宠物鞋子强化】</a><br>\n<a href="gCmd.do?cmd=hold">【宠物佩戴强化】</a><br>\n<a href="gCmd.do?cmd=hold">【宠物首饰强化】</a><br>\n============<br>\n务必将宠物放出后再强化！<br>\n否则可能会只扣材料，不加属性！<br>\n<a href="gCmd.do?cmd=hold">返回游戏</a><br>\n<a href="gCmd.do?cmd=hold">返回场景</a><br>'));
publishPage('sell', wrapBody('请选择你要卖掉的物品：<br>\n<a href="gCmd.do?cmd=hold">返回游戏</a><br>'));
publishPage('sell-done', wrapBody('返回列表<br>\n<a href="gCmd.do?cmd=hold">返回游戏</a><br>'));
publishPage('stall-form', wrapBody('<a href="gCmd.do?cmd=hold">返回游戏</a><br>'));
publishPage('stall-done', wrapBody('<a href="gCmd.do?cmd=hold">返回游戏</a><br>'));
publishPage('hotkeys', hotkeyHtml(null));
publishPage('hotkey-pick', hotkeyPickHtml(null));
publishPage('buy-now', wrapBody('<a href="gCmd.do?cmd=hold">返回游戏</a><br>'));
publishPage('equip-pick', wrapBody('<a href="gCmd.do?cmd=hold">返回游戏</a><br>'));
for (const tabName of ['all', 'equip', 'gem', 'heal', 'book', 'quest', 'other', 'find']) {
  publishPage('bag-' + tabName, wrapBody('<a href="gCmd.do?cmd=hold">返回游戏</a><br>'));
}
publishPage('shop-find', wrapBody('<a href="gCmd.do?cmd=hold">返回游戏</a><br>'));

function talkKey(s) {
  return squashName(s).replace(/[（）()]/g, '');
}

function buildTalkIndex() {
  const dir = '/workspace/wap-replica/craft/quest-pages';
  if (!fs.existsSync(dir)) return;
  const names = fs.readdirSync(dir).filter((name) => name.endsWith('.html') && name.indexOf('走_') < 0);
  const groups = new Map();
  const banned = /查看|攻击|返回|结果|物品|详情|领取|兑换|购买|继续|普攻|未接|主线|战斗|传送|状态|任务|下页|上页/;
  const skipKey = new Set(['拜师', '继续', '返回', '查看', '使用', '领取', '攻击', '状态', '物品', '任务']);
  for (let i = 0; i < names.length; i++) {
    const file = names[i];
    if (banned.test(file) || file.indexOf('G_') >= 0 || file.indexOf('F_') >= 0) continue;
    const body = file.replace(/\.html$/, '').replace(/^[qfm]\d+-/, '');
    const parts = body.split('_').map(talkKey).filter(Boolean);
    if (!parts.length) continue;
    const key = parts[parts.length - 1];
    if (!/^[\u4e00-\u9fff]{2,8}$/.test(key) || skipKey.has(key)) continue;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(file);
  }
  for (const [key, files] of groups) {
    if (files.length !== 1) continue;
    talkFile.set(key, files[0]);
  }
  talkFile.set(talkKey('西域商人（赏金）'), 'q982-西域商人79e_西域商人.html');
  talkFile.set(talkKey('多宝道人【洞天福地】'), 'q939-多宝道人_多宝道人.html');
  talkFile.set(talkKey('南极仙翁（师徒）'), 'q010-s04-南极仙翁_师徒_.html');
  talkFile.set(talkKey('返回店小二'), 'q084-店小二_返回店小二.html');
  talkFile.set(talkKey('返回小兰'), 'q012-小兰后_返回小兰.html');
  talkFile.set('镖头', 'q410-总镖头萧升_总镖头萧升.html');
  talkFile.set('小兰', 'q009-s02-小兰.html');
  talkFile.set('香客', 'q307-香客_香客.html');
  talkFile.set(talkKey('张果老(开封传送)'), 'q543-张果老菜单_返回张果老_开封传送_.html');
  talkFile.set(talkKey('李白(国家传送)'), 'q780-李白传送_李白.html');
}

function charCore(text) {
  const s = String(text || '').replace(/&nbsp;|&#160;/g, '').trim();
  if (!s || s.length > 24) return '';
  if (/^\d+\./.test(s) || /两/.test(s) || /[:：]/.test(s)) return '';
  if (/^(上|下|左|右)/.test(s)) return '';
  if (/\d{4,}/.test(s)) return '';
  if (/^(攻击|进入|购买|兑换|领取|查看|使用|丢弃|去|往)/.test(s)) return '';
  const core = squashName(s).replace(/[（）()☆]/g, '');
  if (!/^(?:返回)?[\u4e00-\u9fff]{2,12}$/.test(core)) return '';
  if (/页$/.test(core) || CHAR_BAN.has(core)) return '';
  return core;
}

function charTalk(text) {
  const core = charCore(text);
  if (!core) return '';
  const keys = [core];
  if (core.indexOf('每日') === 0 && core.length > 4) keys.push(core.slice(2));
  for (let i = 0; i < keys.length; i++) {
    const rel = charPage.get(keys[i]);
    if (rel) return ensureCraft(rel) || '';
  }
  return '';
}

function buildCharIndex() {
  const roots = [
    ['/workspace/wap-replica/craft/quest-pages', 'quest-pages'],
    ['/workspace/wap-replica/craft/pages', 'pages'],
  ];
  const groups = new Map();
  for (let r = 0; r < roots.length; r++) {
    const dir = roots[r][0];
    const relRoot = roots[r][1];
    if (!fs.existsSync(dir)) continue;
    const names = fs.readdirSync(dir);
    for (let i = 0; i < names.length; i++) {
      const name = names[i];
      if (!name.endsWith('.html') || name.indexOf('走_') >= 0) continue;
      const runs = name.replace(/\.html$/, '').match(/[\u4e00-\u9fff]{2,12}/g) || [];
      const seen = new Set();
      for (let k = 0; k < runs.length; k++) {
        if (seen.has(runs[k]) || CHAR_BAN.has(runs[k])) continue;
        if (/^(详情|支线|每日|对话|主线|结果|战斗|传送|未接|领取|兑换|返回|继续|攻击|使用|购买|物品|状态|任务)$/.test(runs[k])) continue;
        seen.add(runs[k]);
        if (!groups.has(runs[k])) groups.set(runs[k], []);
        groups.get(runs[k]).push({ rel: relRoot + '/' + name, name: name });
      }
    }
  }
  for (const [core, rows] of groups) {
    let best = null;
    let bestScore = 0;
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      let html = '';
      try { html = fs.readFileSync(path.join('/workspace/wap-replica/craft', row.rel), 'utf8'); } catch (e) { continue; }
      const tail = core.replace(/^老板娘|^老板/, '');
      const speaker = html.indexOf(core + '：') >= 0 || html.indexOf(core + ':') >= 0
        || (tail !== core && tail.length >= 2 && (html.indexOf(tail + '：') >= 0 || html.indexOf(tail + ':') >= 0));
      const fight = html.indexOf('HP:') >= 0 && html.indexOf('普攻') >= 0;
      const item = html.indexOf('[我的物品]') >= 0;
      const scene = html.indexOf('请选择出口') >= 0 && !speaker;
      if (fight || item || scene || html.indexOf('你装备了') >= 0) continue;
      const menu = /F_(功能|状态|商城|排行|聊天|天赋|修炼|攻城|福利|娱乐)_/.test(row.name);
      if (menu && !speaker) continue;
      const runs = row.name.match(/[\u4e00-\u9fff]{2,12}/g) || [];
      const last = runs.length ? runs[runs.length - 1] : '';
      let score = 0;
      if (speaker && (html.indexOf(core + '：') >= 0 || html.indexOf(core + ':') >= 0)) score += 100;
      else if (speaker) score += 70;
      if (row.name.indexOf('G_' + core + '_') >= 0) score += 55;
      else if (row.name.indexOf('G_') >= 0 && last === core) score += 40;
      if (last === core && /：|:/.test(html) && !menu) score += 40;
      if (/^f\d+-/.test(row.name)) score -= 30;
      if (/买东西_|_详情|_交/.test(row.name)) score -= 15;
      if (score <= 0) continue;
      if (!best || score > bestScore || (score === bestScore && row.name < best.name)) {
        best = row;
        bestScore = score;
      }
    }
    if (best) charPage.set(core, best.rel);
  }
}

function squashName(s) {
  return String(s || '').replace(/&nbsp;|&#160;/g, '').replace(/\s+/g, '').replace(/[【】〖〗]/g, '');
}

function loadTeleports() {
  const rows = [
    ['月宫（免费）', 'quest-pages/q941-传送月宫_月宫_免费_.html'],
    ['高家庄（100两）', 'quest-pages/q824-传高家庄_高家庄_100两_.html'],
    ['东海渔村（100两）', 'quest-pages/q746-传送东海渔村_东海渔村_100两_.html'],
    ['大小雁塔（100两）', 'quest-pages/q819-传大小雁塔_大小雁塔_100两_.html'],
    ['关帝庙（10000两）', 'quest-pages/q975-传关帝庙_关帝庙_10000两_.html'],
    ['龙宫（门派）', 'quest-pages/m1241-传送龙宫_龙宫_门派_.html'],
    ['将军府（门派）', 'quest-pages/q786-传送将军府_将军府_门派_.html'],
    ['方寸山（门派）', 'quest-pages/q797-传送方寸山_方寸山_门派_.html'],
    ['普陀山（免费）', 'quest-pages/q1160-传送普陀山_普陀山_免费_.html'],
    ['兵马俑阵（100两）', 'quest-pages/q937-传送兵马俑阵_兵马俑阵_100两_.html'],
  ];
  for (let i = 0; i < rows.length; i++) {
    const id = ensureCraft(rows[i][1]);
    if (!id) continue;
    let html = '';
    try { html = readPage(id); } catch (e) { html = ''; }
    const costM = html.match(/银两-(\d+)/);
    let place = (pages[id] && pages[id].loc) || '';
    if (!place) {
      const scene = html.match(/([^<>\s]{2,16}?)(?:\(危\))?<a\b[^>]*>\s*未接/);
      if (scene) place = scene[1];
    }
    tpByLabel.set(rows[i][0], { id: id, cost: costM ? Number(costM[1]) : 0, loc: place });
  }
}

function ensureCraft(rel) {
  const found = findRel(rel);
  if (found) return found;
  const file = path.join('/workspace/wap-replica/craft', rel);
  if (!fs.existsSync(file)) return '';
  return publishPage('fc-' + path.basename(rel, '.html'), fs.readFileSync(file, 'utf8'));
}

function loadFeature() {
  const dir = '/workspace/wap-replica/craft/quest-pages';
  if (!fs.existsSync(dir)) return;
  const names = fs.readdirSync(dir).filter((name) => /F_最新活动|F_玩法交流/.test(name) && name.endsWith('.html'));
  const published = [];
  for (let i = 0; i < names.length; i++) {
    const name = names[i];
    const html = fs.readFileSync(path.join(dir, name), 'utf8');
    const id = publishPage('fc-' + name.replace(/\.html$/, ''), html);
    published.push({ name, id });
  }
  const hub = published.find((row) => row.name.indexOf('q1173-') === 0);
  if (hub) newsId = hub.id;
  const talk = published.find((row) => row.name.indexOf('q1171-') === 0);
  if (talk) talkHubId = talk.id;
  const contents = published.filter((row) => !/_最新活动\.html$/.test(row.name));
  const skip = new Set([
    '返回游戏', '返回场景', '返回', '返回列表', '返回上一级', '返回上级', '领取', '【领取】', '【兑换】', '【使用】',
    '批量兑换', '批量使用', '兑换', '继续', '关闭', '游戏首页', '小Q报时', '最新活动', '玩法交流中心', '快速开始！',
    '状态', '物品', '未接', '畅玩', '商城', '队伍', '国家', '聊天', '宠物', '排行', '攻城', '住宅', '好友', '功能',
    '修炼', '腾云', '福利', '娱乐', '攻略', '宝宝', '天赋', '拍卖市场', '任务', '刷新', '装备', '技能', '成就',
    '查看', '开', '关', '修改', '使用', '普攻', '攻击', '创建国家',
  ]);
  const want = new Set();
  for (let i = 0; i < published.length; i++) {
    const links = (pages[published[i].id] && pages[published[i].id].links) || [];
    for (let k = 0; k < links.length; k++) {
      const text = links[k][1] || '';
      if (!text || skip.has(text) || text.indexOf('快速传送') === 0) continue;
      if (squashName(text).length < 4) continue;
      want.add(text);
    }
  }
  for (const text of want) {
    const key = squashName(text);
    let best = null;
    for (let i = 0; i < contents.length; i++) {
      const row = contents[i];
      const body = row.name.replace(/\.html$/, '').replace(/^q\d+-F_最新活动_/, '').replace(/^q\d+-F_玩法交流中心_/, '');
      const parts = body.split('_').filter(Boolean);
      let matched = '';
      for (let n = 1; n <= parts.length; n++) {
        const tail = squashName(parts.slice(parts.length - n).join(''));
        if (tail.length < 4) continue;
        if (key === tail || (key.indexOf(tail) >= 0 && tail.length >= key.length * 0.6)) {
          if (tail.length > matched.length) matched = tail;
        }
      }
      if (!matched) continue;
      const score = (matched === key ? 300 : 100) + matched.length - parts.length * 3;
      if (!best || score > best.score) best = { id: row.id, score };
    }
    if (best) featureGoto.set(text, best.id);
  }
  fastStartId = ensureCraft('quest-pages/q485-转职快速开始_快速开始_.html');
  vipNpcId = ensureCraft('quest-pages/q010-s02-如意特权大使.html');
  chengId = ensureCraft('quest-pages/q1706-程咬金再查_程咬金.html')
    || ensureCraft('quest-pages/q1708-程咬金转职_程咬金.html')
    || ensureCraft('quest-pages/q132-_79转职_开国元勋程咬金_79转职_开国元勋程咬金.html');
  qinId = ensureCraft('quest-pages/q1704-秦琼79转职查_秦琼.html');
  qinJobId = ensureCraft('quest-pages/q1705-秦琼转职大将军页_转职_将军府大将军_.html');
  chengJobId = ensureCraft('quest-pages/q1709-转职一路向西_转职_一路向西_.html');
  chengLaterId = ensureCraft('quest-pages/q1714-程咬金继续_程咬金.html') || chengId;
  const westRels = [
    'quest-pages/q1709-转职一路向西_转职_一路向西_.html',
    'quest-pages/q1713-程咬金转职下一步_转职_一路向西_.html',
    'quest-pages/q1715-程咬金转职继续页_转职_一路向西_.html',
    'quest-pages/q1718-程咬金转职继续页_转职_一路向西_.html',
    'quest-pages/q1720-程咬金转职继续页_转职_一路向西_.html',
    'quest-pages/q1729-程咬金转职交冰晶_转职_一路向西_.html',
  ];
  for (let w = 0; w < westRels.length; w++) {
    const wid = ensureCraft(westRels[w]);
    if (wid && westJobIds.indexOf(wid) < 0) westJobIds.push(wid);
  }
  const appleId = ensureCraft('quest-pages/q1718-程咬金转职继续页_转职_一路向西_.html');
  westAppleAt = appleId ? westJobIds.indexOf(appleId) : -1;
  const crystalId = ensureCraft('quest-pages/q1729-程咬金转职交冰晶_转职_一路向西_.html');
  westCrystalAt = crystalId ? westJobIds.indexOf(crystalId) : -1;
  chengCrystalId = ensureCraft('quest-pages/q1728-程咬金交冰晶_程咬金.html') || chengLaterId;
  buildTalkIndex();
  buildCharIndex();
  const cards = [
    'q1661-F_聊天_查看最近玩家_胜天半子__胜天半子_.html',
    'q1658-F_聊天_查看最近玩家_南禮士路__南禮士路_.html',
    'q1666-F_聊天_查看最近系统_三国32_三国32.html',
  ];
  for (let i = 0; i < cards.length; i++) {
    const file = path.join(dir, cards[i]);
    if (!fs.existsSync(file)) continue;
    const html = fs.readFileSync(file, 'utf8');
    const id = publishPage('fc-' + cards[i].replace(/\.html$/, ''), html);
    const nick = html.match(/昵称:([^<(]{1,16})/);
    if (nick) featureGoto.set('who:' + nick[1].trim(), id);
  }
}

buildMobFallback();
loadFeature();
loadTeleports();

function newSid() {
  const alphabet = 'abcdefghijklmnopqrstuvwxyz0123456789';
  let sid = game.REF_SID;
  while (sid === game.REF_SID || sessions.has(sid)) {
    const buf = crypto.randomBytes(21);
    sid = '';
    for (let i = 0; i < 21; i++) sid += alphabet[buf[i] % 36];
  }
  return sid;
}

function playerId(sid) {
  let n = 0;
  for (const c of sid) n = (n * 33 + c.charCodeAt(0)) >>> 0;
  return String(1000000 + (n % 9000000));
}

function makeSession(sid) {
  const session = {
    sid: sid || newSid(),
    page: 'r00',
    stack: [],
    cmds: new Map(),
    player: null,
  };
  sessions.set(session.sid, session);
  return session;
}

function fresh(session) {
  let cmd = '';
  do {
    cmd = crypto.randomBytes(4).toString('hex');
  } while (session.cmds.has(cmd));
  return cmd;
}

function storyTarget(pageId, text, index) {
  const t = text || '';
  const hub = pageId === 'r04' || pageId === 'r09' || pageId === 'r10';
  if (hub && t.includes('告广大玩家书')) return 'r05';
  if (hub && t.includes('开启西游入口')) return 'r11';
  if (hub && t.includes('玩家服务条款') && termsId) return termsId;
  if (pageId === 'r05' && t === '继续') return 'r06';
  if (pageId === 'r06' && t === '继续') return 'r07';
  if (pageId === 'r07' && t === '继续') return 'r08';
  if (pageId === 'r08' && t === '返回游戏') return 'r09';
  if (pageId === 'r08' && t === '返回场景') return 'r10';
  if (pageId === 'r11' && t === '返回游戏') return 'r12';
  if (pageId === 'r12' && t.includes('天兵下凡')) return 'r13';
  if (pageId === 'r13' && t.includes('五道杠')) return 'r14';
  if (pageId === 'r14' && t === '开始征程') return 'r15';
  if (pageId === 'r15' && t === '村民') return 'r16';
  if (pageId === 'r16' && t === '返回场景') return 'r17';
  if (pageId === 'r17' && t === '村民') return 'r16';
  if (pageId === 'r17' && t.includes('村长家')) return 'r18';
  if (pageId === 'r18' && t.includes('进入游戏')) return 'r19';
  if (pageId === 'r18' && (t === '返回村长家' || t === '返回游戏')) return gameId;
  if (pageId === 'r19' && t === '刷新') return 'r20';
  if (pageId === 'r20' && t === '刷新') return gameId;
  if ((pageId === 'r19' || pageId === 'r20') && t) {
    const links = pages[pageId].links;
    let n = 0;
    for (let i = 0; i < index; i++) if (links[i][1] === t) n += 1;
    const sceneLinks = pages[gameId].links;
    let seen = 0;
    for (let i = 0; i < sceneLinks.length; i++) {
      if (sceneLinks[i][1] !== t) continue;
      if (seen === n) return edges[gameId + ':' + i] || '';
      seen += 1;
    }
  }
  if (pageId === termsId && t === '返回游戏') return 'r04';
  if (pageId === termsId && t === '返回场景') return 'r10';
  return '';
}

const OUTSIDE_NAMES = new Set(['3GQQ家园社区', '返回ZUIWAP平台', '官方qq群', '修改密码', '丫币赞助']);

function resolve(session, cmd) {
  const hit = session.cmds.get(String(cmd || '').toLowerCase());
  if (!hit) return { closed: true, text: '' };
  const outsideLabel = String(hit.text || hit.orig || '').trim();
  if (OUTSIDE_NAMES.has(outsideLabel) || OUTSIDE_NAMES.has(String(hit.orig || '').trim())) {
    return { outsideNote: true, text: outsideLabel };
  }
  if (hit.outside || hit.kind === 'closed') return { closed: true, text: hit.text || '' };
  if (hit.kind === 'act') return { act: hit.act, text: hit.text, pageId: hit.pageId };
  if (hit.kind === 'form') return { form: hit.form, text: hit.text || '', pageId: hit.pageId };
  const label = hit.text || hit.orig;
  const routed = routePlayer(session, hit);
  if (routed && pages[routed]) return { page: routed, text: hit.text, hit };
  const story = storyTarget(hit.pageId, hit.orig || label, hit.index);
  if (story && pages[story]) return { page: story, text: hit.text, hit };
  const edge = hit.index >= 0 ? edges[hit.pageId + ':' + hit.index] : '';
  if (edge && pages[edge]) return { page: edge, text: hit.text, hit };
  return { closed: true, text: hit.text || '', hit };
}

function assignCmds(html, pageId, session) {
  const originals = (pages[pageId] && pages[pageId].links) || [];
  const used = new Set();
  function take(text) {
    for (let i = 0; i < originals.length; i++) {
      if (used.has(i)) continue;
      if ((originals[i][1] || '') === text) {
        used.add(i);
        return i;
      }
    }
    return -1;
  }
  let out = html.replace(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi, (full, attrs, inner) => {
    const text = linkText(inner);
    const actM = /data-act="([^"]*)"/.exec(attrs);
    const slotM = /data-slot="([^"]*)"/.exec(attrs);
    const hrefM = /href\s*=\s*["']([^"']*)["']/i.exec(attrs);
    const href = hrefM ? decodeText(hrefM[1]) : '';
    const external = /^https?:/i.test(href) && !/gCmd\.do/i.test(href);
    const cmd = fresh(session);
    if (actM) {
      session.cmds.set(cmd, { kind: 'act', act: actM[1], text, pageId });
    } else if (external) {
      const index = take(text);
      session.cmds.set(cmd, { kind: 'link', text, orig: text, index, pageId, outside: true });
    } else {
      const index = take(text);
      const orig = index >= 0 ? originals[index] : ['', text, 0];
      session.cmds.set(cmd, {
        kind: 'link',
        text,
        orig: orig[1] || text,
        index,
        pageId,
        outside: orig[2] === 1,
        slot: slotM ? slotM[1] : '',
      });
    }
    const hrefAttr = 'href="gCmd.do?cmd=' + cmd + '&amp;sid=' + session.sid + '&amp;gid=' + GID + '"';
    let next = attrs;
    if (/href\s*=/.test(next)) next = next.replace(/href\s*=\s*["'][^"']*["']/i, hrefAttr);
    else next += ' ' + hrefAttr;
    return '<a' + next + '>' + inner + '</a>';
  });
  out = out.replace(/<form\b([^>]*)\baction=(["'])([\s\S]*?)\2/gi, (full, attrs, q) => {
    const cmd = fresh(session);
    let form = 'closed';
    if (/^r0[0-3]$/.test(pageId)) form = 'register';
    else if (/name="price"/i.test(html)) form = 'price';
    else if (/name="kw"/i.test(html)) form = 'search';
    else if (/name="count"/i.test(html) && /请输入你要卖掉的数量/.test(html)) form = 'sellcount';
    else if (/name="count"/i.test(html)) form = 'buy';
    session.cmds.set(cmd, { kind: 'form', form, text: form === 'register' ? '注册' : '', pageId });
    const action = 'action=' + q + 'gCmd.do?cmd=' + cmd + '&amp;sid=' + session.sid + '&amp;gid=' + GID + q;
    return '<form' + attrs + action;
  });
  return out;
}

function boardHtml(group) {
  const groups = world.groups();
  const lines = ['当前的可接任务有：<br>'];
  if (!group) {
    lines.push('<a href="gCmd.do?cmd=hold">支线</a>|<a href="gCmd.do?cmd=hold">关键</a>|<a href="gCmd.do?cmd=hold">副本</a>|<a href="gCmd.do?cmd=hold">每日</a>|<a href="gCmd.do?cmd=hold">赏金</a><br>');
  } else {
    const list = groups[group] || [];
    const cap = Math.min(list.length, 40);
    for (let i = 0; i < cap; i++) lines.push('<a href="gCmd.do?cmd=hold">' + game.esc(list[i]) + '</a><br>');
    if (!cap) lines.push('当前没有可接的' + group + '<br>');
  }
  lines.push('<a href="gCmd.do?cmd=hold" accesskey="0">返回游戏</a><br>');
  return wrapBody(lines.join('\n'));
}

function sellListHtml(player) {
  const lines = [
    '此处所有物品回收折扣率为10.0%<br>',
    '你身上有银两:' + (player.silver || 0) + '两<br>',
    '负重:' + (player.carry || 0) + '/' + (player.carryMax || 21000) + '<br>',
    '请选择你要卖掉的物品：<br>',
  ];
  const names = Object.keys(player.items || {}).filter((name) => sellPrice.has(name) && player.items[name] > 0);
  for (let i = 0; i < names.length; i++) {
    const name = names[i];
    lines.push('<a href="gCmd.do?cmd=hold">' + (i + 1) + '.' + game.esc(name) + '(' + sellPrice.get(name) + '两x' + player.items[name] + ')</a><br>');
  }
  lines.push('<a href="gCmd.do?cmd=hold" accesskey="0">返回游戏</a><br>');
  return wrapBody(lines.join('\n'));
}

function sellDoneHtml(player) {
  return wrapBody(
    game.esc(player.sellNote || '') + '<br>\n' +
    '你身上有银两:' + (player.silver || 0) + '两<br>\n' +
    '负重:' + (player.carry || 0) + '/' + (player.carryMax || 21000) + '<br>\n' +
    '<a href="gCmd.do?cmd=hold">返回列表</a><br>\n' +
    '<a href="gCmd.do?cmd=hold" accesskey="0">返回游戏</a><br>'
  );
}

function stallFormHtml(player) {
  const stall = (player && player.stall) || { name: '' };
  const unit = sellPrice.get(stall.name) || 0;
  const priceLine = unit
    ? '请输入' + game.esc(stall.name) + '的销售价格(原价' + unit + '两银两)：<br>'
    : '请输入' + game.esc(stall.name) + '的销售价格：<br>';
  const value = unit ? ' value="' + unit + '"' : '';
  return wrapBody(
    priceLine + '\n' +
    '<form action="gCmd.do?cmd=hold" method="post">\n' +
    '价格:<input name="price" type="text"' + value + ' maxlength="13"><br>\n' +
    '<input name="submit" type="submit" title="挂出销售" value="挂出销售">\n' +
    '</form><br>\n' +
    '<a href="gCmd.do?cmd=hold">返回上级</a><br>\n' +
    '<a href="gCmd.do?cmd=hold">返回列表</a><br>\n' +
    '<a href="gCmd.do?cmd=hold" accesskey="0">返回游戏</a><br>'
  );
}

function stallDoneHtml(player) {
  const stall = (player && player.stall) || { name: '', price: '' };
  return wrapBody(
    '已把' + game.esc(stall.name) + '挂牌销售列表，销售价格为' + game.esc(String(stall.price || '')) + '两银两<br>\n' +
    '<a href="gCmd.do?cmd=hold">挂牌物品列表</a><br>\n' +
    '----------<br>\n' +
    '<a href="gCmd.do?cmd=hold">返回上级</a><br>\n' +
    '<a href="gCmd.do?cmd=hold">返回列表</a><br>\n' +
    '<a href="gCmd.do?cmd=hold" accesskey="0">返回游戏</a><br>'
  );
}

function bagTabHtml(player, tab) {
  const order = [
    ['all', '全部'],
    ['equip', '装备'],
    ['gem', '镶物'],
    ['heal', '药品'],
    ['book', '书籍'],
    ['quest', '任务'],
    ['other', '其它'],
  ];
  const shown = order.filter((row) => row[0] !== tab);
  const line1 = shown.slice(0, 3).map((row) => '<a href="gCmd.do?cmd=hold">' + row[1] + '</a>').join(' | ');
  const line2 = shown.slice(3).map((row) => '<a href="gCmd.do?cmd=hold">' + row[1] + '</a>').join(' | ');
  const names = bagNames(player, tab === 'find' ? 'find' : tab);
  const lines = [
    '银两:' + (player.silver || 0) + '两<br>',
    '负重:' + (player.carry || 0) + '/' + (player.carryMax || 21000) + '<br>',
    '仓库:' + (player.warehouse || 0) + '/' + (player.warehouseMax || 1075) + '<br>',
    line1 + ' <br>',
    line2 + '<br>',
    '<form action="gCmd.do?cmd=hold" method="post">',
    '<input name="kw" type="text"/><br>',
    '<input name="submit" type="submit" title="物品搜索" value="物品搜索"/>',
    '</form>',
    bagSentence(tab === 'find' ? 'find' : tab, names.length) + '<br>',
  ];
  for (let i = 0; i < names.length; i++) {
    const name = names[i];
    const label = (i + 1) + '.' + game.esc(name) + 'x' + player.items[name];
    lines.push('<a href="gCmd.do?cmd=hold" data-act="look:' + game.esc(name) + '">' + label + '</a> <a href="gCmd.do?cmd=hold" data-act="use:' + game.esc(name) + '">使用</a><br>');
  }
  lines.push('<a href="gCmd.do?cmd=hold">挂牌物品列表</a><br>');
  lines.push('----------<br>');
  lines.push('<a href="gCmd.do?cmd=hold">我的装备</a><br>');
  lines.push('<a href="gCmd.do?cmd=hold">我的状态</a><br>');
  lines.push('<a href="gCmd.do?cmd=hold" accesskey="0">返回游戏</a><br>');
  return wrapBody(lines.join('\n'));
}

function shopFindHtml(player) {
  const from = player.shopFrom || shopAllId;
  let html = '';
  try { html = readPage(from); } catch (e) { html = ''; }
  const kw = String(player.shopQuery || '');
  const rows = [];
  const re = /<a\b[^>]*>(\d+\.[^<]+)<\/a>/gi;
  let found;
  while ((found = re.exec(html))) {
    const label = decodeText(found[1]);
    if (kw && label.indexOf(kw) < 0) continue;
    rows.push(label);
  }
  const lines = [
    '[综合超市]<br>',
    '<form action="gCmd.do?cmd=hold" method="post">',
    '<input name="kw" type="text"/><br>',
    '<input name="submit" type="submit" title="物品搜索" value="物品搜索"/>',
    '</form>',
    '请选择你要购买的物品：<br>',
  ];
  for (let i = 0; i < rows.length; i++) {
    lines.push('<a href="gCmd.do?cmd=hold">' + game.esc(rows[i]) + '</a><br>');
  }
  lines.push('<a href="gCmd.do?cmd=hold">我拍卖的物品</a><br>');
  lines.push('<a href="gCmd.do?cmd=hold">返回综合超市</a><br>');
  lines.push('<a href="gCmd.do?cmd=hold" accesskey="0">返回拍卖行</a><br>');
  return wrapBody(lines.join('\n'));
}

function detailId(name) {
  if (itemPage.has(name)) return itemPage.get(name);
  const id = 'item-' + crypto.createHash('md5').update(String(name)).digest('hex').slice(0, 10);
  if (!pages[id]) publishPage(id, itemDetailHtml(name, ''));
  return id;
}

function render(session, pageId, banner) {
  if (pageId === 'board') publishPage('board', boardHtml(''));
  if (pageId.indexOf('board-') === 0) publishPage(pageId, boardHtml(pageId.slice(6)));
  if (pageId === 'sell' && session.player) publishPage('sell', sellListHtml(session.player));
  if (pageId === 'sell-done' && session.player) publishPage('sell-done', sellDoneHtml(session.player));
  if (pageId === 'stall-form' && session.player) publishPage('stall-form', stallFormHtml(session.player));
  if (pageId === 'stall-done' && session.player) publishPage('stall-done', stallDoneHtml(session.player));
  if (pageId === 'hotkeys') publishPage('hotkeys', hotkeyHtml(session.player));
  if (pageId === 'hotkey-pick') publishPage('hotkey-pick', hotkeyPickHtml(session.player));
  if (pageId.indexOf('bag-') === 0 && session.player) publishPage(pageId, bagTabHtml(session.player, pageId.slice(4)));
  if (pageId === 'shop-find' && session.player) publishPage('shop-find', shopFindHtml(session.player));
  if (pageId === 'buy-now' && session.player) publishPage('buy-now', buyHtml(session.player));
  if (pageId === 'equip-pick' && session.player) publishPage('equip-pick', equipPickHtml(session.player));
  if (CAST_PAGE[pageId] || pageId === 'cast-slash' || pageId === 'cast-snake' || pageId === 'cast-grass') {
    const castName = pageId === 'cast-snake' ? '灵蛇' : (pageId === 'cast-grass' ? '拔草' : '挥砍');
    const info = SKILL_INFO[castName];
    if (pageId.indexOf('cast-') === 0 && info) {
      publishPage(pageId, wrapBody('你使用了' + castName + '<br>\n' + info.extra + '<br>\n<a href="gCmd.do?cmd=hold">普攻</a><br>\n<a href="gCmd.do?cmd=hold" accesskey="0">返回游戏</a><br>'));
    }
  }
  if (pageId === 'skills') {
    publishPage('skills', skillHtml(session.player));
    if (session.player) session.player.skillFlash = '';
  }
  if (pageId === 'qd-book' && session.player) {
    const line = session.player.step === 'caveAsk'
      ? '使用打猎心得，到村长家跟村长说话'
      : '使用打猎心得，跟强壮的渔夫说话';
    publishPage('qd-book', questBlurbHtml('使用打猎心得', line));
  }
  let html = readPage(pageId);
  if (session.player && session.player.loc && html.includes('请选择出口')) {
    const names = world.actorNames(session.player.loc);
    const extra = [];
    for (let i = 0; i < names.length && extra.length < 36; i++) {
      if (html.indexOf(names[i]) >= 0) continue;
      extra.push('<a href="gCmd.do?cmd=hold">' + game.esc(names[i]) + '</a><br>');
    }
    if (extra.length) html = html.replace('请选择出口', extra.join('\n') + '\n请选择出口');
  }
  if (session.player && /普攻<\/a>/.test(html)) {
    const casts = ['拔草', '灵蛇', '挥砍'].filter((name) => game.hasSkill(session.player, name) && html.indexOf(name + '</a>') < 0);
    if (casts.length) {
      const links = casts.map((name) => '<a href="gCmd.do?cmd=hold">' + name + '</a>').join(' | ');
      html = html.replace(/(<a\b[^>]*>)普攻(<\/a>)/, links + ' | $1普攻$2');
    }
  }
  if (session.player && /你赢了/.test(html) && !session.player.fighting) session.player.fighting = '战斗';
  if (session.player) game.absorbCombat(session.player, pageId, html);
  html = game.applyClock(html);
  html = game.overlayPlayer(html, session.player);
  if (session.player && session.player.noHint) {
    html = html.replace(/<img\b[^>]*alt="感叹号"[^>]*>[\s\S]*?<a\b[^>]*>\s*不再提示！\s*<\/a>\s*(?:<br\s*\/?>)?/gi, '');
  }
  html = applyHud(html, session.player);
  if (session.player && session.player.returnFlash) {
    const line = session.player.returnFlash;
    session.player.returnFlash = '';
    html = html.replace(/<p>/i, '<p>' + game.esc(line) + '<br>\n');
  }
  if (session.player && session.player.buyFlash) {
    const line = session.player.buyFlash;
    session.player.buyFlash = '';
    html = html.replace(/<p>/i, '<p>' + game.esc(line) + '<br>\n');
  }
  html = hideDeadDirections(html, pageId);
  if (session.player && session.player.gather && html.includes('地上掉落')) {
    html = html.replace(/(地上掉落:<a\b[^>]*>)([^<]+)\((\d+)\)(<\/a>)/g, (full, open, name, n, close) => {
      const key = pageId + '|' + name;
      if (session.player.gather[key] == null) return full;
      return open + name + '(' + session.player.gather[key] + ')' + close;
    });
  }
  if (banner && banner.length) {
    html = html.replace(/<p>/i, '<p>' + banner.map(game.esc).join('<br>\n') + '<br>\n');
  }
  if (!/name="viewport"/i.test(html)) {
    html = html.replace(/<head>/i, '<head>\n<meta name="viewport" content="width=device-width, initial-scale=1"/>');
  }
  if (session.player && session.player.loc === '潮水洞穴(1,2)' && html.includes('请选择出口')
    && !html.includes('小海龟欢欢') && !(session.player.flags && session.player.flags.turtleDone)) {
    html = html.replace('请选择出口', '<a href="gCmd.do?cmd=hold">小海龟欢欢</a><br>\n请选择出口');
  }
  if (/^r0[0-3]$/.test(pageId)) {
    html = html.replace(/(maxlength="6"\s*\/?>)/i, '$1<br>\n名字最多6个字');
    if (session.nameHint) {
      html = html.replace(/<p>/i, '<p>名字「' + game.esc(session.nameHint) + '」超过6个字，没有注册。<br>\n');
      html = html.replace(/(<input\b[^>]*name="name"[^>]*value=")[^"]*(")/i, '$1' + game.esc(session.nameHint) + '$2');
    }
  }
  session.cmds = new Map();
  html = assignCmds(html, pageId, session);
  html = html.split(game.REF_SID).join(session.sid);
  return html;
}

function show(session, id, banner, via) {
  if (!pages[id]) id = 'r00';
  if (!session.player && id !== 'r00' && id !== 'r01' && id !== 'r02' && id !== 'r03') id = 'r00';
  if (via && session.page && session.page !== id) {
    session.stack.push(session.page);
    if (session.stack.length > 40) session.stack.shift();
  }
  if (session.player && session.player.dead && via === '返回游戏') {
    const view = game.sheet(session.player);
    session.player.hp = view.hp;
    session.player.mp = view.mp;
    session.player.dead = false;
  }
  session.page = id;
  if (session.player) {
    const loc = pages[id] && pages[id].loc;
    if (loc || id === gameId || id === 'r19' || id === 'r20') {
      session.player.entered = true;
      if (loc) session.player.loc = normLoc(loc);
      else if (!session.player.loc) session.player.loc = '村长家';
      session.player.where = sceneFor(session.player);
    }
  }
  return render(session, id, banner);
}

function homeId(session) {
  if (!session.player) return 'r00';
  if (session.player.entered && session.player.where && pages[session.player.where]) return session.player.where;
  if (session.page && pages[session.page]) return session.page;
  return 'r04';
}

function doUse(session, name) {
  if (!session.player) return { closed: true, text: name };
  const lines = game.applyUse(session.player, name);
  if (!lines) return { closed: true, text: name };
  let dest = bagId || session.page;
  const banner = [];
  for (let i = 0; i < lines.length; i++) {
    const line = String(lines[i]);
    if (line.indexOf('@scene:') === 0) {
      const loc = normLoc(line.slice('@scene:'.length));
      if (loc) session.player.loc = loc;
      dest = sceneFor(session.player);
    } else banner.push(line);
  }
  return { html: show(session, dest, banner, '使用') };
}

function doUnequip(session, slot) {
  if (!session.player) return { closed: true, text: '' };
  game.unequip(session.player, slot);
  const dest = equipId || session.page;
  return { html: show(session, dest, null, '卸下') };
}

function takenHtml(name) {
  if (name === '黑雨') return readPage('r01');
  if (name === '雪中莲') return readPage('r02');
  if (name === '幽思') return readPage('r03');
  let html = readPage('r01');
  html = html.split('黑雨01').join(name + '01').split('黑雨').join(game.esc(name));
  html = html.replace(/(<input\b[^>]*name="name"[^>]*value=")[^"]*(")/i, '$1' + game.esc(name) + '$2');
  return html;
}

function registerPlayer(session, raw) {
  const q = new URLSearchParams(raw || '');
  const name = Array.from(String(q.get('name') || '').replace(/[<>]/g, '').trim()).join('');
  const sex = q.get('sex') === '1' ? '女' : '男';
  if (!name) return { page: 'r00' };
  if (name.length > 6) return { long: name };
  if (TAKEN.has(name) || usedNames.has(name)) return { taken: name };
  usedNames.add(name);
  const sid = newSid();
  sessions.delete(session.sid);
  const next = makeSession(sid);
  next.player = game.newPlayer(name, sex);
  next.player.id = playerId(sid);
  next.page = 'r04';
  return { session: next, page: 'r04' };
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(zlib.crc32(body), 0);
  return Buffer.concat([len, body, crc]);
}

function solidPng(w, h, rgba) {
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) {
    const row = y * (w * 4 + 1);
    raw[row] = 0;
    for (let x = 0; x < w; x++) {
      const o = row + 1 + x * 4;
      const edge = x === 0 || y === 0 || x === w - 1 || y === h - 1;
      raw[o] = edge ? 40 : rgba[0];
      raw[o + 1] = edge ? 40 : rgba[1];
      raw[o + 2] = edge ? 40 : rgba[2];
      raw[o + 3] = 255;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([
    sig,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', zlib.deflateSync(raw)),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function mimeOf(buf) {
  if (buf.length >= 6 && buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46) return 'image/gif';
  if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xd8) return 'image/jpeg';
  if (buf.length >= 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'image/png';
  if (buf.length >= 4 && buf[0] === 0 && buf[1] === 0 && buf[2] === 1 && buf[3] === 0) return 'image/x-icon';
  return 'application/octet-stream';
}

const images = new Map();
if (fs.existsSync(STATIC_DIR)) {
  for (const name of fs.readdirSync(STATIC_DIR)) {
    const file = path.join(STATIC_DIR, name);
    if (!fs.statSync(file).isFile()) continue;
    const buf = fs.readFileSync(file);
    images.set(name, { buf, type: mimeOf(buf) });
  }
}

function drawShot(html, file) {
  const py = [
    'import sys, re',
    'from PIL import Image, ImageDraw, ImageFont',
    'html = sys.stdin.read()',
    'path = "/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc"',
    'font = None',
    'for idx in range(12):',
    '    try:',
    '        f = ImageFont.truetype(path, 18, index=idx)',
    '    except Exception:',
    '        break',
    '    name = " ".join(f.getname())',
    '    if "CJK SC" in name or name.endswith(" SC"):',
    '        font = f',
    '        break',
    'if font is None:',
    '    font = ImageFont.truetype(path, 18, index=0)',
    'body = re.search(r"<body[^>]*>([\\s\\S]*)</body>", html, re.I)',
    'raw = body.group(1) if body else html',
    'raw = re.sub(r"<br\\s*/?>", "\\n", raw, flags=re.I)',
    'raw = re.sub(r"</p>", "\\n", raw, flags=re.I)',
    'raw = re.sub(r"<a\\b[^>]*>", "\\x01", raw, flags=re.I)',
    'raw = re.sub(r"</a>", "\\x02", raw, flags=re.I)',
    'raw = re.sub(r"<[^>]+>", "", raw)',
    'raw = raw.replace("&nbsp;", " ").replace("&amp;", "&").replace("&lt;", "<").replace("&gt;", ">").replace("&#160;", " ")',
    'rows = []',
    'link = False',
    'buf = ""',
    'cur = []',
    'def flush():',
    '    global buf',
    '    if buf:',
    '        cur.append((buf, link))',
    '        buf = ""',
    'for ch in raw:',
    '    if ch == "\\x01":',
    '        flush(); link = True',
    '    elif ch == "\\x02":',
    '        flush(); link = False',
    '    elif ch == "\\n":',
    '        flush()',
    '        rows.append(cur)',
    '        cur = []',
    '    else:',
    '        buf += ch',
    'flush()',
    'rows.append(cur)',
    'vis = []',
    'limit = 18',
    'for segs in rows:',
    '    col = 0',
    '    row = []',
    '    for text, is_link in segs:',
    '        i = 0',
    '        while i < len(text):',
    '            room = limit - col',
    '            if room <= 0:',
    '                vis.append(row); row = []; col = 0; room = limit',
    '            take = text[i:i+room]',
    '            row.append((take, is_link))',
    '            col += len(take)',
    '            i += len(take)',
    '    vis.append(row)',
    'width = 390',
    'line_h = 24',
    'height = 52 + max(1, len(vis)) * line_h + 20',
    'im = Image.new("RGB", (width, height), (255, 255, 255))',
    'dr = ImageDraw.Draw(im)',
    'dr.rectangle((0, 0, width, 40), fill=(20, 60, 120))',
    'dr.text((12, 10), "西游情人谷(18~20区)", font=font, fill=(255, 255, 255))',
    'for _frame in range(120):',
    '    y = 52',
    '    for row in vis:',
    '        x = 12',
    '        for text, is_link in row:',
    '            color = (0, 0, 238) if is_link else (17, 17, 17)',
    '            dr.text((x, y), text, font=font, fill=color)',
    '            x += int(dr.textlength(text, font=font))',
    '        y += line_h',
    'im.save(sys.argv[1], "PNG")',
  ].join('\n');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const run = spawnSync('python3', ['-c', py, file], {
    input: html,
    encoding: 'utf8',
    maxBuffer: 32 * 1024 * 1024,
  });
  if (run.status !== 0 || !fs.existsSync(file)) {
    fs.writeFileSync(file, solidPng(360, 640, [255, 255, 255]));
    return false;
  }
  return true;
}

function selfTest(file) {
  const session = makeSession();
  session.player = game.newPlayer('试', '男');
  session.player.id = playerId(session.sid);
  session.player.entered = true;
  const steps = [];
  render(session, gameId);
  const hits = [...session.cmds.entries()];

  let move = null;
  for (const [cmd, hit] of hits) {
    if (!/^(?:上|下|左|右):/.test(hit.orig || hit.text)) continue;
    const dest = resolve(session, cmd);
    if (dest.page) {
      move = { text: hit.orig || hit.text, id: dest.page };
      break;
    }
  }
  if (move) {
    const dest = move.text.replace(/^(?:上|下|左|右):/, '').replace(/\s+/g, '').replace(/（危）|\(危\)/g, '').replace(/，/g, ',');
    const loc = String(pages[move.id].loc || '').replace(/\s+/g, '').replace(/（危）|\(危\)/g, '').replace(/，/g, ',');
    const ok = loc === dest;
    steps.push({
      step: 'move',
      passed: !!ok,
      detail: ok ? 'walked through ' + move.text : 'exit did not open ' + dest,
    });
  } else {
    steps.push({ step: 'move', passed: false, detail: 'no recorded exit from the start page' });
  }

  const queue = [gameId];
  const seen = new Set();
  let act = null;
  while (queue.length && seen.size < 50 && !act) {
    const id = queue.shift();
    if (seen.has(id)) continue;
    seen.add(id);
    const links = pages[id].links;
    for (let i = 0; i < links.length; i++) {
      const text = links[i][1];
      const target = edges[id + ':' + i];
      if (!target) continue;
      if (/攻击|普攻|拔草|螃蟹|洞穴蟹|任务/.test(text)) {
        act = { text, id: target };
        break;
      }
      if (/^(?:上|下|左|右):|未接|刷新/.test(text) && queue.length < 40) queue.push(target);
    }
  }
  if (act) {
    const html = readPage(act.id);
    const ok = html.indexOf('该功能暂未开放') < 0 && html.length > 80;
    steps.push({
      step: 'act',
      passed: ok,
      detail: ok ? 'opened ' + act.text : 'action page was empty',
    });
  } else {
    steps.push({ step: 'act', passed: false, detail: 'no recorded action link' });
  }

  let hud = null;
  for (const [cmd, hit] of hits) {
    if ((hit.orig || hit.text) !== '状态') continue;
    const dest = resolve(session, cmd);
    if (dest.page) hud = dest.page;
  }
  if (hud) {
    const html = readPage(hud);
    const ok = /HP[:：]/.test(html) && /等级[:：]/.test(html);
    steps.push({
      step: 'hud',
      passed: ok,
      detail: ok ? 'status shows HP and level' : 'status page missing HP or level',
    });
  } else {
    steps.push({ step: 'hud', passed: false, detail: 'status link has no recorded page' });
  }

  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ version: 1, steps }, null, 2));
  return steps.every((s) => s.passed);
}

function send(res, code, type, body, session) {
  const buf = Buffer.isBuffer(body) ? body : Buffer.from(body);
  const headers = {
    'Content-Type': type,
    'Content-Length': buf.length,
    'Cache-Control': 'no-cache',
  };
  if (session) headers['Set-Cookie'] = 'sid=' + session.sid + '; Path=/; HttpOnly';
  res.writeHead(code, headers);
  res.end(buf);
}

function outsideHtml() {
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE html PUBLIC "-//WAPFORUM//DTD XHTML Mobile 1.0//EN" "http://www.wapforum.org/DTD/xhtml-mobile10.dtd">',
    '<html xmlns="http://www.w3.org/1999/xhtml">',
    '<head>',
    '<meta name="viewport" content="width=device-width, initial-scale=1"/>',
    '<title>西游情人谷(18~20区)</title>',
    '<link href="game.css" type="text/css" rel="stylesheet"/>',
    '</head>',
    '<body>',
    '<p>站外链接<br>',
    '<a href="back">返回上一级</a><br>',
    '<a href="./">返回游戏</a><br>',
    '</p>',
    '</body></html>',
  ].join('\n');
}

function closedHtml(text) {
  const label = text ? game.esc(String(text)) : '';
  const extra = label ? label + '<br>\n' : '';
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE html PUBLIC "-//WAPFORUM//DTD XHTML Mobile 1.0//EN" "http://www.wapforum.org/DTD/xhtml-mobile10.dtd">',
    '<html xmlns="http://www.w3.org/1999/xhtml">',
    '<head>',
    '<meta name="viewport" content="width=device-width, initial-scale=1"/>',
    '<title>西游情人谷(18~20区)</title>',
    '<link href="game.css" type="text/css" rel="stylesheet"/>',
    '</head>',
    '<body>',
    '<p>' + extra + '该功能暂未开放<br>',
    '<a href="back">返回上一级</a><br>',
    '<a href="./">返回游戏</a><br>',
    '</p>',
    '</body></html>',
  ].join('\n');
}

function cookieSid(req) {
  const h = req.headers.cookie || '';
  const all = [];
  const re = /(?:^|;\s*)sid=([^;]+)/g;
  let m;
  while ((m = re.exec(h))) all.push(decodeURIComponent(m[1]));
  for (let i = all.length - 1; i >= 0; i--) {
    if (sessions.has(all[i])) return all[i];
  }
  return all.length ? all[all.length - 1] : '';
}

function handle(req, res, raw) {
  let url;
  try {
    url = new URL(req.url, 'http://127.0.0.1');
  } catch (e) {
    send(res, 400, 'text/html; charset=UTF-8', closedHtml(''));
    return;
  }
  const pathname = decodeURIComponent(url.pathname);
  let session = sessions.get(cookieSid(req));
  if (!session) session = makeSession();

  if (pathname === '/game.css' || pathname === '/g1570/game.css') {
    send(res, 200, 'text/css; charset=UTF-8', fs.readFileSync(CSS_PATH), session);
    return;
  }
  if (/\.(img|gif|png|jpg|jpeg|ico)$/i.test(pathname)) {
    const pic = images.get(path.basename(pathname));
    if (!pic) {
      send(res, 404, 'text/plain; charset=UTF-8', '');
      return;
    }
    send(res, 200, pic.type, pic.buf);
    return;
  }
  if (pathname === '/' || pathname === '/index.html') {
    send(res, 200, 'text/html; charset=UTF-8', show(session, homeId(session)), session);
    return;
  }
  if (pathname === '/back' || pathname.endsWith('/back')) {
    const id = session.stack.pop() || session.page || 'r00';
    send(res, 200, 'text/html; charset=UTF-8', show(session, id), session);
    return;
  }
  if (pathname === '/gCmd.do' || pathname.endsWith('/gCmd.do')) {
    const cmd = url.searchParams.get('cmd') || '';
    const hit = resolve(session, cmd);
    if (hit.outsideNote) {
      send(res, 200, 'text/html; charset=UTF-8', outsideHtml(), session);
      return;
    }
    if (hit.act && hit.act.indexOf('hotkey:') === 0 && session.player) {
      session.player.hotkeyPick = hit.act.slice(7);
      send(res, 200, 'text/html; charset=UTF-8', show(session, 'hotkey-pick', null, '快捷键'), session);
      return;
    }
    if (hit.act && hit.act.indexOf('sethot:') === 0 && session.player) {
      const skill = hit.act.slice(7);
      const slot = String(session.player.hotkeyPick || '2');
      hotkeysOf(session.player)[slot] = skill === '选择' ? '' : skill;
      send(res, 200, 'text/html; charset=UTF-8', show(session, 'hotkeys', null, '快捷键'), session);
      return;
    }
    if (hit.act && hit.act.indexOf('equip:') === 0 && session.player) {
      const name = hit.act.slice(6);
      const slot = session.player.equipPick || '';
      const prev = slot ? (session.player.equip[slot] || '') : '';
      const lines = game.applyUse(session.player, name);
      if (!lines) {
        send(res, 200, 'text/html; charset=UTF-8', closedHtml(name), session);
        return;
      }
      const banner = [];
      if (prev && prev !== name) banner.push('你卸下了' + prev);
      for (let i = 0; i < lines.length; i++) banner.push(lines[i]);
      send(res, 200, 'text/html; charset=UTF-8', show(session, equipId, banner, '使用'), session);
      return;
    }
    if (hit.form === 'register' && req.method === 'POST') {
      const made = registerPlayer(session, raw);
      const who = made.session || session;
      if (made.long) {
        who.nameHint = made.long;
        who.page = 'r00';
        send(res, 200, 'text/html; charset=UTF-8', show(who, 'r00'), who);
        who.nameHint = '';
        return;
      }
      if (made.taken) {
        const pageId = made.taken === '雪中莲' ? 'r02' : (made.taken === '幽思' ? 'r03' : 'r01');
        who.page = pageId;
        let html = takenHtml(made.taken);
        html = game.applyClock(html);
        if (!/name="viewport"/i.test(html)) {
          html = html.replace(/<head>/i, '<head>\n<meta name="viewport" content="width=device-width, initial-scale=1"/>');
        }
        who.cmds = new Map();
        html = assignCmds(html, pageId, who);
        html = html.split(game.REF_SID).join(who.sid);
        send(res, 200, 'text/html; charset=UTF-8', html, who);
        return;
      }
      send(res, 200, 'text/html; charset=UTF-8', show(who, made.page), who);
      return;
    }
    if (hit.form === 'search' && req.method === 'POST' && session.player) {
      const kw = decodeText(new URLSearchParams(raw).get('kw') || '').trim();
      const from = hit.pageId || session.page;
      if (shopPages.has(from) || from === 'shop-find') {
        session.player.shopQuery = kw;
        session.player.shopFrom = from === 'shop-find' ? (session.player.shopFrom || shopAllId) : from;
        send(res, 200, 'text/html; charset=UTF-8', show(session, 'shop-find', null, '物品搜索'), session);
        return;
      }
      session.player.bagQuery = kw;
      send(res, 200, 'text/html; charset=UTF-8', show(session, 'bag-find', null, '物品搜索'), session);
      return;
    }
    if (hit.form === 'price' && req.method === 'POST' && session.player) {
      const price = decodeText(new URLSearchParams(raw).get('price') || '').replace(/[^\d]/g, '');
      let here = '';
      try { here = readPage(hit.pageId); } catch (e) { here = ''; }
      let stallName = (session.player.stall && session.player.stall.name) || '';
      if (!stallName) {
        const named = here.match(/请输入([^<（(]{1,40})的销售价格/);
        if (named) stallName = named[1].trim();
      }
      if (!stallName || !price) {
        send(res, 200, 'text/html; charset=UTF-8', show(session, hit.pageId || session.page), session);
        return;
      }
      const from = (session.player.stall && session.player.stall.from) || hit.pageId;
      session.player.stall = { name: stallName, price: price, from: from };
      send(res, 200, 'text/html; charset=UTF-8', show(session, 'stall-done', null, '挂出销售'), session);
      return;
    }
    if (hit.form === 'sellcount' && req.method === 'POST' && session.player) {
      const n = Math.floor(Number(decodeText(new URLSearchParams(raw).get('count') || '')) || 0);
      let here = '';
      try { here = readPage(hit.pageId); } catch (e) { here = ''; }
      const named = here.match(/\[我的物品\](?:<br\s*\/?>|\s)*([^<\n]{1,40})/i);
      const sellName = named ? named[1].trim() : '';
      const unit = sellPrice.get(sellName) || 0;
      const owned = (session.player.items && session.player.items[sellName]) || 0;
      if (!sellName || !unit || n < 1 || n > owned) {
        send(res, 200, 'text/html; charset=UTF-8', show(session, hit.pageId || session.page), session);
        return;
      }
      const gross = unit * n;
      const pay = Math.floor(gross / 10);
      session.player.items[sellName] = owned - n;
      if (session.player.items[sellName] <= 0) delete session.player.items[sellName];
      session.player.silver = (session.player.silver || 0) + pay;
      session.player.sellNote = '你卖掉了' + sellName + 'x' + n + '，物品原价值' + gross + '两银两，折价后获得了' + pay + '两银两';
      send(res, 200, 'text/html; charset=UTF-8', show(session, 'sell-done', null, '卖掉'), session);
      return;
    }
    if (hit.form === 'buy' && req.method === 'POST' && session.player) {
      const count = decodeText(new URLSearchParams(raw).get('count') || '1');
      const dest = finishBuy(session.player, count);
      const back = (!session.player.buyFlash && hit.pageId && hit.pageId !== 'buy-now' && pages[hit.pageId]) ? hit.pageId : dest;
      send(res, 200, 'text/html; charset=UTF-8', show(session, back, null, '购买'), session);
      return;
    }
    if (hit.act && hit.act.indexOf('use:') === 0) {
      const name = hit.act.slice(4);
      if (game.knownUse(name)) {
        const used = doUse(session, name);
        if (used.html) send(res, 200, 'text/html; charset=UTF-8', used.html, session);
        else send(res, 200, 'text/html; charset=UTF-8', closedHtml(name), session);
        return;
      }
      send(res, 200, 'text/html; charset=UTF-8', show(session, detailId(name), null, '使用'), session);
      return;
    }
    if (hit.act && hit.act.indexOf('look:') === 0) {
      const id = itemPage.get(hit.act.slice(5));
      if (id) send(res, 200, 'text/html; charset=UTF-8', show(session, id, null, hit.text), session);
      else send(res, 200, 'text/html; charset=UTF-8', closedHtml(hit.act.slice(5)), session);
      return;
    }
    if (hit.act && hit.act.indexOf('quest:') === 0) {
      const id = questDetailId(hit.act.slice(6));
      if (id) send(res, 200, 'text/html; charset=UTF-8', show(session, id, null, hit.text), session);
      else send(res, 200, 'text/html; charset=UTF-8', closedHtml(hit.text || ''), session);
      return;
    }
    if (session.player && (hit.text === '基础操作屏蔽' || hit.text === '基础操作显示')) {
      session.player.hudOff = hit.text === '基础操作屏蔽';
      const stay = (hit.hit && hit.hit.pageId) || session.page;
      send(res, 200, 'text/html; charset=UTF-8', show(session, stay), session);
      return;
    }
    if (session.player && (hit.text === '返回上一级' || hit.text === '返回上级')) {
      const back = session.stack.pop() || sceneFor(session.player);
      send(res, 200, 'text/html; charset=UTF-8', show(session, back), session);
      return;
    }
    if (session.player && (hit.text === '开' || hit.text === '关') && hit.hit && hit.hit.pageId) {
      let here = '';
      try { here = readPage(hit.hit.pageId); } catch (e) { here = ''; }
      if (here.indexOf('杀戮') >= 0) {
        session.player.pk = hit.text === '开';
        send(res, 200, 'text/html; charset=UTF-8', show(session, hit.hit.pageId), session);
        return;
      }
    }
    const linkEdged = hit.hit && hit.hit.index >= 0 && !!edges[hit.hit.pageId + ':' + hit.hit.index];
    if (!linkEdged && session.player && hit.text === '卸下' && hit.hit && hit.hit.slot && session.player.equip[hit.hit.slot]) {
      const name = session.player.equip[hit.hit.slot];
      game.unequip(session.player, hit.hit.slot);
      send(res, 200, 'text/html; charset=UTF-8', show(session, equipId, ['你卸下了' + name], '卸下'), session);
      return;
    }
    if (!linkEdged && session.player && hit.text === '使用' && hit.hit && hit.hit.slot && !session.player.equip[hit.hit.slot]) {
      session.player.equipPick = hit.hit.slot;
      send(res, 200, 'text/html; charset=UTF-8', show(session, 'equip-pick', null, '使用'), session);
      return;
    }
    if (hit.hit && session.player && hit.hit.slot && session.player.equip[hit.hit.slot]
      && hit.hit.text === session.player.equip[hit.hit.slot]) {
      const name = session.player.equip[hit.hit.slot];
      game.unequip(session.player, hit.hit.slot);
      send(res, 200, 'text/html; charset=UTF-8', show(session, equipId, ['你卸下了' + name], '卸下'), session);
      return;
    }
    if ((hit.text === '使用' || (hit.hit && hit.hit.orig === '使用')) && session.player && hit.hit) {
      const pageLinks = (pages[hit.hit.pageId] && pages[hit.hit.pageId].links) || [];
      const name = game.itemNameFrom(pageLinks, hit.hit.index, readPage(hit.hit.pageId));
      const prev = hit.hit.index > 0 ? (pageLinks[hit.hit.index - 1][1] || '') : '';
      const fromRow = /^(?:\d+\.)?.+?x\d+$/.test(prev);
      if (name && game.knownUse(name)) {
        const used = doUse(session, name);
        if (used.html) send(res, 200, 'text/html; charset=UTF-8', used.html, session);
        else send(res, 200, 'text/html; charset=UTF-8', closedHtml(name), session);
        return;
      }
      if (name && fromRow) {
        send(res, 200, 'text/html; charset=UTF-8', show(session, detailId(name), null, '使用'), session);
        return;
      }
    }
    if (hit.page) {
      send(res, 200, 'text/html; charset=UTF-8', show(session, hit.page, null, hit.text), session);
      return;
    }
    if (hit.text === '关闭') {
      const back = session.stack.pop() || (session.player ? sceneFor(session.player) : (session.page || 'r00'));
      send(res, 200, 'text/html; charset=UTF-8', show(session, back), session);
      return;
    }
    send(res, 200, 'text/html; charset=UTF-8', closedHtml(hit.text || ''), session);
    return;
  }
  send(res, 200, 'text/html; charset=UTF-8', closedHtml(''), session);
}

function argValue(flag) {
  const i = process.argv.indexOf(flag);
  if (i < 0) return '';
  return process.argv[i + 1] || '';
}

const dumpFile = argValue('--dump-routes');
if (dumpFile) {
  const mobs = [];
  const seenMob = new Set();
  function addMob(name) {
    if (!name || seenMob.has(name)) return;
    seenMob.add(name);
    mobs.push(name);
  }
  for (const key of attackPage.keys()) {
    const bare = String(key).replace(/^攻击/, '').replace(/^【|】$/g, '');
    if (!anyFight(bare) && !anyFight(key)) continue;
    addMob(bare);
    addMob(String(key).replace(/^攻击/, ''));
  }
  for (const key of mobFallback.keys()) addMob(key);
  const turns = {};
  const killRels = [];
  const fightRels = [];
  const foeRels = [];
  const turnLabels = ['下.页', '上.页', '末页', '下页', '上页', '上一页', '首页'];
  for (const id of Object.keys(pages)) {
    const rel = (pages[id] && pages[id].rel) || '';
    const links = (pages[id] && pages[id].links) || [];
    const got = [];
    let fight = false;
    for (let i = 0; i < links.length; i++) {
      const text = links[i][1] || '';
      if (text === '普攻') fight = true;
      if (turnLabels.indexOf(text) < 0 || edges[id + ':' + i]) continue;
      if (turnPage(id, text)) got.push(text);
    }
    if (got.length && rel) turns[rel] = got;
    if (fight && rel) fightRels.push(rel);
    if (!rel) continue;
    let html = '';
    try { html = readPage(id); } catch (e) { html = ''; }
    if (html.indexOf('杀戮') >= 0 && html.indexOf('技能') >= 0) killRels.push(rel);
    let named = false;
    for (let i = 0; i < links.length; i++) {
      if (links[i][1] === '普攻' || links[i][1] === '查看') named = true;
    }
    if (named && /(?:【[\u4e00-\u9fff]{1,12}】|[\u4e00-\u9fff]{1,12})\[/.test(html) && rel) foeRels.push(rel);
  }
  const features = [];
  const who = [];
  for (const key of featureGoto.keys()) {
    if (String(key).indexOf('who:') === 0) who.push(String(key).slice(4));
    else features.push(key);
  }
  fs.writeFileSync(path.resolve(dumpFile), JSON.stringify({
    news: !!newsId,
    talk: !!talkHubId,
    fast: !!fastStartId,
    vip: !!vipNpcId,
    cheng: !!chengId,
    qin: !!qinId,
    qinJob: !!qinJobId,
    chengJob: !!chengJobId,
    westSteps: westJobIds.length,
    talks: [...talkFile.keys()],
    chars: [...charPage.keys()],
    charMap: Object.fromEntries(charPage),
    achieve: !!achieveId,
    features: features,
    who: who,
    mobs: mobs,
    players: [...playerSeen],
    items: [...itemPage.keys()],
    views: [...viewPage.keys()],
    turns: turns,
    killRels: killRels,
    fightRels: fightRels,
    foeRels: foeRels,
  }));
  process.exit(0);
}

const shot = argValue('--screenshot');
const testFile = argValue('--self-test');
if (shot || testFile) {
  let ok = true;
  if (shot) {
    const session = makeSession();
    const html = render(session, gameId);
    if (html.indexOf(game.REF_SID) >= 0) ok = false;
    const drawn = drawShot(html, path.resolve(shot));
    if (!drawn) ok = false;
  }
  if (testFile) {
    const passed = selfTest(path.resolve(testFile));
    if (!passed) ok = false;
  }
  process.exit(ok ? 0 : 1);
}

const server = http.createServer((req, res) => {
  const chunks = [];
  let size = 0;
  req.on('data', (c) => {
    size += c.length;
    if (size < 100000) chunks.push(c);
  });
  req.on('end', () => {
    try {
      handle(req, res, Buffer.concat(chunks).toString('utf8'));
    } catch (err) {
      send(res, 500, 'text/html; charset=UTF-8', closedHtml(''));
    }
  });
});

server.listen(PORT, HOST, () => {
  console.log('手机浏览器打开 http://127.0.0.1:' + PORT + '/');
});
