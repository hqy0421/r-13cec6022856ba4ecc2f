import assert from 'node:assert/strict';
import { test } from 'node:test';
import { listenPress } from '../server/app.mjs';
import { launchChromium, until } from './chromium.mjs';
import { inFrame, openDesk, selectRecipe, signCurrent, startRun } from './desk-driver.mjs';

test('同轮接连换稿以最后一次选稿落版', async t => {
  const press = await listenPress();
  t.after(press.close);
  const browser = await launchChromium();
  t.after(browser.close);
  const { channel } = browser;

  await openDesk(channel, press.url);
  await selectRecipe(channel, { preset: 'revision' });
  await startRun(channel);
  await until(() => channel.evaluate("!document.querySelector('#revise').disabled"), '换稿操作可用');
  await inFrame(channel, "doc.querySelector('#lead')?.textContent", '首屏导语就位');

  await channel.click('#revise');
  await channel.click('#urgent');

  const early = await inFrame(
    channel,
    "doc.querySelector('#edition-revision').textContent === '临时调整' ? '临时调整' : null",
    '临时调整先落版'
  );
  assert.equal(early, '临时调整');

  const settled = await inFrame(channel, `(() => {
    const delivered = win.performance.getEntriesByType('resource')
      .some(row => new URL(row.name).pathname.endsWith('/revise') && row.responseEnd > 0);
    return delivered ? doc.querySelector('#edition-revision').textContent : null;
  })()`, '迟到的普通更订交付结束');
  assert.equal(settled, '临时调整');
  const lead = await inFrame(channel, "doc.querySelector('#lead').textContent", '最终导语');
  assert.equal(lead, '东岸入口改由栈桥进入，周六九点照常开放。');
});

test('Chromium 实际排版、资源竞争、签样与复跑入口', async t => {
  const press = await listenPress();
  t.after(press.close);
  const browser = await launchChromium();
  t.after(browser.close);
  const { channel } = browser;
  t.diagnostic(browser.browser.product);

  await openDesk(channel, press.url);
  const token = await startRun(channel);
  const hero = await inFrame(channel, "doc.querySelector('#cover-art').naturalWidth", '真实图稿到达');
  assert.equal(hero, 960);
  const resource = await inFrame(channel, `(() => {
    const roles = ['hero', 'draft', 'style'];
    const rows = win.performance.getEntriesByType('resource')
      .filter(row => roles.some(role => new URL(row.name).pathname.endsWith('/' + role)));
    if (!roles.every(role => rows.some(row => new URL(row.name).pathname.endsWith('/' + role)))) return null;
    return rows.map(row => ({ name: row.name, end: row.responseEnd, transfer: row.transferSize, protocol: row.nextHopProtocol }));
  })()`, '三项浏览器资源记录');
  for (const role of ['hero', 'draft', 'style']) {
    const row = resource.find(item => new URL(item.name).pathname.endsWith('/' + role));
    assert.ok(row.transfer > 0 && row.end > 0, role);
    assert.equal(row.protocol, 'http/1.1');
  }
  assert.ok(resource.every(row => new URL(row.name).pathname.includes(token)));
  const proofPath = await signCurrent(channel);
  await channel.go(press.url + proofPath);
  const read = await until(() => channel.evaluate("document.querySelector('.proof-sheet h1')?.textContent"), '已签交付页');
  assert.match(read, /河岸/);
  const replay = await channel.evaluate("document.querySelector('#replay-link').href");
  await openDesk(channel, replay);
  assert.ok(await startRun(channel));
});
