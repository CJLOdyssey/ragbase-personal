/**
 * 手机端（390x844，iPhone UA）抓取国内同类 AI 对话 / 知识库产品首页，
 * 用于核查“移动端是否普遍使用左侧常驻图标栏”这一事实问题。
 * 输出：output/mobile_evidence_20261226/*.png + measurements.json
 */
import { chromium, devices } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';

const OUT = '/home/user/Doubao/chats/38461353245764866/output/mobile_evidence_20261226';
fs.mkdirSync(OUT, { recursive: true });

const targets = [
  { id: 'doubao', name: '豆包', url: 'https://www.doubao.com/chat/' },
  { id: 'kimi', name: 'Kimi', url: 'https://www.kimi.com/' },
  { id: 'deepseek', name: 'DeepSeek', url: 'https://chat.deepseek.com/' },
  { id: 'qwen', name: '千问', url: 'https://www.tongyi.com/' },
  { id: 'qwen_chat', name: '千问对话', url: 'https://chat.qwen.ai/' },
  { id: 'coze', name: '扣子', url: 'https://www.coze.cn/' },
  { id: 'fastgpt', name: 'FastGPT', url: 'https://fastgpt.in/' },
  { id: 'ragflow', name: 'RAGFlow', url: 'https://ragflow.io/' },
];

const measure = async (page) =>
  page.evaluate(() => {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    // 找出所有贴左边缘、纵向贯穿（高度 > 40% 视口）且宽度 < 120px 的固定/绝对定位元素
    const rails = [];
    for (const el of document.querySelectorAll('body *')) {
      const cs = getComputedStyle(el);
      if (!['fixed', 'absolute', 'sticky'].includes(cs.position)) continue;
      const r = el.getBoundingClientRect();
      if (r.height < vh * 0.4 || r.width === 0 || r.width > 120) continue;
      if (r.left > 8) continue;
      rails.push({
        width: Math.round(r.width),
        height: Math.round(r.height),
        pos: cs.position,
        tag: el.tagName.toLowerCase(),
        cls: String(el.className).slice(0, 60),
      });
    }
    // 底部固定区（可能承载输入框或 Tab）
    const bottoms = [];
    for (const el of document.querySelectorAll('body *')) {
      const cs = getComputedStyle(el);
      if (!['fixed', 'absolute'].includes(cs.position)) continue;
      const r = el.getBoundingClientRect();
      if (r.width < vw * 0.6 || r.height < 30 || r.height > vh * 0.45) continue;
      if (Math.abs(r.bottom - vh) > 24) continue;
      bottoms.push({
        width: Math.round(r.width),
        height: Math.round(r.height),
        tag: el.tagName.toLowerCase(),
      });
    }
    return {
      viewport: `${vw}x${vh}`,
      scrollWidth: document.documentElement.scrollWidth,
      leftRails: rails.slice(0, 6),
      bottomBars: bottoms.slice(0, 6),
      title: document.title,
    };
  });

const browser = await chromium.launch({
  executablePath: '/usr/local/bin/chromium',
  args: ['--no-sandbox', '--disable-dev-shm-usage'],
});
const results = [];

for (const t of targets) {
  const ctx = await browser.newContext({
    ...devices['iPhone 13'],
    locale: 'zh-CN',
  });
  const page = await ctx.newPage();
  const rec = { id: t.id, name: t.name, url: t.url };
  try {
    await page.goto(t.url, { waitUntil: 'domcontentloaded', timeout: 45000 });
    await page.waitForTimeout(7000);
    const file = path.join(OUT, `cn_${t.id}_390x844.png`);
    await page.screenshot({ path: file });
    rec.screenshot = file;
    rec.measure = await measure(page);
    rec.text = (await page.evaluate(() => document.body.innerText || ''))
      .replace(/\s+/g, ' ')
      .slice(0, 300);
  } catch (e) {
    rec.error = String(e).slice(0, 200);
  }
  results.push(rec);
  await ctx.close();
}

await browser.close();
fs.writeFileSync(path.join(OUT, 'measurements.json'), JSON.stringify(results, null, 2));
for (const r of results) {
  console.log(`\n== ${r.name} (${r.url})`);
  if (r.error) {
    console.log('ERROR', r.error);
    continue;
  }
  console.log(
    'viewport',
    r.measure.viewport,
    'scrollWidth',
    r.measure.scrollWidth,
    '| title',
    r.measure.title,
  );
  console.log('leftRails', JSON.stringify(r.measure.leftRails));
  console.log('bottomBars', JSON.stringify(r.measure.bottomBars));
  console.log('text', r.text?.slice(0, 120));
}
