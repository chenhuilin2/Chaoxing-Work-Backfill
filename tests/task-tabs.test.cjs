const test = require('node:test');
const assert = require('node:assert/strict');
const { htmlToDocument, attachFrameDocument } = require('./dom-setup.cjs');
const {
  findQuestionTab,
  isQuestionTabActive,
  activateQuestionTab,
} = require('../.tmp/test/src/extractors/task-tabs.js');

/** 知识卡片页任务卡栏（真实结构：li[role=option] > span.spanText），默认停在「视频」卡 */
function renderTabs(activeTitle = '视频') {
  const tabs = [
    ['视频', '1'],
    ['章节练习', '2'],
    ['讨论', '3'],
  ];
  const items = tabs
    .map(
      ([title, num]) =>
        `<li role="option" ${title === activeTitle ? 'class="active"' : ''} title="${title}"><span class="num">${num}</span><span class="spanText">${title}</span></li>`,
    )
    .join('');
  return `<div id="prev_tab"><ul class="prev_ul">${items}</ul></div>`;
}

test('任务卡定位：从「视频 / 章节练习 / 讨论」里认出题目类任务卡', () => {
  const doc = htmlToDocument(renderTabs('视频'));
  const tab = findQuestionTab(doc);
  assert.ok(tab, '应认出「章节练习」卡');
  assert.match(tab.textContent, /章节练习/u);
  assert.equal(isQuestionTabActive(doc), false, '停在视频卡时题目卡未激活');
});

test('停在视频卡时激活题目卡：真的点击并切走 active', () => {
  const doc = htmlToDocument(renderTabs('视频'));
  globalThis.document = doc;
  const tab = findQuestionTab(doc);
  let clicks = 0;
  tab.addEventListener('click', () => {
    clicks += 1;
    // 模拟页面自己的 changeDisplayContent()：active 类从视频卡移到题目卡
    doc.querySelectorAll('#prev_tab li').forEach((li) => li.classList.remove('active'));
    tab.classList.add('active');
  });

  assert.equal(activateQuestionTab(doc), 'switched');
  assert.equal(clicks, 1);
  assert.equal(isQuestionTabActive(doc), true);
  // 已经激活后不再重复点
  assert.equal(activateQuestionTab(doc), 'active');
  assert.equal(clicks, 1);
});

test('任务卡栏没有题目卡时返回 missing，不误点别的卡', () => {
  const doc = htmlToDocument(
    `<div id="prev_tab"><ul class="prev_ul">
      <li role="option" class="active" title="视频"><span class="spanText">视频</span></li>
      <li role="option" title="讨论"><span class="spanText">讨论</span></li>
    </ul></div>`,
  );
  assert.equal(findQuestionTab(doc), null);
  assert.equal(activateQuestionTab(doc), 'missing');
});

test('任务卡栏在同源 iframe 里也能找到', () => {
  const outer = htmlToDocument('<div id="mainid"><iframe id="frame"></iframe></div>');
  const iframe = outer.getElementById('frame');
  attachFrameDocument(iframe, htmlToDocument(renderTabs('视频')));
  globalThis.document = outer;

  assert.ok(findQuestionTab(outer), '应下钻同源 iframe 找到任务卡');
  assert.equal(activateQuestionTab(outer), 'switched');
});
