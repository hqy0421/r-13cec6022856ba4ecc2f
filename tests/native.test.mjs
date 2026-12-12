import assert from 'node:assert/strict';
import { test } from 'node:test';
import { materialFor } from '../delivery/materials.mjs';
import { profile, declaredPriority, placementPlan } from '../profiles/plans.mjs';
import { Archive } from '../press/archive.mjs';
import { listenPress } from '../server/app.mjs';

test('刊物配方给出带边界的本机交付条件', () => {
  const narrow = profile({ preset: 'narrow', intent: 'artwork' });
  assert.equal(narrow.paper, 'narrow');
  assert.equal(narrow.heroDelay, 850);
  assert.equal(declaredPriority(narrow.intent, 'hero'), 'high');
  assert.throws(() => profile({ slots: 0 }), RangeError);
  assert.equal(placementPlan(profile({ preset: 'shared' })).length, 2);
});

test('自有图稿提供实际尺寸和指定样式类型', () => {
  const recipe = profile({ preset: 'narrow' });
  const image = materialFor(recipe, 'hero', 'hero-narrow');
  assert.equal(image.contentType, 'image/svg+xml; charset=utf-8');
  assert.match(image.parts[0].toString(), /width="360" height="480"/);
  assert.match(materialFor(recipe, 'style', '').parts[0].toString(), /--editorial-accent/);
});

test('存签归档按值持有证据并有正常查阅入口', () => {
  const archive = new Archive();
  const entry = {
    id: 'proof-native',
    token: 'native1',
    savedAt: new Date().toISOString(),
    composition: { masthead: '样刊', title: '本机签样' },
    selection: { plan: '试印', paperLabel: '宽版', mode: 'single' }
  };
  archive.save(entry);
  entry.composition.title = '另一条';
  assert.equal(archive.open('proof-native').composition.title, '本机签样');
  assert.equal(archive.list()[0].token, 'native1');
});

test('回环 HTTP 入口交付真实正文并记下服务器时序', async t => {
  const press = await listenPress();
  t.after(press.close);
  const page = await fetch(press.url);
  assert.match(await page.text(), /首屏印务室/);
  const created = await fetch(`${press.url}/api/runs`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ draftDelay: 60 })
  });
  assert.equal(created.status, 201);
  const run = await created.json();
  const received = await fetch(`${press.url}/assets/${run.token}/draft`);
  assert.match(received.headers.get('server-timing'), /wait;dur=60/);
  assert.match(await received.text(), /press:draft/);
  const ledger = await fetch(`${press.url}/api/runs/${run.token}/ledger`).then(response => response.json());
  assert.equal(ledger.records[0].role, 'draft');
  assert.ok(ledger.records[0].completed >= ledger.records[0].dispatched + 55);
});

test('同一期多次存签各自留存当时的稿件', async t => {
  const press = await listenPress();
  t.after(press.close);
  const created = await fetch(`${press.url}/api/runs`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ preset: 'revision' })
  });
  assert.equal(created.status, 201);
  const run = await created.json();
  const sign = async revision => {
    const response = await fetch(`${press.url}/api/proofs`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        token: run.token,
        trace: {
          at: 900,
          readableAt: 400,
          geometry: { width: 980, height: 640 },
          document: { headline: '周末河岸慢行线开放', deck: '', lead: '导语', body: [] },
          resourceTime: [],
          revision
        }
      })
    });
    assert.equal(response.status, 201);
    return response.json();
  };
  const first = await sign('revise');
  const second = await sign('urgent');
  assert.notEqual(first.id, second.id);
  assert.ok(first.id.startsWith('sheet-river-news-'));
  const list = await fetch(`${press.url}/api/proofs`).then(response => response.json());
  assert.equal(list.length, 2);
  const openFirst = await fetch(`${press.url}/api/proofs/${first.id}`).then(response => response.json());
  const openSecond = await fetch(`${press.url}/api/proofs/${second.id}`).then(response => response.json());
  assert.equal(openFirst.composition.revision, 'revise');
  assert.equal(openFirst.composition.title, '开放时间更订');
  assert.equal(openSecond.composition.revision, 'urgent');
  assert.equal(openSecond.composition.title, '入口临时调整');
  const printFirst = await fetch(`${press.url}/proofs/${first.id}`).then(response => response.text());
  assert.match(printFirst, /开放时间更订/);
  assert.doesNotMatch(printFirst, /入口临时调整/);
  const printSecond = await fetch(`${press.url}/proofs/${second.id}`).then(response => response.text());
  assert.match(printSecond, /入口临时调整/);
});
