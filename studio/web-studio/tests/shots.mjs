// SPDX-License-Identifier: AGPL-3.0-only
// 截圖：各工具面板（真的引擎資料、播放頭停在 3 秒）。在 studio/ 執行：node web-studio/tests/shots.mjs
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {launch} from './browser-lib.mjs';
import {voice} from '../../web/signal.mjs';
import {wav24} from '../src/core/wav.mjs';
const out = resolve('web-studio/dist/shots');
const backing = Buffer.from(wav24(voice(48000, 2, 10).map(x => x.map(v => v * .5)), 48000).bytes).toString('base64');
const vocal = Buffer.from(wav24(voice(48000, 1, 8), 48000).bytes).toString('base64');
const browser = await launch();
try {
  const page = await browser.newPage({viewport: {width: 1440, height: 900}});
  await page.goto(`${pathToFileURL(resolve('web-studio/dist/index.html')).href}?mute&nostorage&lang=${process.env.LANG_ID ?? 'zh-TW'}`);
  await page.waitForFunction(() => window.__studio);
  await page.evaluate(async ([b, v]) => {
    const f = (s, n) => new File([Uint8Array.from(atob(s), c => c.charCodeAt(0))], n, {type: 'audio/wav'});
    const s = window.__studio;
    await s.importFiles([f(b, '夜航船_伴奏.wav')], 'backing');
    await s.importFiles([f(v, '主歌 1.wav')], s.project.tracks[1].id, 48000);
  }, [backing, vocal]);
  await page.click('[data-preset="pitchy"]');
  for (const id of ['space']) await page.evaluate(([id]) => { const s = window.__studio; s.addTool(s.project.tracks[1].id, id); }, [id]);
  await page.waitForTimeout(500);
  await page.waitForFunction(() => { const s = window.__studio; return s.project.tracks.every(t => !s.engine.jobs.has(t.id) && s.engine.result(t.id)); }, null, {timeout: 120000});
  await page.evaluate(() => { window.__studio.ui.pos = 48000 * 3.9; });
  for (const id of ['magnet', 'ride', 'eq', 'ess', 'glue', 'push', 'space']) {
    await page.click(`.tool-sticker[data-tool="${id}"]`);
    await page.waitForTimeout(250);
    await page.locator('.rack').screenshot({path: `${out}/tool-${id}.png`});
  }
  await page.click('.tool-sticker[data-tool="magnet"]');
  await page.screenshot({path: `${out}/main-magnet.png`});
  await page.click('#latChip'); await page.waitForTimeout(200);
  await page.screenshot({path: `${out}/latency-dialog.png`});
} finally { await browser.close(); }
