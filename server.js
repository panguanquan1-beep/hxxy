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
const sleepPoorId = findRel('quest-pages/q213-睡觉_10万银两_睡觉_10万银两_.html');
const sellPrice = new Map();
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
  if (html.includes('[我的物品]') && !html.includes('你身上有物品')) {
    const m = html.match(/\[我的物品\](?:<br\s*\/?>|\s)*([^<]{1,40})<br/i);
    if (m) itemPage.set(m[1].trim(), id);
  }
  if (html.includes('[我的任务]') && !/<a\b[^>]*>\s*\d+\./.test(html)) {
    const m = html.match(/\[我的任务\](?:<br\s*\/?>|\s)*([^<]{1,40})<br/i);
    if (m && !/^\d+\./.test(m[1].trim())) questPage.set(m[1].trim(), id);
  }
  if (!/请选择出口/.test(head) && /自己:/.test(head) && /普攻/.test(head)) {
    const mob = head.match(/([\u4e00-\u9fff]{1,8})\[/);
    const vit = head.match(/生命\((\d+)\/(\d+)\)/);
    if (mob && vit) {
      const cur = Number(vit[1]);
      const max = Number(vit[2]);
      const start = cur === max && !/一拳|你赢了|经验\+/.test(head);
      const key = '攻击' + mob[1];
      if (!attackPage.has(key)) attackPage.set(key, []);
      attackPage.get(key).push({ id, max, start });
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

function turnPage(pageId, text) {
  const rel = (pages[pageId] && pages[pageId].rel) || '';
  const pm = rel.match(/^(.*?)-p(\d+)\.html$/);
  if (!pm) return '';
  const stem = pm[1];
  const n = Number(pm[2]);
  let to = 0;
  if (text === '下.页' || text === '下页') to = n + 1;
  else if (text === '上.页' || text === '上页' || text === '上一页') to = n - 1;
  else if (text === '首页') to = 1;
  else if (text === '末页') {
    let best = 0;
    for (let k = 1; k < n + 40; k++) {
      if (relBy.has(stem + '-p' + k + '.html')) best = k;
    }
    to = best;
  }
  if (to < 1 || to === n) return '';
  return relBy.get(stem + '-p' + to + '.html') || '';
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
  const learned = (player && player.skills) || [];
  const names = ['普攻'].concat(['挥砍', '灵蛇', '拔草', '捕捉'].filter((n) => learned.indexOf(n) >= 0));
  const lines = ['选择技能<br>'];
  for (let i = 0; i < names.length; i++) {
    lines.push('<a href="gCmd.do?cmd=hold" data-act="sethot:' + names[i] + '">' + names[i] + '</a><br>');
  }
  lines.push('<a href="gCmd.do?cmd=hold">返回</a><br>');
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
  if (text === '物品' || text === '我的物品' || text === '返回列表') return bagId;
  if (text === '任务' || text === '返回任务列表') return questId;
  if (text === '我的装备') return equipId;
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
  if (text === '卖东西' || text === '返回列表') return 'sell';
  if (text === '睡觉（10万银两）') {
    if ((player.silver || 0) < 100000 && sleepPoorId) return sleepPoorId;
    return '';
  }
  const sold = String(text).match(/^(?:\d+\.)(.+)\((\d+)两x\d+\)$/);
  if (sold && sellPrice.has(sold[1])) {
    const name = sold[1];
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
  const npc = npcPage(player, text, hit);
  if (npc) return npc;
  const via = world.actorVia(player.loc, text);
  if (via && pages[via] && via !== hit.pageId) return via;
  const hasEdge = hit.index >= 0 && !!edges[hit.pageId + ':' + hit.index];
  if (!hasEdge) {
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
  if (text.indexOf('攻击') === 0 && attackPage.has(text)) {
    const want = game.sheet(player).hp;
    let best = null;
    for (const row of attackPage.get(text)) {
      if (!row.start) continue;
      const gap = Math.abs(row.max - want);
      if (!best || gap < best.gap || (gap === best.gap && row.id < best.id)) best = { gap, id: row.id };
    }
    if (best) {
      player.fighting = text.replace(/^攻击/, '').replace(/^【|】$/g, '');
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
    if (text === '普攻' || text === '快捷' || text === '快捷(宠物)') return hit.pageId;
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
publishPage('hotkeys', hotkeyHtml(null));
publishPage('hotkey-pick', hotkeyPickHtml(null));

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

const OUTSIDE_NAMES = new Set(['3GQQ家园社区', '返回ZUIWAP平台', '官方qq群', '修改密码']);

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
    const form = /^r0[0-3]$/.test(pageId) ? 'register' : 'closed';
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

function render(session, pageId, banner) {
  if (pageId === 'board') publishPage('board', boardHtml(''));
  if (pageId.indexOf('board-') === 0) publishPage(pageId, boardHtml(pageId.slice(6)));
  if (pageId === 'sell' && session.player) publishPage('sell', sellListHtml(session.player));
  if (pageId === 'sell-done' && session.player) publishPage('sell-done', sellDoneHtml(session.player));
  if (pageId === 'hotkeys') publishPage('hotkeys', hotkeyHtml(session.player));
  if (pageId === 'hotkey-pick') publishPage('hotkey-pick', hotkeyPickHtml(session.player));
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
    if (hit.act && hit.act.indexOf('use:') === 0) {
      const used = doUse(session, hit.act.slice(4));
      if (used.html) send(res, 200, 'text/html; charset=UTF-8', used.html, session);
      else send(res, 200, 'text/html; charset=UTF-8', closedHtml(used.text || ''), session);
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
    if (hit.hit && session.player && hit.hit.slot && session.player.equip[hit.hit.slot]
      && hit.hit.text === session.player.equip[hit.hit.slot]) {
      const worn = doUnequip(session, hit.hit.slot);
      send(res, 200, 'text/html; charset=UTF-8', worn.html, session);
      return;
    }
    if ((hit.text === '使用' || (hit.hit && hit.hit.orig === '使用')) && session.player && hit.hit) {
      const name = game.itemNameFrom(pages[hit.hit.pageId].links, hit.hit.index, readPage(hit.hit.pageId));
      if (game.knownUse(name)) {
        const used = doUse(session, name);
        if (used.html) send(res, 200, 'text/html; charset=UTF-8', used.html, session);
        else send(res, 200, 'text/html; charset=UTF-8', closedHtml(name), session);
        return;
      }
    }
    if (hit.page) {
      send(res, 200, 'text/html; charset=UTF-8', show(session, hit.page, null, hit.text), session);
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
