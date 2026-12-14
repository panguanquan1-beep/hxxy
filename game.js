'use strict';

// Numbers below are copied from the recorded pages and QUESTS_AND_MAPS.md.

const world = require('./world');

const REF_SID = 'dnc6ok7eaf4k9x7e7ji05u';
const ANCHOR = { y: 2026, m: 12, d: 13 };
const LUNAR_MONTH_DAYS = 30;
const STEMS = '甲乙丙丁戊己庚辛壬癸';
const BRANCHES = '子丑寅卯辰巳午未申酉戌亥';
const ZODIAC = '鼠牛虎兔龙蛇马羊猴鸡狗猪';
const WEEK = '日一二三四五六';

const SLOTS = {
  '短剑': '兵器',
  '鱼巾': '头戴',
  '破皮靴': '脚穿',
  '牛皮鞋': '脚穿',
  '〖玄冰头盔〗': '头戴',
};

const WEIGHT = {
  '饭团': 1,
  '清酒': 1,
  '【小蟠桃】': 3,
  '短剑': 3,
  '鱼巾': 2,
};

function shanghaiParts(date) {
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
    weekday: 'short',
  });
  const parts = {};
  for (const p of fmt.formatToParts(date || new Date())) parts[p.type] = p.value;
  const weekMap = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  return {
    y: Number(parts.year),
    m: Number(parts.month),
    d: Number(parts.day),
    hh: parts.hour,
    mm: parts.minute,
    ss: parts.second,
    week: WEEK[weekMap[parts.weekday] || 0],
  };
}

function dayNumber(y, m, d) {
  return Math.round(Date.UTC(y, m - 1, d) / 86400000);
}

function lunarDayText(n) {
  const c = '一二三四五六七八九';
  if (n === 10) return '初十';
  if (n < 10) return '初' + c[n - 1];
  if (n < 20) return '十' + c[n - 11];
  if (n === 20) return '二十';
  if (n < 30) return '廿' + c[n - 21];
  return '三十';
}

function clockNow(date) {
  const p = shanghaiParts(date);
  const delta = dayNumber(p.y, p.m, p.d) - dayNumber(ANCHOR.y, ANCHOR.m, ANCHOR.d);
  const lunarDay = 5 + delta;
  const inMonth = lunarDay >= 1 && lunarDay <= LUNAR_MONTH_DAYS;
  const stem = STEMS[(7 + delta) % 10];
  const branch = BRANCHES[(9 + delta) % 12];
  return {
    hm: p.hh + ':' + p.mm,
    stamp: p.y + '-' + String(p.m).padStart(2, '0') + '-' + String(p.d).padStart(2, '0')
      + ' ' + p.hh + ':' + p.mm + ':' + p.ss + ' 星期' + p.week,
    pink: p.y + '年' + p.m + '月' + p.d + '日&nbsp;星期' + p.week,
    lunar: inMonth ? ('农历：' + p.y + '年 十一月大 ' + lunarDayText(lunarDay) + '日') : '',
    ganzhi: inMonth ? ('干支：丙午年庚子月' + stem + branch + '日') : '',
    zodiac: inMonth ? ('生肖：马年鼠月' + ZODIAC[BRANCHES.indexOf(branch)] + '日') : '',
  };
}

function applyClock(html, date) {
  const c = clockNow(date);
  let out = html.replace(
    /(小Q报时(?:<\/a>)?\s*[：:]\s*<font color="#ff00ff">)\d{1,2}:\d{2}(<\/font>)/gi,
    '$1' + c.hm + '$2'
  );
  out = out.replace(
    /<font color="#ff00ff">20\d{2}年\d{1,2}月\d{1,2}日(?:&nbsp;|\s)*星期[一二三四五六日天]<\/font>/g,
    '<font color="#ff00ff">' + c.pink + '</font>'
  );
  out = out.replace(/时间：\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2} 星期[一二三四五六日天]/g, '时间：' + c.stamp);
  if (out.includes('[报时]')) {
    if (c.lunar) {
      out = out.replace(/农历：[^<]*/, c.lunar);
      out = out.replace(/干支：[^<]*/, c.ganzhi);
      out = out.replace(/生肖：[^<]*/, c.zodiac);
    } else {
      out = out.replace(/农历：[^<]*<br\s*\/?>/g, '');
      out = out.replace(/干支：[^<]*<br\s*\/?>/g, '');
      out = out.replace(/生肖：[^<]*<br\s*\/?>/g, '');
    }
  }
  return out;
}

// Recorded life and attack sheets. A level with no page of its own is a linear
// blend of the nearest recorded sheets. Experience to the next level is
// (level+1)^3*(level+3)+100.
// full:true means that sheet already includes the gear the reference had on.
const LEVEL = {
  1: { hp: 92, mp: 24, atk: [1, 7], def: [1, 1], mag: [0, 1], cap: 132 },
  3: { hp: 215, mp: 60, atk: [14, 34], def: [17, 23], mag: [2, 4], cap: 484, full: true },
  8: { hp: 752, mp: 220, atk: [30, 79], def: [41, 55], mag: [10, 16], cap: 8119, full: true },
  9: { hp: 898, mp: 264, atk: [32, 86], def: [49, 66], mag: [11, 17], cap: 12100, full: true },
  11: { hp: 1617, mp: 364, atk: [421, 591], def: [704, 984], mag: [504, 720], cap: 0, full: true },
  18: { hp: 3243, mp: 840, atk: [435, 703], def: [716, 997], mag: [529, 749], cap: 0, full: true },
  22: { hp: 4458, mp: 1200, atk: [442, 767], def: [723, 1004], mag: [544, 766], cap: 0, full: true },
  30: { hp: 13512, mp: 2112, atk: [458, 2396], def: [737, 1020], mag: [572, 800], cap: 0, full: true },
  34: { hp: 15351, mp: 2664, atk: [465, 2460], def: [743, 1027], mag: [587, 816], cap: 0, full: true },
  35: { hp: 15843, mp: 2812, atk: [467, 2476], def: [745, 1029], mag: [590, 820], cap: 0, full: true },
  37: { hp: 16867, mp: 3120, atk: [471, 2508], def: [748, 1033], mag: [597, 829], cap: 0, full: true },
  38: { hp: 17398, mp: 3280, atk: [473, 2524], def: [750, 1035], mag: [601, 833], cap: 0, full: true },
  40: { hp: 18500, mp: 3612, atk: [477, 2556], def: [754, 1039], mag: [608, 841], cap: 2963703, full: true },
  41: { hp: 19070, mp: 3784, atk: [478, 2572], def: [755, 1041], mag: [612, 846], cap: 0, full: true },
  44: { hp: 21739, mp: 4324, atk: [674, 3263], def: [825, 1111], mag: [707, 943], cap: 0, full: true },
  49: { hp: 25080, mp: 5304, atk: [684, 3417], def: [834, 1121], mag: [735, 973], cap: 6500100, full: true },
  50: { hp: 25787, mp: 5512, atk: [686, 3447], def: [836, 1123], mag: [740, 980], cap: 0, full: true },
  53: { hp: 27987, mp: 6160, atk: [691, 3539], def: [841, 1128], mag: [757, 998], cap: 8818084, full: true },
  79: { hp: 1823952, mp: 13284, atk: [741, 219836], def: [885, 393178], mag: [900, 57157], cap: 41984100, full: true },
};

function expNeed(level) {
  const n = (Number(level) || 1) + 1;
  return n * n * n * (n + 2) + 100;
}

function expText(n) {
  n = Math.floor(Number(n) || 0);
  if (n < 10000) return String(n);
  return Math.floor(n / 10000) + '万' + (n % 10000);
}

function levelRow(level) {
  const keys = Object.keys(LEVEL).map(Number).sort((a, b) => a - b);
  if (LEVEL[level]) return LEVEL[level];
  let lo = null;
  let hi = null;
  for (let i = 0; i < keys.length; i++) {
    if (keys[i] < level) lo = keys[i];
    if (keys[i] > level) {
      hi = keys[i];
      break;
    }
  }
  if (lo == null) return LEVEL[keys[0]];
  if (hi == null) return LEVEL[lo];
  const t = (level - lo) / (hi - lo);
  const A = LEVEL[lo];
  const B = LEVEL[hi];
  const mix = (a, b) => Math.round(a + (b - a) * t);
  return {
    hp: mix(A.hp, B.hp),
    mp: mix(A.mp, B.mp),
    atk: [mix(A.atk[0], B.atk[0]), mix(A.atk[1], B.atk[1])],
    def: [mix(A.def[0], B.def[0]), mix(A.def[1], B.def[1])],
    mag: [mix(A.mag[0], B.mag[0]), mix(A.mag[1], B.mag[1])],
    full: true,
    interpolated: true,
    from: lo,
    to: hi,
  };
}

function sheet(player) {
  const row = levelRow(player.level);
  const atk = row.atk.slice();
  const def = row.def.slice();
  const mag = row.mag.slice();
  if (!row.full) {
    const sword = player.equip['兵器'] === '短剑';
    const scarf = player.equip['头戴'] === '鱼巾';
    if (sword && scarf) {
      atk[0] = 10;
      atk[1] = 20;
      def[0] = 6;
      def[1] = 9;
    } else {
      if (sword) {
        atk[0] += 9;
        atk[1] += 13;
      }
      if (scarf) {
        def[0] += 5;
        def[1] += 7;
      }
    }
  }
  return { hp: row.hp, mp: row.mp, atk: atk, def: def, mag: mag, expCap: expNeed(player.level) };
}

function newPlayer(name, sex) {
  const player = {
    name,
    sex: sex === '女' ? '女' : '男',
    id: '',
    level: 1,
    hp: 92,
    mp: 24,
    exp: 95,
    silver: 1314,
    carry: 35,
    carryMax: 21000,
    warehouse: 0,
    warehouseMax: 1075,
    souls: 0,
    items: {
      '饭团': 10,
      '清酒': 10,
      '短剑': 1,
      '鱼巾': 1,
      '新手礼包（1级）': 1,
      '【小蟠桃】': 3,
    },
    equip: {},
    quests: ['村长的担心(新)'],
    questNote: '',
    step: 'worry',
    tally: {},
    fighting: '',
    skills: [],
    defaultSkill: '',
    skillView: '',
    skillFlash: '',
    justUp: 0,
    flags: {},
    kills: {},
    seen: {},
    peachDay: '',
    peachUsed: 0,
    entered: false,
    hudOff: false,
    pk: false,
    where: '',
    dead: false,
  };
  return player;
}

function addItem(player, name, count) {
  player.items[name] = (player.items[name] || 0) + count;
  if (player.items[name] <= 0) delete player.items[name];
}

function fillVitals(player) {
  const view = sheet(player);
  player.hp = view.hp;
  player.mp = view.mp;
}

function giveExp(player, n) {
  const start = player.level;
  player.exp += n;
  let guard = 0;
  while (guard++ < 80 && player.exp >= expNeed(player.level)) {
    player.exp -= expNeed(player.level);
    player.level += 1;
    fillVitals(player);
  }
  player.justUp = player.level > start ? player.level : 0;
}

function countWin(player, name) {
  if (!player.tally) player.tally = {};
  const key = name === '【大螃蟹】' ? '大螃蟹' : name;
  let cap = 0;
  if (key === '螃蟹' && player.step === 'crab') cap = 4;
  else if (key === '洞穴蟹' && player.step === 'cave') cap = 4;
  else if (key === '大螃蟹' && player.step === 'boss') cap = 1;
  const cur = player.tally[key] || 0;
  if (!cap || cur < cap) player.tally[key] = cur + 1;
  if (key === '洞穴蟹') player.tally['洞潮蟹'] = player.tally[key];
  if (!player.kills) player.kills = {};
  player.kills[key] = player.tally[key];
}

function ensureQuest(player, name) {
  if (!player.quests) player.quests = [];
  if (player.quests.indexOf(name) < 0) player.quests.push(name);
}

function dropQuest(player, part) {
  player.quests = (player.quests || []).filter((q) => q.indexOf(part) < 0);
}

function noteQuest(player, text) {
  const scripted = {
    worry: 1, crab: 1, fisher: 1, goFisher: 1, fisher2: 1,
    caveAsk: 1, cave: 1, bossAsk: 1, boss: 1, leave: 1,
  };
  if (scripted[player.step]) return;
  const red = text.match(/【([^】]{2,60})】/);
  if (!red) return;
  const title = red[1].replace(/\s+/g, '');
  const sides = (player.quests || []).filter((q) => q.indexOf('支') >= 0 || q.indexOf('每日') >= 0 || q.indexOf('赏金') >= 0 || q.indexOf('副本') >= 0);
  player.quests = [title.length > 22 ? title.slice(0, 22) : title].concat(sides);
}

function syncQuest(player, text) {
  if (!player.flags) player.flags = {};
  if (text.includes('你干得不错') && text.includes('破皮靴')) {
    player.step = 'fisher';
    dropQuest(player, '螃蟹泛滥');
    dropQuest(player, '村长的担心');
    ensureQuest(player, '找强壮的渔夫');
  } else if (text.includes('到漁舍跟强壮的渔夫') || text.includes('到渔舍跟强壮的渔夫')) {
    player.step = 'goFisher';
    ensureQuest(player, '找强壮的渔夫');
  } else if (text.includes('我就教你一些基本功')) {
    player.step = 'fisher2';
    dropQuest(player, '找强壮的渔夫');
    ensureQuest(player, '使用打猎心得');
  } else if (text.includes('村长派人来找你好几次')) {
    player.step = 'caveAsk';
    ensureQuest(player, '使用打猎心得');
  } else if (text.includes('除掉一些洞穴蟹精')) {
    player.step = 'cave';
    dropQuest(player, '使用打猎心得');
    ensureQuest(player, '调查洞穴(新)');
  } else if (text.includes('做得好，这么快就回来了')) {
    player.step = 'bossAsk';
    dropQuest(player, '调查洞穴');
  } else if (text.includes('希望你能除掉它')) {
    player.step = 'boss';
  } else if (text.includes('解决了螃蟹祸患')) {
    player.step = 'leave';
  } else if (text.includes('这是给你的船票')) {
    player.step = 'boat';
  } else if (text.includes('小海龟欢欢不知跑')) {
    player.flags.turtleTalk = 1;
    ensureQuest(player, '走丢的小海龟(支)');
  } else if (text.includes('你总算找到了小海龟欢欢')) {
    player.flags.turtleFound = 1;
  } else if (text.includes('谢谢你，帮我找回了小海龟欢欢')) {
    player.flags.turtleDone = 1;
    dropQuest(player, '小海龟');
  } else if (text.includes('弄几个来给我尝尝鲜')) {
    player.flags.tastyTalk = 1;
    ensureQuest(player, '沙滩美味(支)');
  } else if (text.includes('这么快就弄来了')) {
    player.flags.tastyDone = 1;
    dropQuest(player, '沙滩美味');
  } else if (text.includes('有船票没')) {
    player.flags.boatAsk = 1;
  } else if (text.includes('开船咯')) {
    player.step = 'changan';
    player.loc = '南城客栈';
  }
  noteQuest(player, text);
}

function knownUse(name) {
  return name === '饭团' || name === '清酒' || name === '【小蟠桃】' || name === '回城卷'
    || name === '打猎心得' || name === '宠物指南'
    || name === '新手礼包（1级）' || name === '新手礼包（10级）'
    || name === '新手礼包（20级）' || name === '新手礼包（30级）'
    || name === '新手礼包（50级）' || name === '【西游晚间登录礼包】'
    || name === '【蟠桃】' || name === '【三千年蟠桃】'
    || name === '红苹果' || name === '冰糖葫芦'
    || name === '金创药' || name === '云南白药' || name === '混元丹' || name === '灵丹' || name === '桂花酒'
    || Object.prototype.hasOwnProperty.call(SLOTS, name);
}

function hasSkill(player, name) {
  return !!(player && player.skills && player.skills.indexOf(name) >= 0);
}

function learnSkill(player, name) {
  if (!player.skills) player.skills = [];
  if (player.skills.indexOf(name) < 0) player.skills.push(name);
}

function applyUse(player, name) {
  const have = player.items[name] || 0;
  if (have <= 0) return null;
  const lines = [];
  if (name === '回城卷') {
    if (player.level < 5) return ['回城卷', '需要等级5级'];
    addItem(player, name, -1);
    return ['失去回城卷x1', '@scene:渔村广场'];
  }
  if (name === '打猎心得') {
    addItem(player, name, -1);
    learnSkill(player, '挥砍');
    if (!player.flags) player.flags = {};
    player.flags.slash = 1;
    return ['失去打猎心得x1', '学会了挥砍'];
  }
  if (name === '宠物指南') {
    addItem(player, name, -1);
    learnSkill(player, '捕捉');
    return ['失去宠物指南x1', '学会了捕捉'];
  }
  if (name === '饭团') {
    addItem(player, name, -1);
    player.hp = Math.min(sheet(player).hp, player.hp + 380);
    player.carry = Math.max(0, player.carry - WEIGHT['饭团']);
    return ['使用饭团', '生命+380'];
  }
  if (name === '清酒') {
    addItem(player, name, -1);
    player.mp = Math.min(sheet(player).mp, player.mp + 50);
    player.carry = Math.max(0, player.carry - WEIGHT['清酒']);
    return ['使用清酒', '使用后恢复内力50'];
  }
  if (name === '【小蟠桃】') {
    if (player.level < 25) return ['【小蟠桃】', '需要等级25级'];
    const today = clockNow().stamp.slice(0, 10);
    if (player.peachDay !== today) {
      player.peachDay = today;
      player.peachUsed = 0;
    }
    if (player.peachUsed >= 20) return ['【小蟠桃】', '每天限用20次'];
    addItem(player, name, -1);
    player.carry = Math.max(0, player.carry - WEIGHT['【小蟠桃】']);
    player.peachUsed += 1;
    const before = player.level;
    giveExp(player, 350000);
    lines.push('使用【小蟠桃】', '经验+350000');
    if (player.level !== before) lines.push('升级了，你目前为' + player.level + '级！');
    return lines;
  }
  if (name === '新手礼包（1级）') {
    addItem(player, name, -1);
    player.silver += 3000;
    addItem(player, '饭团', 50);
    addItem(player, '清酒', 20);
    addItem(player, '新手礼包（10级）', 1);
    addItem(player, '【宠物经验卷（小）】', 10);
    player.carry += 80;
    return [
      '银两+3000',
      '得到饭团x50',
      '得到清酒x20',
      '失去新手礼包（1级）x1',
      '得到新手礼包（10级）x1',
      '得到【宠物经验卷（小）】x10',
    ];
  }
  if (name === '新手礼包（10级）') {
    addItem(player, name, -1);
    player.silver += 12000;
    addItem(player, '桂花酒', 30);
    addItem(player, '新手礼包（20级）', 1);
    addItem(player, '金创药', 100);
    addItem(player, '回城卷', 10);
    addItem(player, '【宠物经验卷（小）】', 15);
    addItem(player, '【宠物经验卷】', 1);
    addItem(player, '【休战符】', 3);
    return [
      '银两+12000',
      '得到桂花酒x30',
      '失去新手礼包（10级）x1',
      '得到新手礼包（20级）x1',
      '得到金创药x100',
      '得到回城卷x10',
      '得到【宠物经验卷（小）】x15',
      '得到【宠物经验卷】x1',
      '得到【休战符】x3',
    ];
  }
  if (name === '新手礼包（20级）') {
    addItem(player, name, -1);
    player.silver += 28888;
    addItem(player, '混元丹', 30);
    addItem(player, '【剧场票】', 1);
    addItem(player, '云南白药', 30);
    addItem(player, '新手礼包（30级）', 1);
    addItem(player, '【宠物经验卷（小）】', 15);
    addItem(player, '【宠物经验卷】', 8);
    return [
      '银两+28888',
      '失去新手礼包（20级）x1',
      '得到混元丹x30',
      '得到【剧场票】x1',
      '得到云南白药x30',
      '得到新手礼包（30级）x1',
      '得到【宠物经验卷（小）】x15',
      '得到【宠物经验卷】x8',
    ];
  }
  if (name === '新手礼包（30级）') {
    addItem(player, name, -1);
    player.silver += 88888;
    addItem(player, '云南白药', 80);
    addItem(player, '灵丹', 30);
    addItem(player, '【小蟠桃】', 8);
    addItem(player, '新手礼包（50级）', 1);
    addItem(player, '〖寻妖令〗', 8);
    addItem(player, '一级防具强化玉(防)', 4);
    addItem(player, '【蟠桃】', 2);
    addItem(player, '【宠物经验卷（小）】', 15);
    addItem(player, '【宠物经验卷】', 10);
    addItem(player, '【宠物经验卷（大）】', 1);
    return [
      '银两+88888',
      '得到云南白药x80',
      '得到灵丹x30',
      '失去新手礼包（30级）x1',
      '得到【小蟠桃】x8',
      '得到新手礼包（50级）x1',
      '得到【宠物经验卷（小）】x15',
      '得到【宠物经验卷】x10',
      '得到【宠物经验卷（大）】x1',
      '得到〖寻妖令〗x8',
      '得到一级防具强化玉(防)x4',
      '得到【蟠桃】x2',
    ];
  }
  if (name === '新手礼包（50级）') {
    addItem(player, name, -1);
    addItem(player, '猕猴桃干', 30);
    addItem(player, '苹果', 10);
    addItem(player, '【易容丹】', 1);
    addItem(player, '【神秘蟠桃】', 1);
    addItem(player, '【宠物经验卷】', 10);
    addItem(player, '【宠物经验卷（大）】', 10);
    addItem(player, '新手礼包（65级）', 1);
    addItem(player, '【蟠桃】', 6);
    addItem(player, '【三千年蟠桃】', 4);
    return [
      '得到猕猴桃干x30',
      '得到苹果x10',
      '得到【易容丹】x1',
      '得到【神秘蟠桃】x1',
      '失去新手礼包（50级）x1',
      '得到【宠物经验卷】x10',
      '得到【宠物经验卷（大）】x10',
      '得到新手礼包（65级）x1',
      '得到【蟠桃】x6',
      '得到【三千年蟠桃】x4',
    ];
  }
  if (name === '【西游晚间登录礼包】') {
    addItem(player, name, -1);
    addItem(player, '【强化防具宝石箱】', 1);
    addItem(player, '【精灵果】', 2);
    addItem(player, '【魔化石】', 20);
    addItem(player, '【万能果】', 66);
    return [
      '一道白光闪过~',
      '得到【强化防具宝石箱】x1',
      '得到【精灵果】x2',
      '得到【魔化石】x20',
      '得到【万能果】x66',
      '失去【西游晚间登录礼包】x1',
    ];
  }
  if (name === '【蟠桃】' || name === '【三千年蟠桃】') {
    addItem(player, name, -1);
    const gain = name === '【三千年蟠桃】' ? 3650000 : 950000;
    const before = player.level;
    giveExp(player, gain);
    lines.push('使用' + name, '经验+' + gain);
    if (player.level !== before) lines.push('升级了，你目前为' + player.level + '级！');
    return lines;
  }
  const healHp = { '红苹果': 258666, '金创药': 380, '云南白药': 380, '混元丹': 380, '灵丹': 380 };
  const healMp = { '冰糖葫芦': 40, '桂花酒': 50 };
  if (Object.prototype.hasOwnProperty.call(healHp, name)) {
    addItem(player, name, -1);
    player.hp = Math.min(sheet(player).hp, player.hp + healHp[name]);
    return name === '红苹果'
      ? ['使用红苹果', '使用可以恢复体力258666']
      : ['使用' + name, '生命+' + healHp[name]];
  }
  if (Object.prototype.hasOwnProperty.call(healMp, name)) {
    addItem(player, name, -1);
    player.mp = Math.min(sheet(player).mp, player.mp + healMp[name]);
    return ['使用' + name, '使用后恢复内力' + healMp[name]];
  }
  const slot = SLOTS[name];
  if (slot) {
    if (player.equip[slot] && player.equip[slot] !== name) {
      const prev = player.equip[slot];
      addItem(player, prev, 1);
      if (WEIGHT[prev]) player.carry += WEIGHT[prev];
    }
    addItem(player, name, -1);
    player.equip[slot] = name;
    if (WEIGHT[name]) player.carry = Math.max(0, player.carry - WEIGHT[name]);
    const view = sheet(player);
    player.hp = Math.min(player.hp, view.hp);
    player.mp = Math.min(player.mp, view.mp);
    return ['你装备了' + name];
  }
  return null;
}

function unequip(player, slot) {
  const name = player.equip[slot];
  if (!name) return null;
  delete player.equip[slot];
  addItem(player, name, 1);
  if (WEIGHT[name]) player.carry += WEIGHT[name];
  return [];
}

function applyRewardText(player, text) {
  const exp = text.match(/经验\+(\d+)/);
  const silver = text.match(/(?:^|\s)银两\+(\d+)/);
  if (exp) giveExp(player, Number(exp[1]));
  else player.justUp = 0;
  if (silver) player.silver += Number(silver[1]);
  const gains = text.matchAll(/得到([^<]{1,40}?)x(\d+)/g);
  for (const g of gains) addItem(player, g[1].trim(), Number(g[2]));
  const lost = text.matchAll(/失去([^<]{1,40}?)x(\d+)/g);
  for (const g of lost) addItem(player, g[1].trim(), -Number(g[2]));
  const bought = text.match(/你花了(\d+)两银两购买了([^<]{1,30}?)x(\d+)/);
  if (bought) {
    const cost = Number(bought[1]);
    if ((player.silver || 0) >= cost) {
      player.silver -= cost;
      addItem(player, bought[2].trim(), Number(bought[3]));
    }
  }
  const learned = text.matchAll(/学会了([\u4e00-\u9fff、]{1,24})/g);
  for (const s of learned) {
    const parts = s[1].split('、');
    for (let i = 0; i < parts.length; i++) learnSkill(player, parts[i]);
  }
  player.justGain = {
    exp: exp ? Number(exp[1]) : 0,
    silver: silver ? Number(silver[1]) : 0,
  };
  syncQuest(player, text);
}

function exchange(player, text) {
  const m = String(text || '').match(/^兑换(.+?)\((.+)x(\d+)\)$/);
  if (!m || !player) return false;
  const reward = m[1];
  const mat = m[2];
  const n = Number(m[3]);
  if (!player.items) player.items = {};
  const have = player.items[mat] || 0;
  if (have >= n) {
    player.items[mat] = have - n;
    if (player.items[mat] <= 0) delete player.items[mat];
    player.items[reward] = (player.items[reward] || 0) + 1;
  }
  return true;
}

function absorbCombat(player, pageId, html) {
  if (!player) return;
  const text = html.replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ');
  if (/请选择出口/.test(text)) return;
  if (/你花了\d+两银两购买了/.test(text)) {
    if (player.buyFlash) return;
    applyRewardText(player, text);
    return;
  }
  if (/失去〖妖气石〗x1/.test(text) && /得到妖气的结晶x1/.test(text)) return;
  if (/你赢了/.test(text)) {
    if (!player.fighting) return;
    const foe = text.match(/揍向了【?([\u4e00-\u9fff]{1,12})】?/)
      || text.match(/对【?([\u4e00-\u9fff]{1,12})】?使出了/)
      || text.match(/任务:【?([\u4e00-\u9fff]{1,12})】?\(/);
    player.fighting = '';
    applyRewardText(player, text);
    if (foe) countWin(player, foe[1]);
    return;
  }
  if (player.seen[pageId]) return;
  const head = text.slice(0, 280);
  const combat = /一拳揍向/.test(head) || /^\s*生命-\d+/.test(text.trim());
  const reward = /得到[^。]{0,30}x\d+/.test(text) || /经验\+\d+/.test(text)
    || /银两\+\d+/.test(text) || /升级了，你目前为\d+级/.test(text) || /升到\d+级/.test(text)
    || /失去[^。]{1,24}x\d+/.test(text);
  const story = /村长派人来找你好几次|我就教你一些基本功|你干得不错|到漁舍跟强壮的渔夫|到渔舍跟强壮的渔夫|除掉一些洞穴蟹精|做得好，这么快就回来了|希望你能除掉它|解决了螃蟹祸患|这是给你的船票|小海龟欢欢不知跑|你总算找到了小海龟欢欢|谢谢你，帮我找回了小海龟欢欢|弄几个来给我尝尝鲜|这么快就弄来了|有船票没|开船咯/;
  if (!combat && !reward) {
    if (story.test(text) || world.isTalk(pageId)) {
      player.seen[pageId] = 1;
      syncQuest(player, text);
    }
    return;
  }
  player.seen[pageId] = 1;
  let loss = 0;
  const top = text.match(/生命-(\d+)/);
  const paren = text.match(/生命\(\d+\/\d+\)\s*-(\d+)/);
  if (top) loss += Number(top[1]);
  if (paren && Number(paren[1]) !== (top ? Number(top[1]) : -1)) loss += Number(paren[1]);
  player.hp = Math.max(0, player.hp - loss);
  const mpLoss = text.match(/内力-(\d+)/);
  if (mpLoss) player.mp = Math.max(0, player.mp - Number(mpLoss[1]));
  applyRewardText(player, text);
  if (player.hp <= 0) player.dead = true;
}

function esc(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function ownedRows(player, equipOnly) {
  const names = Object.keys(player.items).filter((name) => {
    if (!(player.items[name] > 0)) return false;
    if (equipOnly && !Object.prototype.hasOwnProperty.call(SLOTS, name)) return false;
    return true;
  });
  return names.map((name, i) => {
    const label = (i + 1) + '.' + esc(name) + 'x' + player.items[name];
    return '<a href="gCmd.do?cmd=hold" data-act="look:' + esc(name) + '">' + label + '</a> '
      + '<a href="gCmd.do?cmd=hold" data-act="use:' + esc(name) + '">使用</a><br>';
  }).join('\n');
}

function overlayPlayer(html, player) {
  if (!player) return html;
  const view = sheet(player);
  let out = html.split('幽思01').join(esc(player.name));
  out = out.split('{o.name}').join(esc(player.name));
  out = out.replace(/任务:([\u4e00-\u9fff]{1,12})\((\d+)\/(\d+)\)/g, (full, name, _n, m) => {
    const goal = Number(m);
    const cur = Math.min(goal, (player.tally && player.tally[name]) || 0);
    return '任务:' + name + '(' + cur + '/' + goal + ')';
  });
  out = out.replace(/([\u4e00-\u9fff]{1,8})x(\d+),已完成x\d+/g, (full, name, goal) => {
    const g = Number(goal);
    const cur = Math.min(g, (player.tally && player.tally[name]) || 0);
    return name + 'x' + goal + ',已完成x' + cur;
  });
  out = out.replace(/昵称:[^<(]{0,24}\([^)]*\)/g, '昵称:' + esc(player.name) + '(' + player.sex + ')');
  if (player.id) out = out.replace(/ID:\d+/g, 'ID:' + player.id);
  out = out.replace(/(^|[^能])等级:\d+/g, (full, lead) => lead + '等级:' + player.level);
  out = out.replace(/HP:\d+\/\d+/g, 'HP:' + player.hp + '/' + view.hp);
  out = out.replace(/MP:\d+\/\d+/g, 'MP:' + player.mp + '/' + view.mp);
  out = out.replace(/攻击:\d+-\d+\(\+0\)/g, '攻击:' + view.atk[0] + '-' + view.atk[1] + '(+0)');
  out = out.replace(/防御:\d+-\d+\(\+0\)/g, '防御:' + view.def[0] + '-' + view.def[1] + '(+0)');
  out = out.replace(/魔攻:\d+-\d+\(\+0\)/g, '魔攻:' + view.mag[0] + '-' + view.mag[1] + '(+0)');
  out = out.replace(/EXP:[^<]*/g, 'EXP:' + expText(player.exp));
  out = out.replace(/(#0000FF">)[^<]*点/g, '$1' + expText(view.expCap) + '点');
  if (player.justGain) {
    const gain = player.justGain;
    player.justGain = null;
    if (gain.exp) out = out.replace(/经验\+\d+/, '经验+' + gain.exp);
    if (gain.silver) out = out.replace(/银两\+\d+/, '银两+' + gain.silver);
  }
  if (player.justUp) {
    const lv = player.justUp;
    player.justUp = 0;
    out = out.replace(/升级了，你目前为\d+级/g, '升级了，你目前为' + lv + '级');
  }
  out = out.replace(/生命\(\d+\/\d+\)/g, '生命(' + player.hp + '/' + view.hp + ')');
  out = out.replace(/内力\(\d+\/\d+\)/g, '内力(' + player.mp + '/' + view.mp + ')');
  out = out.replace(/收集灵魂:\d+/g, '收集灵魂:' + (player.souls || 0));
  if (player.equip['兵器']) {
    if (/手持:/.test(out)) out = out.replace(/手持:[^<]*/, '手持:' + esc(player.equip['兵器']));
    else if (/魔攻:/.test(out)) {
      out = out.replace(/(魔攻:[^<]*<br\s*\/?>)/, '$1\n手持:' + esc(player.equip['兵器']) + '<br>');
    }
  } else {
    out = out.replace(/手持:[^<]*<br\s*\/?>/g, '');
  }
  out = out.replace(/银两:\d+两/g, '银两:' + player.silver + '两');
  out = out.replace(/存款为：\d+两/g, '存款为：' + (player.bank || 0) + '两');
  out = out.replace(/负重:\d+\/\d+/g, '负重:' + player.carry + '/' + player.carryMax);
  out = out.replace(/仓库:\d+\/\d+/g, '仓库:' + (player.warehouse || 0) + '/' + (player.warehouseMax || 1075));
  if (/你身上有(物品|装备)/.test(out) && out.indexOf('data-act="use:') < 0) {
    const equipOnly = /你身上有装备/.test(out);
    const rows = ownedRows(player, equipOnly);
    out = out.replace(
      /你身上有(物品|装备):(?:<br\s*\/?>|\s)*(?:[\s\S]*?)挂牌物品列表/,
      '你身上有$1:<br>\n' + rows + (rows ? '\n' : '') + '<a href="gCmd.do?cmd=hold">挂牌物品列表'
    );
  }
  if (out.includes('[我的装备]')) {
    out = out.replace(
      /(兵器|身穿|头戴|脚穿|佩戴|手饰|徽章|国家荣耀石|阵营灵气石|混元灵魂石):([\s\S]*?<br\s*\/?>)/g,
      (full, slot, mid) => {
        const worn = player.equip[slot];
        let n = 0;
        let tagged = mid.replace(/<a\b([^>]*)>([\s\S]*?)<\/a>/g, (a, attrs, inner) => {
          n += 1;
          if (!worn && n > 1) return '';
          const body = n === 1 ? (worn ? esc(worn) : '使用') : inner;
          return '<a data-slot="' + slot + '"' + attrs + '>' + body + '</a>';
        });
        if (worn && tagged.indexOf('卸下') < 0) {
          tagged = tagged.replace(/<br\s*\/?>/i, ' | <a data-slot="' + slot + '" href="gCmd.do?cmd=hold">卸下</a><br>');
        }
        const gap = worn ? tagged : tagged.replace(/\s*\|\s*$/, '');
        return slot + ':' + gap;
      }
    );
  }
  if (out.includes('[我的任务]') && /<a\b[^>]*>\s*\d+\./.test(out)) {
    const quests = player.quests || [];
    const rows = quests.map((name, i) => {
      return '<a href="gCmd.do?cmd=hold" data-act="quest:' + esc(name) + '">' + (i + 1) + '.' + esc(name) + '</a><br>';
    }).join('\n');
    out = out.replace(
      /\[我的任务\](?:<br\s*\/?>|\s)*[\s\S]*?----------/,
      '[我的任务]<br>\n' + rows + '----------'
    );
  }
  return out;
}

function itemNameFrom(links, index, html) {
  if (links && index > 0) {
    const prev = links[index - 1][1] || '';
    const m = prev.match(/^(?:\d+\.)?(.+?)x\d+$/);
    if (m) return m[1];
  }
  const m = String(html || '').match(/\[我的物品\](?:<br\s*\/?>|\s)*([^<\[\]\n]{1,40})<br/i);
  return m ? m[1].trim() : '';
}

module.exports = {
  REF_SID,
  clockNow,
  applyClock,
  expNeed,
  expText,
  levelRow,
  sheet,
  newPlayer,
  giveExp,
  hasSkill,
  knownUse,
  applyUse,
  unequip,
  absorbCombat,
  exchange,
  syncQuest,
  overlayPlayer,
  itemNameFrom,
  esc,
};
