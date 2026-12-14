'use strict';

const fs = require('fs');
const path = require('path');

const HUD = new Set([
  '未接', '任务', '刷新', '状态', '物品', '我的状态', '我的装备', '快速回城', '拍卖市场',
  '基础操作屏蔽', '队伍', '国家', '聊天', '宠物', '排行', '攻城', '住宅', '好友', '功能',
  '修炼', '腾云', '福利', '娱乐', '攻略', '宝宝', '天赋', '游戏首页', '小Q报时', '畅玩',
  '返回游戏', '返回场景', '返回列表', '查看', '挂牌物品列表',
]);

const talks = new Map();
const sideTalks = new Map();
const actors = new Map();
const buyCost = new Map();
const blobs = [];
const talkIds = new Set();
const catalog = { '支线': [], '每日': [], '赏金': [], '副本': [], '关键': [] };
const SKIP_SPEAKER = new Set([
  '继续', '返回', '攻击', '普攻', '状态', '物品', '任务', '未接', '查看', '刷新', '传送',
  '详情', '对话', '主线', '确定', '取消', '购买', '使用', '你', '自己', '生命', '内力',
  '经验', '银两', '卖东西', '关键', '支线', '副本', '赏金', '每日', '昵称', '等级',
  '装备', '技能', '宠物', '功能', '返回游戏', '返回场景',
]);
const questPage = new Map();
let shopHome = '';
let stats = { scenes: 0, talks: 0, sides: 0, buys: 0 };

function plain(html) {
  return String(html || '').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();
}

function fileOrder(rel) {
  const m = String(rel || '').match(/(?:^|\/)([qmf])(\d+)/i);
  if (!m) return [9, 0];
  const kind = { q: 0, m: 1, f: 2 }[m[1].toLowerCase()];
  return [kind == null ? 9 : kind, Number(m[2])];
}

function pushName(map, name, row) {
  if (!name || name.length < 2 || name.length > 12) return;
  if (!map.has(name)) map.set(name, []);
  map.get(name).push(row);
}

function classifyQuest(label) {
  if (/支/.test(label)) return '支线';
  if (/每日/.test(label)) return '每日';
  if (/赏金/.test(label)) return '赏金';
  if (/副本/.test(label)) return '副本';
  return '关键';
}

function coreName(label) {
  return String(label || '').replace(/^[（(【\[]?(支|每日|赏金|副本|转职|关键)[）)】\]]?/, '').replace(/[（(【\[]/g, '').trim();
}

function keepName(name) {
  if (!name || SKIP_SPEAKER.has(name)) return '';
  if (name.length < 2 || name.length > 8) return '';
  return name;
}

function load(pages, edges, htmlDir) {
  talks.clear();
  sideTalks.clear();
  actors.clear();
  buyCost.clear();
  blobs.length = 0;
  talkIds.clear();
  questPage.clear();
  shopHome = '';
  for (const key of Object.keys(catalog)) catalog[key] = [];
  const ids = Object.keys(pages).filter((id) => /^p/.test(id) || /^q/.test(id));
  ids.sort((a, b) => {
    const ka = fileOrder(pages[a].rel);
    const kb = fileOrder(pages[b].rel);
    if (ka[0] !== kb[0]) return ka[0] - kb[0];
    if (ka[1] !== kb[1]) return ka[1] - kb[1];
    return a < b ? -1 : 1;
  });
  stats = { scenes: 0, talks: 0, sides: 0, buys: 0, places: 0 };
  const pending = new Map();
  const seenCatalog = new Set();
  for (let n = 0; n < ids.length; n++) {
    const id = ids[n];
    const page = pages[id];
    let html = '';
    try { html = fs.readFileSync(path.join(htmlDir, id + '.html'), 'utf8'); } catch (e) { continue; }
    const text = plain(html);
    const order = fileOrder(page.rel);
    const bought = text.match(/你花了(\d+)两银两购买了/);
    if (bought) buyCost.set(id, Number(bought[1]));
    if (!shopHome && (text.includes('请选择你要购买的物品') || text.includes('综合超市'))) shopHome = id;
    if (text.includes('当前的可接任务有')) {
      const links = page.links || [];
      for (let i = 0; i < links.length; i++) {
        const label = links[i][1] || '';
        if (!label || label === '支线' || label === '关键' || label === '副本' || label === '每日' || label === '赏金') continue;
        if (/返回|查看已接/.test(label)) continue;
        if (seenCatalog.has(label)) continue;
        seenCatalog.add(label);
        catalog[classifyQuest(label)].push(label);
      }
    }
    const loc = page.loc;
    if (loc && text.includes('请选择出口')) {
      stats.scenes += 1;
      const cut = html.split('请选择出口')[0].split('你看到')[0];
      const found = [];
      const re = /<a\b[^>]*>([\s\S]*?)<\/a>/gi;
      let m;
      while ((m = re.exec(cut))) {
        const name = m[1].replace(/<[^>]+>/g, '').replace(/\s+/g, '').trim();
        if (!name || HUD.has(name) || /^(上|下|左|右)(:|$)/.test(name) || /^查看地图/.test(name)) continue;
        found.push(name);
      }
      if (!actors.has(loc)) actors.set(loc, new Map());
      const bag = actors.get(loc);
      const links = page.links || [];
      for (let i = 0; i < found.length; i++) {
        const name = found[i];
        let via = '';
        for (let j = 0; j < links.length; j++) {
          if (links[j][1] === name) {
            via = edges[id + ':' + j] || '';
            if (via) break;
          }
        }
        if (bag.has(name) && (bag.get(name) || !via)) continue;
        bag.set(name, via);
      }
      continue;
    }
    if (text.includes('请选择你要购买的物品') || text.includes('[我的物品]') || text.includes('[我的技能]') || text.includes('昵称:')) continue;
    if (!/[：:∶︰]/.test(text) && !/【/.test(text)) continue;
    const head = text.slice(0, 420);
    const names = [];
    const speakerRe = /([\u4e00-\u9fff]{2,8})[：:∶︰]/g;
    let sm;
    while ((sm = speakerRe.exec(head))) {
      const who = keepName(sm[1]);
      if (who) names.push(who);
    }
    if (!names.length) {
      const talkTo = head.match(/[与和跟]([\u4e00-\u9fff]{2,8})说话/);
      const npc = head.match(/NPC：([\u4e00-\u9fff]{2,8})/);
      if (talkTo && keepName(talkTo[1])) names.push(talkTo[1]);
      if (npc && keepName(npc[1])) names.push(npc[1]);
    }
    const base = String(page.rel || '').replace(/^.*\//, '').replace(/\.html$/i, '');
    const parts = base.split('_').filter(Boolean);
    const fromFile = keepName((parts[parts.length - 1] || '').replace(/[^\u4e00-\u9fff]/g, ''));
    if (fromFile) names.push(fromFile);
    const links = page.links || [];
    for (let i = 0; i < links.length; i++) {
      const back = String(links[i][1] || '').match(/^返回([\u4e00-\u9fff]{2,8})/);
      if (back && keepName(back[1])) names.push(back[1]);
    }
    if (!names.length) continue;
    const uniq = [];
    for (let i = 0; i < names.length; i++) if (uniq.indexOf(names[i]) < 0) uniq.push(names[i]);
    const kill = text.match(/(?:杀掉|击杀)【?([\u4e00-\u9fff]{1,12})】?[xX×](\d+)/);
    const row = { id: id, order: order[1], blob: text.slice(0, 280), need: null, ask: '', cost: null };
    const lose = text.match(/失去([\u4e00-\u9fff【】〖〗]{1,16})x(\d+)/);
    if (lose) row.cost = { name: lose[1], n: Number(lose[2]) };
    if (kill) pending.set(names[0], { name: kill[1], n: Number(kill[2]), ask: id });
    const hold = pending.get(names[0]);
    if (hold && hold.ask !== id && /经验\+\d+/.test(text) && /做得好|解决了|干得不错|谢谢你|这么快|多谢了|功夫又见长|获得\d+/.test(text)) {
      row.need = { name: hold.name, n: hold.n };
      row.ask = hold.ask;
      pending.delete(names[0]);
    }
    const bucket = order[0] === 0 ? talks : sideTalks;
    for (let i = 0; i < uniq.length; i++) pushName(bucket, uniq[i], row);
    talkIds.add(id);
    blobs.push(row);
    if (!text.includes('当前的可接任务有')) {
      const titled = text.match(/（支）[\u4e00-\u9fff]{2,16}/) || text.match(/【(?:每日|赏金|副本|转职|师门)】[^：:\s]{2,24}/);
      if (titled) {
        const full = titled[0].replace(/\s+/g, '');
        if (!questPage.has(full)) questPage.set(full, id);
        const core = coreName(full);
        if (core && !questPage.has(core)) questPage.set(core, id);
      }
    }
    stats.talks += order[0] === 0 ? 1 : 0;
    stats.sides += order[0] === 0 ? 0 : 1;
  }
  stats.buys = buyCost.size;
  stats.places = actors.size;
  return stats;
}

function rowsNamed(map, name) {
  const rows = [];
  const seen = new Set();
  if (!name || !map) return rows;
  for (const key of map.keys()) {
    if (key !== name) {
      const short = key.length < name.length ? key : name;
      const long = key.length < name.length ? name : key;
      if (short.length < 3 || long.length - short.length > 6 || long.slice(-short.length) !== short) continue;
    }
    const list = map.get(key) || [];
    for (let i = 0; i < list.length; i++) {
      if (seen.has(list[i].id)) continue;
      seen.add(list[i].id);
      rows.push(list[i]);
    }
  }
  rows.sort((a, b) => a.order - b.order || (a.id < b.id ? -1 : 1));
  return rows;
}

function matchName(text) {
  const raw = String(text || '');
  let best = '';
  const maps = [talks, sideTalks];
  for (let p = 0; p < maps.length; p++) {
    for (const name of maps[p].keys()) {
      if (raw.indexOf(name) >= 0 && name.length > best.length) best = name;
    }
  }
  return best;
}

function tallyOf(player, name) {
  const tally = (player && player.tally) || {};
  if (tally[name]) return tally[name];
  const bare = name.replace(/【|】/g, '');
  return tally[bare] || tally['【' + bare + '】'] || 0;
}

function itemCount(player, name) {
  const items = (player && player.items) || {};
  if (items[name]) return items[name];
  const bare = String(name || '').replace(/【|】|〖|〗/g, '');
  return items[bare] || items['【' + bare + '】'] || 0;
}

function blocked(player, row) {
  if (!row) return false;
  if (row.need && tallyOf(player, row.need.name) < row.need.n) return true;
  if (row.cost && itemCount(player, row.cost.name) < row.cost.n) return true;
  return false;
}

function isTalk(id) {
  return talkIds.has(id);
}

function continueFrom(player, pageId, text) {
  const name = matchName(text);
  if (name && pageId) {
    const sides = rowsNamed(sideTalks, name);
    for (let i = 0; i < sides.length; i++) {
      if (sides[i].id !== pageId) continue;
      for (let j = i + 1; j < sides.length; j++) {
        if (player.seen && player.seen[sides[j].id]) continue;
        if (blocked(player, sides[j])) return sides[j].ask || sides[i].id;
        return sides[j].id;
      }
      return '';
    }
  }
  if (String(text || '').indexOf('<') >= 0) return '';
  return nextTalk(player, text);
}

function nextTalk(player, text) {
  if (/^(?:上|下|左|右):/.test(String(text || ''))) return '';
  if (/^(?:去|进入)/.test(String(text || ''))) return '';
  const name = matchName(text);
  if (!name) return '';
  const mains = rowsNamed(talks, name);
  for (let i = 0; i < mains.length; i++) {
    const row = mains[i];
    if (name === '船夫' && row.order <= 78 && player.step !== 'boat' && player.step !== 'changan') continue;
    if (row.order <= 78 && name !== '船夫') continue;
    if (player.seen && player.seen[row.id]) continue;
    if (blocked(player, row)) return row.ask || (i > 0 ? mains[i - 1].id : '');
    return row.id;
  }
  const sides = rowsNamed(sideTalks, name);
  const owned = player.quests || [];
  for (let i = 0; i < sides.length; i++) {
    const row = sides[i];
    if (player.seen && player.seen[row.id]) continue;
    const hit = owned.some((q) => row.blob.indexOf(coreName(q)) >= 0 && coreName(q).length >= 2);
    if (!hit) continue;
    if (blocked(player, row)) return row.ask || (i > 0 ? sides[i - 1].id : '');
    return row.id;
  }
  return '';
}

function actorNames(loc) {
  const bag = actors.get(loc);
  if (!bag) return [];
  return Array.from(bag.keys());
}

function actorVia(loc, name) {
  const bag = actors.get(loc);
  if (!bag || !bag.has(name)) return '';
  return bag.get(name) || '';
}

function costOf(id) {
  return buyCost.get(id) || 0;
}

function shopId() {
  return shopHome;
}

function groups() {
  return catalog;
}

function blobHasQuest(blob, label) {
  if (!label || !blob) return false;
  if (blob.indexOf(label) >= 0) return true;
  const kind = String(label).match(/【(每日|赏金|副本|转职|师门)】/);
  const side = String(label).indexOf('（支）') === 0;
  const core = coreName(label);
  if (!core || core.length < 2) return false;
  let from = 0;
  while (from < blob.length) {
    const i = blob.indexOf(core, from);
    if (i < 0) return false;
    const window = blob.slice(Math.max(0, i - 6), i);
    if (kind && window.indexOf(kind[1]) >= 0) return true;
    if (side && window.indexOf('支') >= 0) return true;
    from = i + core.length;
  }
  return false;
}

function openQuest(label) {
  const hits = [];
  for (let i = 0; i < blobs.length; i++) {
    const blob = blobs[i].blob;
    if (blob.indexOf('当前的可接任务有') >= 0) continue;
    if (!blobHasQuest(blob, label)) continue;
    hits.push(blobs[i]);
  }
  for (let i = 0; i < hits.length; i++) {
    if (hits[i].blob.indexOf('任务起始NPC') >= 0) return hits[i].id;
  }
  for (let i = 0; i < hits.length; i++) {
    if (hits[i].blob.indexOf('[我的任务]') >= 0 && hits[i].blob.indexOf('1.【') < 0) return hits[i].id;
  }
  return hits.length ? hits[0].id : '';
}

function summary() {
  return {
    scenes: stats.scenes,
    places: stats.places || actors.size,
    talks: stats.talks,
    sides: stats.sides,
    buys: stats.buys,
    quests: catalog['支线'].length + catalog['每日'].length + catalog['赏金'].length + catalog['副本'].length + catalog['关键'].length,
    chief: (talks.get('村长') || []).length,
  };
}

module.exports = {
  load: load,
  isTalk: isTalk,
  nextTalk: nextTalk,
  continueFrom: continueFrom,
  actorNames: actorNames,
  actorVia: actorVia,
  costOf: costOf,
  shopId: shopId,
  groups: groups,
  openQuest: openQuest,
  summary: summary,
};
