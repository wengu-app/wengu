// Requires Chrome and cwebp. Build apps/web with Vite, then run node capture.cjs [path-to-web-dist].
// Use a clean, offline browser context. Only the data is staged, never the UI.
const fs = require('node:fs');
const {execFileSync} = require('node:child_process');
const path = require('node:path');
const { chromium } = require('../../web/node_modules/@playwright/test');
const web = path.resolve(process.argv[2] || path.join(__dirname, '../../web/dist'));
const output = path.join(__dirname, '../public/preview');
fs.mkdirSync(output, {recursive:true});

async function capture(browser, lang) {
  const en = lang === 'en';
  const page = await browser.newPage({
    viewport:{width:1080, height:694}, deviceScaleFactor:2, locale:lang,
    colorScheme:'light', serviceWorkers:'block', reducedMotion:'reduce'
  });
  page.setDefaultTimeout(8000);
  await page.context().route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin !== 'https://app.test') return route.abort();
    return route.fulfill({path:path.join(web, url.pathname === '/' ? 'index.html' : url.pathname)});
  });
  await page.addInitScript(lang => {
    if (window.top !== window) return;
    localStorage.setItem('wengu.debug','1');
    localStorage.setItem('wengu.settings.v1', JSON.stringify({lang,theme:'system'}));
  },lang);
  const shoot = async name => {
    for (const colorScheme of ['light','dark']) {
      await page.emulateMedia({colorScheme});
      await page.locator('html[data-theme="'+colorScheme+'"]').waitFor();
      await page.evaluate(async () => {
        await document.fonts.ready;
        await Promise.all(document.getAnimations().filter(a=>a.effect.getTiming().iterations!==Infinity).map(a=>a.finished.catch(()=>{})));
      });
      await page.waitForTimeout(240); // let the sandboxed card frame paint
      const size=page.viewportSize();
      const box=await page.locator(name==='decks'?'.hero-acts .btn':'.review-actions button').last().boundingBox();
      if (!box || box.x+box.width>size.width || box.y+box.height>size.height) {
        throw new Error('Controls clipped: '+JSON.stringify({lang,name,size,box}));
      }
      const input = await page.screenshot({animations:'disabled'});
      const file = path.join(output,lang+'-'+colorScheme+'-'+name+'.webp');
      const png = path.join(__dirname, 'capture-'+process.pid+'.png');
      fs.writeFileSync(png, input);
      try { execFileSync('cwebp', ['-quiet','-q','94',png,'-o',file]); }
      finally { fs.unlinkSync(png); }
    }
  };
  await page.goto('https://app.test/');
  await page.waitForFunction(()=>window.__wenguDb!==undefined);
  // Text-only exam-prep cards. Each entry: [front HTML, back HTML, text the capture waits for on each side].
  // Only wg-* classes and a few inline styles survive Wengu typography (apps/web/src/frame/sanitize.ts).
  const label = text => '<span class="wg-small" style="font-weight:500">'+text+'</span><br>';
  const cards = en ? [
    ['ephemeral',
      '<p class="wg-muted">/əˈfem(ə)rəl/ &nbsp;adj.</p>'+
      '<p>lasting for a very short time</p>'+
      '<ul><li><b>ephemeral</b> fame, an <b>ephemeral</b> trend</li>'+
      '<li>synonyms: fleeting, transient</li><li>antonym: permanent</li></ul>'+
      '<blockquote>Most viral videos are <b>ephemeral</b>; within a week nobody remembers them.</blockquote>',
      'ephemeral','lasting for a very short time'],
    [label('Complete the line · Shakespeare, Sonnet 18')+'Shall I compare thee to a summer’s day?<br>________________',
      '<p>Thou art more lovely and more temperate.</p>'+
      '<p class="wg-small"><b>temperate</b>: mild and even, unlike summer’s heat and storms.</p>',
      'Shall I compare','Thou art more lovely'],
    [label('Multiple choice · Data structures')+'What is the height of a complete binary tree with 1,000 nodes?'+
      '<br><span style="font-weight:450">A. 9　　B. 10　　C. 11　　D. 12</span>',
      '<p><b>B. 10</b></p>'+
      '<p>A complete binary tree with <i>n</i> nodes has height ⌊log₂<i>n</i>⌋ + 1. Since 2⁹ ≤ 1,000 &lt; 2¹⁰, the height is 10.</p>',
      'complete binary tree','⌊log₂'],
  ] : [
    ['abandon',
      '<p class="wg-muted">/əˈbændən/</p>'+
      '<p><b>v.</b> 放弃；抛弃，遗弃<br><b>n.</b> 放任，纵情</p>'+
      '<ul><li><b>abandon oneself to</b> 沉溺于</li><li><b>with abandon</b> 尽情地，放纵地</li></ul>'+
      // 2001 年考研英语阅读 Part A 原句（截取前半句）。
      '<blockquote>A lateral move that hurt my pride and blocked my professional progress prompted me to <b>abandon</b> my relatively high profile career.'+
      '<br>一次伤了自尊、又阻碍我职业发展的平调，让我放弃了相对风光的事业。'+
      '<br><span class="wg-small">2001 年考研英语 · 阅读 Part A</span></blockquote>',
      'abandon','放弃；抛弃'],
    [label('理解性默写 · 荀子《劝学》')+'文中从反面论述积累重要性的两句是：<br>'+
      '<span style="font-weight:450;white-space:nowrap">＿＿＿＿＿＿，＿＿＿＿＿＿；</span><br>'+
      '<span style="font-weight:450;white-space:nowrap">＿＿＿＿＿＿，＿＿＿＿＿＿。</span>',
      '<p>故不积跬步，无以至千里；<br>不积小流，无以成江海。</p>'+
      '<p class="wg-small">“跬”指迈一次腿的距离，即半步；迈两次为“步”。</p>',
      '从反面论述','不积小流'],
    [label('单项选择 · 数据结构')+'具有 1000 个结点的完全二叉树，其高度是'+
      '<br><span style="font-weight:450">A. 9　　B. 10　　C. 11　　D. 12</span>',
      '<p><b>B. 10</b></p>'+
      '<p><i>n</i> 个结点的完全二叉树高度为 ⌊log₂<i>n</i>⌋ + 1。<br>2⁹ ≤ 1000 &lt; 2¹⁰，所以高度为 10。</p>',
      '完全二叉树','⌊log₂'],
  ];
  await page.evaluate(async ({cards,en})=>{
    const db=window.__wenguDb;
    const noteTypeId=await db.createStockNoteType('basic');
    const deckId=await db.createDeck(en?'Exam prep':'备考');
    for(const [q,a] of cards) await db.addKnowledgePoint({deckId,noteTypeId,fields:[q,a]});
  },{cards,en});
  await page.reload();
  await page.locator('.deck-section').waitFor();
  // Populate the overview with example decks and 28 weeks of sample activity.
  await page.evaluate(en=>{
    const db=window.__wenguDb;
    db.deckTree=async()=>[
      ['鸟类图鉴','Bird identification',312,3,0,5],
      ['英语词汇 · 进阶','Advanced English',1830,6,2,11],
      ['日语 N2 单词','Japanese N2',1064,4,1,7],
      ['古诗文','Classical poetry',458,0,0,3],
    ].map(([zh,english,totalItems,n,l,r],i)=>{
      const name=en?english:zh;
      return {id:20+i,shortName:name,name,totalItems,children:[],counts:{new:n,learning:l,review:r}};
    });
    let seed=994;
    const random=()=>((seed=seed*16807%2147483647)/2147483647);
    const history=Array.from({length:196},(_,i)=>({
      dayStartMs:Date.now()-(195-i)*86400000,
      reviews:Math.floor((.46+Math.min(.54,i/192))*(random()>.14?random()*89+13:0))
    }));
    db.stats=async()=>({history,retention:{last30Days:{rate:.924}},totals:{learning:14,review:2670}});
    window.dispatchEvent(new Event('focus'));
  },en);
  await page.locator('.hero-num b:text-is("42")').waitFor();
  await shoot('decks');
  // A reload drops the dashboard fixtures. Review the actual three local notes.
  await page.setViewportSize({width:430,height:824});
  await page.reload();
  await page.locator('.hero-acts .btn').first().click();
  for(let i=0;i<cards.length;i++) {
    for(const side of ['question','answer']) {
      await page.locator('.review-stage[data-shown-side='+side+']').waitFor();
      const qa=page.frameLocator('[data-testid="card-frame"]').locator('#qa');
      await qa.getByText(cards[i][side==='question'?2:3]).first().waitFor();
      await shoot(i+'-'+side);
      await page.getByTestId(side==='question'?'reveal':'rate-easy').click();
    }
  }
  await page.close();
}
(async()=>{
  const browser=await chromium.launch({channel:'chrome'});
  try { for (const lang of ['zh','en']) await capture(browser,lang); }
  finally { await browser.close(); }
})().catch(error=>{console.error(error);process.exitCode=1});
