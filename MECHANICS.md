# How the recorded pages play

This is a phone text game. Walking is choosing an exit on the page. Fighting, items and menus are the links on that page. Numbers below are copied from the recorded pages and from `QUESTS_AND_MAPS.md`. Nothing here is estimated.

## Movement

Each exit link moves one map cell. The cell names and exits are the ones written on the recorded scene pages and in the map table of `QUESTS_AND_MAPS.md` (for example 沙滩(2,1) goes up to 沙滩(2,2), down to 村口, left to 沙滩(1,1)). There is no walk speed, jump or camera: the page changes when the exit is opened.

## Health and the level 1 sheet

From `status.html` (the page opened by 状态 at the start):

- HP 92/92
- MP 24/24
- Attack 1-7 (+0)
- Defense 1-1 (+0)
- Magic attack 0-1 (+0)
- EXP 95 / 132
- Attack elements: ice +3, fire +3, thunder +3
- Defense elements: ice +5, fire +5, thunder +5

Silver on the item page `pages/w011-wupin.html`: 1314 两. Carry 35/21000. Warehouse 0/1075.

## Level 79 sheet

From the character block in `QUESTS_AND_MAPS.md` (recorded status at 79, 将军府参将, VIP):

- HP 1823952/1823952
- MP 13284/13284
- Crit +3%
- Attack 741-219836 (+0)
- Defense 885-393178 (+0)
- Magic attack 900-57157 (+0)
- EXP 0 / 41984100
- Weapon in hand: 长枪

## Items and skills

- 饭团 restores 380 HP and weighs 1 (`QUESTS_AND_MAPS.md`, `pages/w014-item-fantuan.html`).
- 清酒 restores 50 MP and weighs 1 (`pages/w014-item-qingjiu.html`).
- Wearing both 短剑 and 鱼巾 changes the level 1 sheet to attack 10-20 and defense 6-9 (`quest-pages/q006-s02-我的状态.html`). Bare-handed stays attack 1-7 and defense 1-1 (`status.html`).
- 挥砍 adds 20 to 25 damage, damage factor 2, any weapon (`QUESTS_AND_MAPS.md`).
- 【小蟠桃】gives 350000 EXP, at most one level each use, 20 times a day (`pages/w014-item-pantao-w.html`).

## Enemies named in the quest notes

From `QUESTS_AND_MAPS.md`:

- 洞穴蟹: level 3, HP 609, attack 6-22, defense 11, magic 2-4, EXP 50, can drop 蟹钳
- 【大螃蟹】: level 9, HP 1652, attack 23-70, defense 15-17, magic 8-13
- 海贼: level 8, HP 2062, attack 66-109, defense 23-25, magic 7-12

## Death and experience

The quest notes say dying shows 「你被X打死了」, then 返回游戏 restores full HP on the same cell, and the 精锐海贼 death did not take EXP. VIP play is recorded as 4 times EXP.

## What a click does

Recorded links keep the form `gCmd.do?cmd=…&sid=dnc6ok7eaf4k9x7e7ji05u&gid=g1570`. If that click's result was saved, the saved page opens. If it was not saved, the link text stays and the next page is only 「该功能暂未开放」.
