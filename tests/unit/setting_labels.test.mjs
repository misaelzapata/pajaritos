import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const source = readFileSync(new URL('../../app/index.html', import.meta.url), 'utf8');
const settings = source.split('id="settings-view"')[1].split('id="panel-more"')[0];

test('settings tabs and panels share keyboard order and open on Camera', () => {
  const order = ['camera', 'species', 'privacy', 'appearance', 'connection', 'advanced'];
  const tabs = settings.match(/<button\b[^>]*role="tab"[^>]*>/g);
  const panels = settings.match(/<section\b[^>]*role="tabpanel"[^>]*>/g);
  assert.equal(tabs.length, order.length);
  assert.equal(panels.length, order.length);
  for (const [index, group] of order.entries()) {
    const tab = tabs[index], panel = panels[index];
    assert.ok(tab.includes(`id="settings-tab-${group}"`), group);
    assert.ok(tab.includes(`aria-controls="options-${group}"`), group);
    assert.ok(panel.includes(`id="options-${group}"`), group);
    assert.ok(panel.includes(`aria-labelledby="settings-tab-${group}"`), group);
    assert.ok(tab.includes(`aria-selected="${index === 0}"`), group);
    assert.ok(tab.includes(`tabindex="${index === 0 ? 0 : -1}"`), group);
    assert.equal(/\shidden\b/.test(panel), index !== 0, group);
  }
});

test('settings switches have translated clickable labels and keep their associated descriptions', () => {
  const inputs = [...settings.matchAll(/<input\b[^>]*type="checkbox"[^>]*>/g)].map(([tag]) => tag);
  assert.ok(inputs.length >= 13);
  for (const input of inputs) {
    const id = input.match(/\bid="([^"]+)"/)?.[1];
    const help = input.match(/\baria-describedby="([^"]+)"/)?.[1];
    assert.ok(id, input);
    const labels = [...settings.matchAll(new RegExp(`<label[^>]*for="${id}"[^>]*>([^<]+)</label`, 'g'))];
    assert.equal(labels.length, 1, id);
    assert.match(labels[0][1], /\{\{settings\.\w+\}\}/);
    if (id !== 'setting-tall-pole') assert.ok(help, input);
    for (const description of help?.split(/\s+/) || [])
      assert.equal(settings.split(`id="${description}"`).length, 2, description);
    assert.doesNotMatch(input, /aria-label=/);
  }
});
