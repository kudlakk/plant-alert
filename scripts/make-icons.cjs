// Renders public/icon.svg to the PNG sizes iOS/Android need.
// Run with playwright available (e.g. NODE_PATH=$(npm root -g) node scripts/make-icons.cjs).
const { chromium } = require('playwright');
const fs = require('node:fs');
const path = require('node:path');
const svg = fs.readFileSync(path.join(__dirname, '../public/icon.svg'), 'utf8');
(async () => {
  const b = await chromium.launch();
  for (const s of [180, 192, 512]) {
    const p = await b.newPage({ viewport: { width: s, height: s } });
    await p.setContent(`<style>html,body{margin:0}svg{width:${s}px;height:${s}px;display:block}</style>${svg}`);
    await p.screenshot({ path: path.join(__dirname, `../public/icon-${s}.png`) });
  }
  await b.close();
})();
