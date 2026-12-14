#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const APP = path.join(__dirname, '..');
const CRAFT = '/workspace/wap-replica/craft';
const HTML_DIR = path.join(APP, 'data', 'html');
const CSS_SRC = '/workspace/wap-replica/records/game.css';

function decode(s) {
  return String(s)
    .replace(/&nbsp;/gi, ' ')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&amp;/gi, '&');
}

function linkText(inner) {
  const alts = [];
  String(inner).replace(/alt="([^"]*)"/g, (_, a) => {
    alts.push(decode(a));
    return _;
  });
  let t = decode(String(inner).replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]+>/g, ''));
  t = t.replace(/\s+/g, ' ').trim();
  if (!t && alts.length) t = alts.join('');
  return t || '(空文字)';
}

function extractAnchors(html) {
  const out = [];
  const re = /<a\b([^>]*)>([\s\S]*?)<\/a>/gi;
  let m;
  while ((m = re.exec(html))) {
    const attrs = m[1];
    const hrefM = /href\s*=\s*["']([^"']*)["']/i.exec(attrs);
    const href = hrefM ? decode(hrefM[1]) : '';
    const cmdM = /[?&]cmd=([0-9a-fA-F]+)/i.exec(href);
    out.push({
      cmd: cmdM ? cmdM[1].toLowerCase() : '',
      text: linkText(m[2]),
      external: /^https?:/i.test(href) && !/gCmd\.do/i.test(href),
    });
  }
  return out;
}

function extractForms(html) {
  const out = [];
  const re = /<form\b([^>]*)>([\s\S]*?)<\/form>/gi;
  let m;
  while ((m = re.exec(html))) {
    const hrefM = /action\s*=\s*["']([^"']*)["']/i.exec(m[1]);
    const href = hrefM ? decode(hrefM[1]) : '';
    const cmdM = /[?&]cmd=([0-9a-fA-F]+)/i.exec(href);
    const sm = /type=["']submit["'][^>]*value=["']([^"']*)["']/i.exec(m[2])
      || /value=["']([^"']*)["'][^>]*type=["']submit["']/i.exec(m[2]);
    out.push({
      cmd: cmdM ? cmdM[1].toLowerCase() : '',
      text: sm ? decode(sm[1]) : '提交',
      external: false,
    });
  }
  return out;
}

function norm(html) {
  return String(html)
    .replace(/cmd=[0-9a-fA-F]+/gi, 'cmd=')
    .replace(/\d{1,2}:\d{2}(?::\d{2})?/g, '')
    .replace(/\d{4}年\d{1,2}月\d{1,2}日/g, '')
    .replace(/星期[一二三四五六日天]/g, '')
    .replace(/当前共有\d+位玩家在线/g, '')
    .replace(/\s+/g, '');
}

function hashOf(html) {
  return crypto.createHash('sha1').update(norm(html)).digest('hex');
}

function cleanLoc(s) {
  return String(s || '')
    .replace(/\s+/g, '')
    .replace(/（危）|\(危\)/g, '')
    .replace(/，/g, ',')
    .trim();
}

function locationOf(html) {
  const m = String(html).match(/([^<>]{1,48})<a\b[^>]*>未接<\/a>\|<a\b[^>]*>任务<\/a>/);
  if (!m) return '';
  return cleanLoc(m[1]);
}

function exitDest(text) {
  const m = /^(?:上|下|左|右):(.+)$/.exec(text);
  return m ? cleanLoc(m[1]) : '';
}

function scoreRel(rel) {
  let s = 50;
  if (rel === 'scene.html') s = 0;
  else if (rel === 'status.html') s = 1;
  else if (rel.startsWith('pages/')) s = 10;
  else if (rel.startsWith('quest-pages/')) s = 20;
  if (/-w\.html$/.test(rel)) s += 5;
  return s;
}

function listHtml() {
  const files = [];
  for (const name of ['scene.html', 'status.html', 'cunzhangjia-craft.html']) {
    const p = path.join(CRAFT, name);
    if (fs.existsSync(p)) files.push(p);
  }
  function walk(dir) {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, ent.name);
      if (ent.isDirectory()) walk(p);
      else if (ent.name.endsWith('.html')) files.push(p);
    }
  }
  walk(path.join(CRAFT, 'pages'));
  walk(path.join(CRAFT, 'quest-pages'));
  return files;
}

function parseIndex(md) {
  const chunks = md.split(/\n(?=## )/);
  const pages = [];
  for (const chunk of chunks) {
    const hm = chunk.match(/^## (.+)\s*$/m);
    if (!hm) continue;
    const title = hm[1].trim();
    if (title === '备注' || title === '汇总' || title === 'None') continue;
    const links = [];
    const body = chunk.split(/^- 页面链接：\s*$/m)[1] || '';
    for (const line of body.split('\n')) {
      const mm = line.match(/^\s*- (.+?) — (.+?)\s*$/);
      if (mm) links.push({ text: mm[1].trim(), status: mm[2].trim() });
    }
    pages.push({ id: title, links });
  }
  return pages;
}

function alignStatus(anchors, indexLinks) {
  const status = new Array(anchors.length).fill('');
  let j = 0;
  for (let i = 0; i < anchors.length; i++) {
    let found = -1;
    for (let k = j; k < indexLinks.length; k++) {
      if (indexLinks[k].text === anchors[i].text) {
        found = k;
        break;
      }
    }
    if (found >= 0) {
      status[i] = indexLinks[found].status;
      j = found + 1;
    }
  }
  return status;
}

function menuTarget(text, fromRel, pick) {
  const id = fromRel || '';
  const prefer = (re) => pick(re);
  if (text === '装备') {
    if (/tab-|wupin|item-/.test(id)) return prefer(/tab-zhuangbei/);
    if (/chengjiu|cj-|hub-/.test(id)) return prefer(/cj-装备/);
    if (/pl-zb|pl-zhuangbei/.test(id)) return prefer(/pl-zhuangbei/);
    return prefer(/w010-zhuangbei/);
  }
  if (text === '物品' || text === '我的物品' || text === '返回物品列表') {
    if (/shop-item|seller-/.test(id) && text === '返回物品列表') return prefer(/quanbu-p51/);
    return prefer(/w011-wupin/);
  }
  if (text === '返回商家列表') return prefer(/shop-item-406/);
  if (text === '状态' || text === '我的状态' || text === '返回我的状态') return prefer(/^status\.html$/);
  if (text === '任务') {
    if (/tab-|wupin|item-/.test(id)) return prefer(/tab-renwu/);
    return prefer(/查看已接/);
  }
  if (text === '国家') {
    if (/cj-|chengjiu|hub-/.test(id)) return prefer(/cj-国家/);
    if (/liaotian|lt-/.test(id)) return prefer(/lt-guojia/);
    return prefer(/w050-guojia\.html$/);
  }
  if (text === '好友') {
    if (/^status\.html$|w020|jindan|shengwang|mingshi|nicheng|shuoshuo|zhuangbei|zhufu/.test(id)) return prefer(/w020-haoyou/);
    return prefer(/w070-haoyou/);
  }
  if (text === '宠物') return prefer(/w061-chongwu/);
  if (text === '修炼') {
    if (/cj-|chengjiu|hub-/.test(id)) return prefer(/cj-修炼/);
    return prefer(/w076-xiulian/);
  }
  if (text === '排行') return prefer(/w062-paihang\.html$/);
  if (text === '功能') return prefer(/w072-gongneng/);
  if (text === '聊天') return prefer(/w053-liaotian\.html$/);
  if (text === '攻略') return prefer(/w081-gonglue/);
  if (text === '娱乐') return prefer(/w079-yule/);
  if (text === '天赋') return prefer(/w092-tianfu\.html$/);
  if (text === '福利') return prefer(/w078-fuli/);
  if (text === '腾云') return prefer(/w077-tengyun/);
  if (text === '宝宝') return prefer(/w091-baobao/);
  if (text === '住宅') return prefer(/w069-zhuzhai/);
  if (text === '攻城') return prefer(/w065-gongcheng/);
  if (text === '队伍') return prefer(/w049-duiwu/);
  if (text === '未接') return prefer(/weijie/);
  if (text === '游戏首页') return prefer(/shouye/);
  if (text === '小Q报时') return prefer(/xiaoq/);
  if (text === '综合超市' || text === '返回综合超市') return prefer(/w034-zonghe/);
  if (text === '返回拍卖行' || text === '拍卖市场' || text === '杂货拍卖行') return prefer(/w033-zahuo/);
  if (text === '我的装备') return prefer(/w010-zhuangbei/);
  if (text === '挂牌物品列表') return prefer(/guapai/);
  if (text === '查看地图(0)') return prefer(/w045-ditu\.html$/);
  if (text === '成就') return prefer(/w015-chengjiu/);
  if (text === '祝福状态') return prefer(/zhufu/);
  if (text === '金丹') return prefer(/jindan/);
  if (text === '声望') return prefer(/shengwang/);
  if (text === '命石') return prefer(/mingshi/);
  if (text === '村长的存钱罐') return prefer(/cunqianguan/);
  if (text === '村长（【万能仙果】兑换）') return prefer(/w038-cunzhang/);
  if (text === '返回游戏' || text === '返回场景') {
    if (id.startsWith('quest-pages/')) return null;
    return prefer(/^scene\.html$/);
  }
  if (text === '返回上一级') return null;
  return null;
}

function allowMenu(status) {
  if (!status) return true;
  if (status.includes('未点') || status.includes('站外') || status.includes('会改状态')) return false;
  return status.includes('已点');
}

function main() {
  const files = listHtml();
  const byHash = new Map();
  let rawCount = 0;
  for (const file of files) {
    rawCount++;
    const rel = path.relative(CRAFT, file).split(path.sep).join('/');
    const html = fs.readFileSync(file, 'utf8');
    const h = hashOf(html);
    const prev = byHash.get(h);
    if (!prev || scoreRel(rel) < prev.score) {
      byHash.set(h, { rel, html, score: scoreRel(rel), h });
    }
  }

  fs.mkdirSync(HTML_DIR, { recursive: true });
  const pages = new Map();
  const idByRel = new Map();
  const idByHash = new Map();
  let n = 0;
  for (const rec of byHash.values()) {
    n++;
    const id = 'p' + String(n).padStart(4, '0');
    const anchors = extractAnchors(rec.html);
    const forms = extractForms(rec.html);
    const links = anchors.concat(forms).map((a) => [a.cmd, a.text, a.external ? 1 : 0]);
    const loc = locationOf(rec.html);
    const head = rec.html.slice(0, 600);
    const messy = /失去|你赢了|经验\+|得到/.test(head);
    const era = /等级达到80级|等级:79|HP:1823952/.test(rec.html) ? 'late' : 'early';
    const hud = /HP:\d+\/\d+/.test(rec.html) && /等级:\d+/.test(rec.html)
      ? (/HP:1823952/.test(rec.html) ? 'late' : 'early')
      : '';
    fs.writeFileSync(path.join(HTML_DIR, id + '.html'), rec.html);
    const page = {
      id,
      rel: rec.rel,
      loc,
      era,
      hud,
      messy,
      anchorCount: anchors.length,
      links,
      indexStatus: null,
    };
    pages.set(id, page);
    idByRel.set(rec.rel, id);
    idByHash.set(rec.h, id);
  }
  for (const rec of byHash.values()) rec.html = '';

  const indexPath = path.join(CRAFT, 'INDEX.md');
  if (fs.existsSync(indexPath)) {
    for (const ip of parseIndex(fs.readFileSync(indexPath, 'utf8'))) {
      let id = idByRel.get(ip.id);
      if (!id && ip.id.endsWith('.html')) id = idByRel.get(ip.id.replace(/\.html$/, '-w.html'));
      if (!id && ip.id.endsWith('-w.html')) id = idByRel.get(ip.id.replace(/-w\.html$/, '.html'));
      if (!id) continue;
      const page = pages.get(id);
      page.indexStatus = alignStatus(
        page.links.slice(0, page.anchorCount).map((l) => ({ text: l[1] })),
        ip.links
      );
    }
  }

  const votes = new Map();
  function vote(sourceId, idx, targetId) {
    if (!sourceId || !targetId || sourceId === targetId && false) return;
    const key = sourceId + ':' + idx;
    let bag = votes.get(key);
    if (!bag) {
      bag = new Map();
      votes.set(key, bag);
    }
    bag.set(targetId, (bag.get(targetId) || 0) + 1);
  }

  const evidenceRoot = path.join(CRAFT, 'qingren.cany', 'evidence');
  let evFiles = 0;
  let evUsed = 0;
  let evMiss = 0;
  let evEdges = 0;
  function walkEv(dir) {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, ent.name);
      if (ent.isDirectory()) walkEv(p);
      else if (ent.name.endsWith('.json')) {
        evFiles++;
        if (evFiles % 2000 === 0) process.stdout.write('evidence ' + evFiles + '\n');
        let raw;
        try {
          raw = fs.readFileSync(p);
        } catch (e) {
          continue;
        }
        if (!raw.includes('gCmd.do')) continue;
        let json;
        try {
          json = JSON.parse(raw.toString('utf8'));
        } catch (e) {
          continue;
        }
        const steps = json && json.result && json.result.steps;
        if (!Array.isArray(steps)) continue;
        evUsed++;
        const recent = [];
        for (const step of steps) {
          const dom = step && step.artifacts && step.artifacts.dom;
          const html = dom && typeof dom.text === 'string' ? dom.text : '';
          const url = step && step.url ? String(step.url) : '';
          const cmdM = /[?&]cmd=([0-9a-fA-F]+)/i.exec(url);
          const urlCmd = cmdM ? cmdM[1].toLowerCase() : '';
          if (urlCmd && html.includes('<html')) {
            const targetId = idByHash.get(hashOf(html));
            if (!targetId) evMiss++;
            else {
              for (let i = recent.length - 1; i >= 0; i--) {
                const prev = recent[i];
                const idx = prev.cmdAt.get(urlCmd);
                if (idx === undefined) continue;
                const sourceId = idByHash.get(prev.h);
                if (!sourceId) break;
                const page = pages.get(sourceId);
                if (prev.anchors !== page.anchorCount) break;
                if (prev.texts[idx] !== page.links[idx][1]) break;
                vote(sourceId, idx, targetId);
                evEdges++;
                break;
              }
            }
          }
          if (html.includes('<html')) {
            const anchors = extractAnchors(html);
            const h = hashOf(html);
            const cmdAt = new Map();
            anchors.forEach((a, i) => {
              if (a.cmd && !cmdAt.has(a.cmd)) cmdAt.set(a.cmd, i);
            });
            if (!recent.length || recent[recent.length - 1].h !== h) {
              recent.push({
                h,
                cmdAt,
                anchors: anchors.length,
                texts: anchors.map((a) => a.text),
              });
              if (recent.length > 6) recent.shift();
            }
          }
        }
      }
    }
  }
  if (fs.existsSync(evidenceRoot)) walkEv(evidenceRoot);

  const edges = {};
  let evidenceKept = 0;
  for (const [key, bag] of votes) {
    let best = '';
    let bestN = 0;
    for (const [tid, c] of bag) {
      if (c > bestN) {
        best = tid;
        bestN = c;
      }
    }
    if (best) {
      edges[key] = best;
      evidenceKept++;
    }
  }

  function pick(re) {
    const hits = [];
    for (const rel of idByRel.keys()) {
      if (re.test(rel)) hits.push(rel);
    }
    hits.sort();
    return hits.length ? idByRel.get(hits[0]) : null;
  }

  const locIds = new Map();
  for (const page of pages.values()) {
    if (!page.loc) continue;
    if (!locIds.has(page.loc)) locIds.set(page.loc, []);
    locIds.get(page.loc).push(page.id);
  }
  const locBest = new Map();
  for (const [loc, ids] of locIds) {
    let best = ids[0];
    let bestScore = -1;
    for (const id of ids) {
      const page = pages.get(id);
      let exits = 0;
      for (const link of page.links) {
        if (/^(?:上|下|左|右):/.test(link[1])) exits++;
      }
      let sc = exits;
      if (page.rel === 'scene.html') sc += 100;
      if (page.messy) sc -= 2;
      if (sc > bestScore || (sc === bestScore && page.rel < pages.get(best).rel)) {
        best = id;
        bestScore = sc;
      }
    }
    locBest.set(loc, best);
  }

  let earlyHud = idByRel.get('status.html') || null;
  let lateHud = null;
  for (const page of pages.values()) {
    if (page.hud === 'late' && /状态/.test(page.rel)) lateHud = page.id;
  }
  if (!lateHud) {
    for (const page of pages.values()) {
      if (page.hud === 'late') {
        lateHud = page.id;
        break;
      }
    }
  }

  let filled = 0;
  for (const page of pages.values()) {
    for (let i = 0; i < page.links.length; i++) {
      const key = page.id + ':' + i;
      const text = page.links[i][1];
      const status = page.indexStatus ? page.indexStatus[i] || '' : '';
      const destName = exitDest(text);
      if (destName && locBest.has(destName)) {
        const cur = edges[key];
        const curLoc = cur ? cleanLoc(pages.get(cur).loc) : '';
        if (curLoc !== destName) {
          edges[key] = locBest.get(destName);
          filled++;
        }
        continue;
      }
      if (text === '刷新' && page.loc) {
        const cur = edges[key];
        const curLoc = cur ? cleanLoc(pages.get(cur).loc) : '';
        if (curLoc !== page.loc) {
          edges[key] = page.id;
          filled++;
        }
        continue;
      }
      if ((text === '状态' || text === '我的状态' || text === '返回我的状态') && allowMenu(status)) {
        const wantLate = page.era === 'late' && lateHud;
        const want = wantLate ? lateHud : earlyHud;
        const wantHud = wantLate ? 'late' : 'early';
        const cur = edges[key];
        const curHud = cur ? pages.get(cur).hud : '';
        if (want && curHud !== wantHud) {
          edges[key] = want;
          filled++;
        }
        continue;
      }
      if (edges[key]) continue;
      if (!allowMenu(status)) continue;
      if (i >= page.anchorCount) continue;
      const menu = menuTarget(text, page.rel, pick);
      if (menu) {
        edges[key] = menu;
        filled++;
        continue;
      }
      const pm = page.rel.match(/^(.*?)-p(\d+)\.html$/);
      if (pm && allowMenu(status)) {
        let to = 0;
        if (text === '下.页' || text === '下页') to = Number(pm[2]) + 1;
        else if (text === '上.页' || text === '上页' || text === '上一页') to = Number(pm[2]) - 1;
        else if (text === '首页') to = 1;
        if (to >= 1) {
          const cand = idByRel.get(pm[1] + '-p' + to + '.html');
          if (cand) {
            edges[key] = cand;
            filled++;
          }
        }
      }
    }
  }

  const closed = [];
  let linkTotal = 0;
  let openTotal = 0;
  for (const page of pages.values()) {
    for (let i = 0; i < page.links.length; i++) {
      linkTotal++;
      const key = page.id + ':' + i;
      if (edges[key]) {
        openTotal++;
        continue;
      }
      const link = page.links[i];
      closed.push({ text: link[1], rel: page.rel, cmd: link[0], external: !!link[2] });
    }
  }
  closed.sort((a, b) => (a.text + a.rel).localeCompare(b.text + b.rel, 'zh'));

  const docDir = path.join(APP, 'docs');
  fs.mkdirSync(docDir, { recursive: true });
  const lines = [
    '# 暂未开放',
    '',
    '这些链接在录下的页面里没有对应的结果。页面上仍保持原来的文字，点开后显示「该功能暂未开放」。',
    '',
    '共 ' + closed.length + ' 条。',
    '',
  ];
  for (const row of closed) {
    const kind = row.external ? '站外' : (row.cmd ? 'cmd=' + row.cmd : '无cmd');
    lines.push('- ' + row.text + ' — ' + row.rel + ' — ' + kind);
  }
  lines.push('');
  lines.push('## 开场里没有结果的链接，和还没录到的规则');
  lines.push('');
  lines.push('注册和开场那 22 页里，下面这些点开仍是「该功能暂未开放」：');
  lines.push('');
  lines.push('- 修改密码 — 站外账号页，记录时没有打开');
  lines.push('- 返回ZUIWAP平台 — 站外');
  lines.push('- 官方qq群 — 站外');
  lines.push('- 3GQQ家园社区 — 站外');
  lines.push('- 开场里没有记下目标的「返回游戏」「返回场景」');
  lines.push('');
  lines.push('下面这些规则，记录里没有可以照用的数字，所以没有写进玩法：');
  lines.push('');
  lines.push('- 普攻伤害怎么用攻击和防御相减，战斗页没有公式。打到写明「生命-几」「经验+几」「你赢了」的那一页时，按那一页的数字结算。');
  lines.push('- 挥砍写的是额外伤害 20～25、伤害系数 2，没有写下普通攻击的底数怎么乘，所以挥砍不另算。');
  lines.push('- 1 级经验到 132 之后，2 级到 78 级每一级的生命、攻击和经验上限没有录全（只录了 1 级、79 级，以及文中点名的几级）。等级只在页面写了「升级了，你目前为N级」或奖励写明升到几级时才改。');
  lines.push('- 新手礼包（20级）里的宠物经验卷只写了「若干」，没有个数，这份数量不加。');
  lines.push('- 金创药、桂花酒、休战符、宠物经验卷这些，页面没写使用后加多少，使用仍是「该功能暂未开放」。');
  lines.push('- 「村长的担心(新)」当初没有点开详情页。任务表写的是跟村长说话，详情只重复这一句。');
  lines.push('');
  fs.writeFileSync(path.join(docDir, 'UNIMPLEMENTED.md'), lines.join('\n'));

  const entry = idByRel.get('scene.html') || pages.keys().next().value;
  const dumpPages = {};
  for (const page of pages.values()) {
    dumpPages[page.id] = {
      rel: page.rel,
      loc: page.loc,
      anchorCount: page.anchorCount,
      links: page.links,
    };
  }
  const db = {
    sid: 'dnc6ok7eaf4k9x7e7ji05u',
    gid: 'g1570',
    entry,
    pages: dumpPages,
    edges,
  };
  fs.mkdirSync(path.join(APP, 'data'), { recursive: true });
  fs.writeFileSync(path.join(APP, 'data', 'pages.json'), JSON.stringify(db));

  let css = '';
  if (fs.existsSync(CSS_SRC)) css = fs.readFileSync(CSS_SRC, 'utf8');
  const base = [
    'body{margin:0;padding:8px 10px 28px;background:#fff;color:#111;font:16px/1.45 sans-serif;word-break:break-word;}',
    'a{color:#0000ee;}',
    'img{vertical-align:middle;max-width:100%;height:auto;}',
    '',
  ].join('\n');
  fs.writeFileSync(path.join(APP, 'game.css'), base + css);

  console.log(JSON.stringify({
    rawCount,
    uniquePages: pages.size,
    locations: locBest.size,
    evidenceFiles: evFiles,
    evidenceUsed: evUsed,
    evidenceEdgeVotes: evEdges,
    evidenceKept,
    filled,
    linkTotal,
    openTotal,
    closed: closed.length,
    entry,
  }, null, 2));
}

main();
