/* 使用合成语音事件和隔离的浏览器存储，绝不读取真实麦克风或个人浏览器资料。 */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const http = require("node:http");
const { chromium, webkit } = require(process.env.PLAYWRIGHT_PATH || "playwright");
const root = path.resolve(__dirname, "..");
const qaDir = process.env.QA_DIR || path.join(root, ".qa");
const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".webmanifest": "application/manifest+json", ".jpg": "image/jpeg", ".png": "image/png", ".woff2": "font/woff2", ".txt": "text/plain" };
const server = http.createServer((req, res) => {
  try {
    const pathname = decodeURIComponent(new URL(req.url, "http://localhost").pathname);
    const file = path.resolve(root, `.${pathname === "/" ? "/index.html" : pathname}`);
    if (!file.startsWith(root + path.sep)) { res.writeHead(403).end(); return; }
    res.setHeader("Content-Type", `${types[path.extname(file)] || "application/octet-stream"}; charset=utf-8`);
    fs.createReadStream(file).on("error", () => res.writeHead(404).end()).pipe(res);
  } catch (_) { res.writeHead(400).end(); }
});
const oldDictionary = JSON.stringify({ history: [{ ch: "谷", ctx: "山谷", at: "2026-10-01T00:00:00Z" }], wish: { 谷: 1 } });
const oldProfile = JSON.stringify({ profiles: { child: { stars: 1336 } } }); // 仅测试夹具，非真实星星记录
let browser;
(async () => {
  fs.mkdirSync(qaDir, { recursive: true });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const url = `http://127.0.0.1:${server.address().port}/`;
  browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe", headless: true });
  const context = await browser.newContext({ viewport: { width: 1180, height: 900 }, reducedMotion: "reduce" });
  await context.addInitScript(({ oldDictionary, oldProfile }) => {
    if (!sessionStorage.getItem("seeded")) {
      localStorage.setItem("ruogu-wenzi-v1", oldDictionary);
      localStorage.setItem("ruogu-literacy-profiles-v1", oldProfile);
      sessionStorage.setItem("seeded", "1");
    }
    window.__spoken = [];
    window.SpeechSynthesisUtterance = function (text) { this.text = text; };
    Object.defineProperty(window, "speechSynthesis", { value: { cancel() {}, getVoices() { return []; }, speak(u) { window.__spoken.push(u.text); } } });
    class FakeRecognition {
      start() { window.__recognizer = this; this.onstart(); }
      stop() { if (this.onend) this.onend(); }
      abort() { this.stop(); }
    }
    window.SpeechRecognition = FakeRecognition;
  }, { oldDictionary, oldProfile });
  const page = await context.newPage();
  const textOf = selector => page.locator(selector).evaluate(node => { const copy = node.cloneNode(true); copy.querySelectorAll("rt,rp").forEach(el => el.remove()); return copy.textContent; });
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  await page.goto(url);
  // 打开就是「问字 · 笔顺」（排在第一个的页签），「近义词」在它后面。
  assert.equal(await page.locator("#charWorkspace").isVisible(), true);
  assert.equal(await page.locator("#writingWorkspace").isHidden(), true);
  assert.equal(await page.locator("#askHeading").innerText(), "哪个字还不太会写？");
  assert.deepEqual(await page.locator(".desk-nav [data-view]").evaluateAll(buttons => buttons.map(b => [b.dataset.view, b.textContent.replace(/\s+/g, "").slice(0, 2)])), [["characters", "01"], ["synonyms", "02"], ["wordbag", "03"]]);
  assert.equal(await page.locator(".desk-nav [aria-current='page']").getAttribute("data-view"), "characters");
  // 页签上面的印章是首页，点它回到问字；带 #synonyms 打开则直接落在近义词。
  await page.locator("[data-view='synonyms']").first().click();
  assert.equal(await page.evaluate(() => WENZI_WRITING.getView()), "synonyms");
  await page.locator(".brand").click();
  await page.waitForFunction(() => WENZI_WRITING.getView() === "characters");
  await page.goto(url + "#synonyms");
  await page.waitForFunction(() => WENZI_WRITING.getView() === "synonyms");
  await page.locator(".word-slip").first().waitFor();
  await page.evaluate(() => document.fonts.ready);
  assert.equal(await page.evaluate(() => document.fonts.check('28px "Ruogu Kai Web"', "可爱明白清晰")), true);
  const fonts = await page.evaluate(() => ({ input: getComputedStyle(document.getElementById("askInput")).fontFamily, word: getComputedStyle(document.querySelector(".word-sound")).fontFamily, title: getComputedStyle(document.getElementById("coverTitle")).fontFamily, pinyin: getComputedStyle(document.querySelector("rt")).fontFamily }));
  assert.match(fonts.input, /Ruogu Kai Web/);
  assert.match(fonts.word, /Ruogu Kai Web/);
  assert.doesNotMatch(fonts.title, /Ruogu Kai Web/);
  assert.doesNotMatch(fonts.pinyin, /Ruogu Kai Web/);
  assert.equal(await page.locator("#charWorkspace").isHidden(), true);
  assert.ok(await page.locator("#writingResult rt").count() > 40);
  assert.equal(await page.evaluate(() => localStorage.getItem("ruogu-wenzi-v1")), oldDictionary);
  await page.screenshot({ path: path.join(qaDir, "写作小书房-全景.png"), fullPage: true });
  const query = async text => {
    await page.locator("#askInput").fill(text);
    await page.locator("#askForm").evaluate(form => form.requestSubmit());
  };
  await query("高兴的近义词有哪些");
  assert.match(await page.locator("#writingResult").innerText(), /开心/);
  await page.getByRole("button", { name: "听读音：快乐", exact: true }).click();
  assert.equal(await page.evaluate(() => window.__spoken.at(-1)), "快乐");
  await page.locator("[data-save='快乐']").first().click();
  await page.locator("[data-view='wordbag']").first().click();
  assert.match(await textOf("#wordbagWorkspace"), /快乐的一天/);
  await page.reload();
  assert.match(await textOf("#wordbagWorkspace"), /快乐的一天/);
  await page.screenshot({ path: path.join(qaDir, "写作小书房-我的词袋.png"), fullPage: true });
  await page.locator("[data-save='快乐']").click();
  assert.match(await page.locator("#wordbagWorkspace").innerText(), /还没有装进词语/);
  await page.locator("[data-view='synonyms']").first().click();
  await page.locator("#micButton").click();
  await page.evaluate(() => {
    const result = [{ transcript: "可爱的近义词有哪些" }]; result.isFinal = true;
    window.__recognizer.onresult({ results: [result] });
  });
  assert.match(await textOf("#writingResult"), /惹人喜爱/);
  assert.equal(await page.locator("#micButton").getAttribute("aria-pressed"), "false");
  await page.locator("#micButton").click();
  await page.evaluate(() => { window.__recognizer.onerror({ error: "not-allowed" }); window.__recognizer.onend(); });
  assert.match(await page.locator("#askTip").innerText(), /麦克风/);
  // 语音：若谷会把问题说成整句话（「冒着缕缕轻烟的冒怎么写」），要直接落到那个字的田字格，不再让他选字。
  await page.locator("[data-view='characters']").first().click();
  await page.locator("#micButton").click();
  await page.evaluate(() => {
    const result = [{ transcript: "冒着缕缕轻烟的冒怎么写" }]; result.isFinal = true;
    window.__recognizer.onresult({ results: [result] });
  });
  assert.equal(await page.locator("#result .choose-row").count(), 0);
  await page.locator("#gridBox svg").first().waitFor();
  assert.match(await textOf("#result .said"), /冒着缕缕轻烟/);
  assert.match(await page.locator("#result .hero-info .py").innerText(), /mào/);
  assert.equal(await page.locator("#micButton").getAttribute("aria-pressed"), "false");
  // 有的浏览器只给中间结果、不给最终结果：说完（onend）也要照听到的话查一次。
  await page.locator("#micButton").click();
  await page.evaluate(() => {
    const result = [{ transcript: "鲜艳的艳" }]; result.isFinal = false;
    window.__recognizer.onresult({ results: [result] });
    window.__recognizer.onend();
  });
  await page.waitForSelector("#result .said");
  assert.match(await textOf("#result .said"), /鲜艳/);
  // 报错后浏览器没给 onend：下一次按麦克风要重新开始，而不是先白按一下。
  const stale = await page.evaluateHandle(() => window.__recognizer);
  await page.evaluate(() => window.__recognizer.onerror({ error: "network" }));
  await page.locator("#micButton").click();
  assert.equal(await page.evaluate(old => window.__recognizer !== old, stale), true);
  await page.evaluate(() => {
    const result = [{ transcript: "蓝天的蓝" }]; result.isFinal = true;
    window.__recognizer.onresult({ results: [result] });
  });
  assert.match(await textOf("#result .said"), /蓝天/);
  // 在近义词页说整句问字（带问号），也要切回问字，显示那个字的田字格。
  await page.locator("[data-view='synonyms']").first().click();
  await page.locator("#micButton").click();
  await page.evaluate(() => {
    const result = [{ transcript: "温暖的暖怎么写？" }]; result.isFinal = true;
    window.__recognizer.onresult({ results: [result] });
  });
  assert.equal(await page.evaluate(() => WENZI_WRITING.getView()), "characters");
  assert.match(await textOf("#result .said"), /温暖/);
  // 在近义词页说一个词，照旧出近义词。
  await page.locator("[data-view='synonyms']").first().click();
  await page.locator("#micButton").click();
  await page.evaluate(() => {
    const result = [{ transcript: "高兴" }]; result.isFinal = true;
    window.__recognizer.onresult({ results: [result] });
  });
  assert.match(await textOf("#writingResult"), /开心/);
  await query("火星小泡泡的近义词");
  assert.match(await page.locator("#writingResult").innerText(), /暂时没有收录/);
  await query('<img src=x onerror=alert(1)>的近义词');
  assert.equal(await page.locator("#writingResult img").count(), 0);
  // 查询原 55 个示例以外的词，确实走 COW 索引，并检查原词义组没有展平。
  for (const word of ["清晰", "丰富", "陪伴", "珍贵", "犹豫", "闪烁"]) {
    await query(`${word}的近义词有哪些`);
    assert.ok(await page.locator(".dictionary-group").count() > 0, `${word} should come from the dictionary`);
    assert.ok(await page.locator(".dictionary-word rt").count() > 0);
  }
  await query("陪伴");
  assert.match(await textOf("#writingResult"), /陪同/);
  await page.getByRole("button", { name: "听读音：陪同", exact: true }).first().click();
  assert.equal(await page.evaluate(() => window.__spoken.at(-1)), "陪同");
  await page.locator("[data-save='陪同']").first().click();
  await page.locator("[data-view='wordbag']").first().click();
  assert.match(await textOf("#wordbagWorkspace"), /陪同/);
  await page.locator("[data-view='synonyms']").first().click();
  await page.locator("[data-theme='翻词典']").click();
  assert.match(await page.locator(".browse-note").innerText(), /7,701/);
  const beforeMore = await page.locator("#topicBar [data-query]").count();
  await page.locator("#moreDictionaryWords").click();
  assert.equal(await page.locator("#topicBar [data-query]").count(), beforeMore + 24);
  await page.locator("[data-letter='q']").click();
  const browseWords = await page.locator("#topicBar [data-query]").evaluateAll(buttons => buttons.map(b => b.dataset.query));
  assert.ok(browseWords.length > 0);
  assert.equal(await page.evaluate(words => words.every(word => WENZI_WORD_PINYIN[word][0].startsWith("q")), browseWords), true);
  await query("清晰");
  await page.locator("[data-theme='常用']").click();
  assert.equal(await page.locator(".usage-focus .usage-pairs button").count(), 2);
  assert.match(await textOf(".usage-focus"), /清晰的脚印/);
  assert.match(await textOf(".usage-focus"), /朦胧/);
  await page.getByRole("button", { name: "看清楚的搭配例句", exact: true }).first().click();
  assert.equal(await page.locator("#askInput").inputValue(), "清楚");
  assert.match(await textOf(".usage-focus"), /清楚地说明/);
  await query("花苞的近义词有哪些");
  assert.match(await textOf(".usage-focus"), /还没完全开放/);
  assert.equal(await page.locator(".usage-focus .usage-pairs button").count(), 2);
  assert.match(await page.locator(".usage-family > summary").innerText(), /同一主题/);
  assert.equal(await page.locator(".no-word").count(), 0);
  await page.locator(".usage-focus .read-example").first().click();
  assert.match(await page.evaluate(() => window.__spoken.at(-1)), /花苞/);
  await query("清晰");
  await page.locator(".usage-focus [data-save='清晰']").click();
  await page.locator("[data-view='wordbag']").first().click();
  assert.match(await textOf("#wordbagWorkspace"), /清晰的声音/);
  await page.reload();
  assert.match(await textOf("#wordbagWorkspace"), /清晰的脚印/);
  assert.ok(await page.locator("#wordbagWorkspace .word-contrast").count() > 0);
  await page.locator("[data-view='synonyms']").first().click();
  await page.locator("[data-theme='写动作']").click();
  assert.equal(await page.locator("#topicBar [data-query]").count(), 18);
  await page.locator("#moreTopicWords").click();
  assert.equal(await page.locator("#topicBar [data-query]").count(), 36);
  await page.locator("[data-theme='常用']").click();
  for (const word of ["观察", "讲述", "丰收", "全神贯注", "陪同", "找到", "请教", "红色"]) {
    await query(`${word}的近义词有哪些`);
    assert.equal(await page.locator(".usage-focus .usage-pairs button").count(), 2);
    assert.match(await textOf(".usage-focus"), /辨一辨/);
  }
  await query("清晰");
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({ path: path.join(qaDir, "词典扩展-楷体-清晰.png"), fullPage: true });
  await page.locator(".usage-focus").screenshot({ path: path.join(qaDir, "常用词-搭配例句辨析.png") });
  await query("鲜艳的艳");
  assert.equal(await page.locator("#charWorkspace").isVisible(), true);
  await page.locator("#gridBox svg").waitFor();
  assert.match(await textOf("#wordRow"), /鲜艳/);
  assert.ok(await page.locator("#wordRow rt").count() > 0);
  await page.locator("#openWordDesk").click();
  assert.match(await textOf("#writingResult"), /绚丽/);
  await page.locator("#historyButton").click();
  assert.match(await page.locator("#sheetBody").innerText(), /谷/);
  await page.keyboard.press("Escape");
  assert.equal(await page.locator("#sheet").isHidden(), true);
  await query("可爱");
  for (const [width, height, name] of [[1024, 768, "iPad横屏"], [768, 1024, "iPad竖屏"], [390, 844, "手机窄屏"]]) {
    await page.setViewportSize({ width, height });
    await page.evaluate(() => window.scrollTo(0, 0));
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${name} has horizontal overflow`);
    await page.screenshot({ path: path.join(qaDir, `写作小书房-${name}.png`), fullPage: true });
  }
  // 问字里整个词一起问：每个字一个田字格，下面直接接这个词的近义词，不用选字、不用换页。
  await page.setViewportSize({ width: 1024, height: 768 });
  await page.locator("[data-view='characters']").first().click();
  await query("强大");
  assert.equal(await page.locator("#result .char-cell").count(), 2);
  assert.equal(await page.locator("#result .pick").count(), 0);
  await page.locator("#result .char-cell .grid-box svg").nth(1).waitFor();
  assert.deepEqual(await page.locator("#result .char-cell .py").allTextContents(), ["qiáng", "dà"]);
  assert.match(await textOf("#result .word-syn"), /强烈/);
  assert.equal(await page.locator("#openWordDesk").count(), 0);
  await page.locator("#result .word-syn .word-heading h2 button").click();
  assert.deepEqual(await page.evaluate(() => window.__spoken.slice(-1)), ["强大"]);
  await page.locator("#result .word-syn [data-save='强烈']").first().click();
  assert.match(await page.evaluate(() => localStorage.getItem("ruogu-wenzi-wordbag-v1")), /强烈/);
  await page.locator("#result .word-syn [data-save='强烈']").first().click();
  assert.doesNotMatch(await page.evaluate(() => localStorage.getItem("ruogu-wenzi-wordbag-v1")), /强烈/);
  await query("音乐");
  await page.locator("#result .char-cell .grid-box svg").nth(1).waitFor();
  assert.deepEqual(await page.locator("#result .char-cell .py").allTextContents(), ["yīn", "yuè"]);
  await query("兴高采烈");
  await page.locator("#result .char-cell .grid-box svg").nth(3).waitFor();
  assert.equal(await page.locator("#result .char-cell").count(), 4);
  for (const [width, height, name] of [[1024, 768, "iPad横屏"], [768, 1024, "iPad竖屏"], [390, 844, "手机窄屏"]]) {
    await page.setViewportSize({ width, height });
    await page.evaluate(() => window.scrollTo(0, 0));
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `整词问字 ${name} has horizontal overflow`);
    await page.screenshot({ path: path.join(qaDir, `问字整词-${name}.png`), fullPage: true });
  }
  // 老用法不变：说「强大的强」还是单个字；说到一半的「强大的」还是让他选字。
  await page.setViewportSize({ width: 1024, height: 768 });
  await query("强大的强");
  assert.equal(await page.locator("#result .char-cell").count(), 0);
  assert.equal(await page.locator("#result .hero .grid-box").count(), 1);
  assert.equal(await page.locator("#openWordDesk").count(), 1);
  await query("强大的");
  assert.ok(await page.locator("#result .pick").count() > 1);
  // 整词查过之后，小书房页面上还留着的旧结果不在当前词条列表里，也照样能收藏。
  await page.locator("[data-view='synonyms']").first().click();
  const oldWord = await page.locator("#writingResult [data-save]").first().getAttribute("data-save");
  const bagWords = () => page.evaluate(() => JSON.parse(localStorage.getItem("ruogu-wenzi-wordbag-v1") || "[]").map(item => item.word));
  await page.locator("#writingResult [data-save]").first().click();
  assert.ok((await bagWords()).includes(oldWord), `${oldWord} should be saved from the earlier result`);
  await page.locator("#writingResult [data-save]").first().click();
  assert.equal((await bagWords()).includes(oldWord), false);
  assert.equal(await page.evaluate(() => localStorage.getItem("ruogu-literacy-profiles-v1")), oldProfile);
  // 语音不支持 / 存储拒绝时，查词仍可使用。
  await page.addInitScript(() => { window.SpeechRecognition = undefined; window.webkitSpeechRecognition = undefined; });
  await page.reload();
  await page.locator("#micButton").click();
  assert.match(await page.locator("#askTip").innerText(), /键盘/);
  await page.evaluate(() => { Storage.prototype.setItem = () => { throw new DOMException("quota", "QuotaExceededError"); }; });
  await query("高兴");
  await page.locator("[data-save='快乐']").first().click();
  assert.match(await page.locator("#askTip").innerText(), /没能保存/);
  assert.equal(await page.locator("[data-save='快乐']").first().getAttribute("aria-pressed"), "false");
  // 词条数据的每个字都有注音；固定检查易读错的多音字。
  const dataResult = await page.evaluate(() => {
    const missing = [];
    for (const e of WENZI_WRITING_DATA.entries) for (const text of [e.word, ...e.items.flatMap(i => [i.word, i.pair, i.example])]) {
      const py = WENZI_WORD_PINYIN[text];
      if (!py || py.length !== [...text].length) missing.push(text);
    }
    return { missing, samples: ["快乐", "暖和", "曲折", "爱好", "着急"].map(w => WENZI_WORD_PINYIN[w].join(" ")) };
  });
  assert.deepEqual(dataResult.missing, []);
  assert.deepEqual(dataResult.samples, ["kuài lè", "nuǎn huo", "qū zhé", "ài hào", "zháo jí"]);
  const grammar = await page.evaluate(() => [
    WENZI_WORD_PINYIN["火热的太阳晒着大地。"].slice(-3),
    WENZI_WORD_PINYIN["我们把地面擦得十分洁净。"].slice(3, 7),
    WENZI_WORD_PINYIN["他老实地说出了事情的经过。"].slice(4, 7)
  ]);
  assert.deepEqual(grammar, [["dà", "dì", "。"], ["dì", "miàn", "cā", "de"], ["shuō", "chū", "le"]]);
  const parses = await page.evaluate(() => ["可爱的近义词有哪些？", "帮我查一下高兴的近义词", "漂亮有哪些近义词"].map(WENZI_WRITING.normalize));
  assert.deepEqual(parses, ["可爱", "高兴", "漂亮"]);
  // 孩子把问题说成整句话：问句尾巴要去掉，落到句子里的那个字。
  const askParses = await page.evaluate(() => ["冒着缕缕轻烟的冒怎么写", "冒怎么写", "冒字怎么写", "强烈的烈的怎么写", "缕缕轻烟的冒", "蓝天的蓝怎么写？", "怎么写"].map(q => WENZI_DEBUG.parseQuery(q)).map(p => (p ? [p.mode, p.ch || p.word || "", p.ctx || ""] : null)));
  assert.deepEqual(askParses, [
    ["char", "冒", "冒着缕缕轻烟"],
    ["char", "冒", ""],
    ["char", "冒", ""],
    ["char", "烈", "强烈"],
    ["char", "冒", "缕缕轻烟"],
    ["char", "蓝", "蓝天"],
    null
  ]);
  const usageAudit = await page.evaluate(() => {
    const bad = [], queryFailures = [], legacyMissing = [];
    const words = WENZI_USAGE.words, indexed = new Set(words.map(w => w.word));
    for (const item of words) {
      if (!item.meaning || !item.contrast || !item.example.includes(item.word) || item.pairs.length < 2 || new Set(item.pairs).size !== item.pairs.length) bad.push(item.word);
      for (const text of [item.word, ...item.pairs, item.example]) {
        const py = WENZI_WORD_PINYIN[text];
        if (!py || py.length !== [...text].length) bad.push(text);
      }
      if (WENZI_WRITING.normalize(`${item.word}的近义词有哪些`) !== item.word) queryFailures.push(item.word);
    }
    for (const group of WENZI_WRITING_DATA.entries) for (const word of [group.word, ...group.items.map(i => i.word)]) if (!indexed.has(word)) legacyMissing.push(word);
    return { count: words.length, unique: indexed.size, bad, queryFailures, legacyMissing, polyphones: [WENZI_WORD_PINYIN["结实"], WENZI_WORD_PINYIN["硕果累累"], WENZI_WORD_PINYIN["天刚亮，我们就背上书包出发了。"].slice(7, 11), WENZI_WORD_PINYIN["爸爸帮我把纸张裁成长方形。"].slice(7, 12)] };
  });
  assert.ok(usageAudit.count >= 700);
  assert.equal(usageAudit.unique, usageAudit.count);
  assert.deepEqual(usageAudit.bad, []);
  assert.deepEqual(usageAudit.queryFailures, []);
  assert.deepEqual(usageAudit.legacyMissing, []);
  assert.deepEqual(usageAudit.polyphones, [["jiē", "shi"], ["shuò", "guǒ", "léi", "léi"], ["bēi", "shàng", "shū", "bāo"], ["cái", "chéng", "cháng", "fāng", "xíng"]]);
  const corpus = await page.evaluate(() => ({ stats: WENZI_LEXICON.stats, missing: WENZI_LEXICON.groups.flatMap(g => g.words).filter(word => !WENZI_WORD_PINYIN[word]), unsafe: WENZI_LEXICON.groups.some(g => g.words.some(w => /性交|色情|精液|自杀/.test(w))), loadedOldSource: [...document.scripts].some(s => s.src.includes("data/synonyms.js")) }));
  assert.ok(corpus.stats.queryWords > 7000);
  assert.ok(corpus.stats.synonymWords > 6000);
  assert.deepEqual(corpus.missing, []);
  assert.equal(corpus.unsafe, false);
  assert.equal(corpus.loadedOldSource, false);
  assert.deepEqual(errors, []);
  await context.close();
  // ---------- iPad：iOS / iPadOS 27 的系统语音毛病（WebKit bug 321436）----------
  // 头一回不读提示语；之后查完上一个字先说「查到啦」（下一回按了就直接听），没提前读过才读「说吧」；页面永远不 stop()/abort()；
  // 上一次没结束先等它；聋了改用键盘 🎤 听写；「按了就能说」不成自动关掉，读完「说吧」还是聋就换回长的那句。
  const ipadInit = () => {
    window.WENZI_VOICE_TIMING = { cueGap: 30, cueMax: 3000, primeStart: 150, settle: 2000, startMax: 1500, silence: 300, listenMax: 900, listenHard: 1500, keyboard: 1500 };
    window.__spoken = []; window.__recs = []; window.__utter = null;
    window.SpeechSynthesisUtterance = function (text) { this.text = text; };
    // 模仿 iPad 的规矩：页面里头一回朗读必须发生在按键事件里；不在按键里读的这一句被悄悄吞掉（不出声、也没有事件）
    window.__ttsLocked = true; window.__gesture = false;
    window.addEventListener("click", () => { window.__gesture = true; }, true);
    window.addEventListener("click", () => { window.__gesture = false; });
    // 朗读由测试手动结束（window.__utter.onend()），好看清「读的时候」和「读完之后」各是什么状态。
    // 念着的时候 speaking 是真的；cancel() 像 iPad 一样，当场给正在念的这一句报「被打断」
    const synth = {
      speaking: false, cancels: 0,
      cancel() { this.cancels += 1; const u = window.__utter; window.__utter = null; if (!this.stuck) this.speaking = false; if (u && u.onerror) u.onerror({ error: "canceled" }); },
      getVoices() { return []; },
      speak(u) {
        if (window.__ttsLocked && !window.__gesture) return;
        window.__ttsLocked = false; window.__spoken.push(u.text); window.__utter = u; this.speaking = true; if (u.onstart) u.onstart();
        const stop = fn => event => { window.__utter = null; this.speaking = Boolean(this.stuck); if (fn) return fn(event); };
        u.onend = stop(u.onend); u.onerror = stop(u.onerror);
      },
    };
    Object.defineProperty(window, "speechSynthesis", { value: synth });
    class FakeRecognition {
      constructor() { this.calls = []; window.__recs.push(this); }
      start() { this.calls.push("start"); }
      stop() { this.calls.push("stop"); }
      abort() { this.calls.push("abort"); }
    }
    window.SpeechRecognition = FakeRecognition;
    window.webkitSpeechRecognition = FakeRecognition;
  };
  const ipadUA = "Mozilla/5.0 (iPad; CPU OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.2 Mobile/15E148 Safari/604.1";
  const QUICK = "ruogu-wenzi-quick-voice-v1", CUE = "ruogu-wenzi-voice-cue-v1";
  const WAIT = /打开后头一回 \d+\.\d 秒，之后( \d+\.\d 秒|还没量)/;
  const openPad = async (extra) => {
    const ctx = await browser.newContext({ viewport: { width: 1024, height: 768 }, hasTouch: true, reducedMotion: "reduce", userAgent: ipadUA });
    await ctx.addInitScript(ipadInit);
    if (extra) await ctx.addInitScript(extra);
    const page = await ctx.newPage();
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    const fire = (index, type, payload) => page.evaluate(({ index, type, payload }) => {
      const rec = window.__recs[index];
      if (type === "result") { const r = [{ transcript: payload.text }]; r.isFinal = payload.final; rec.onresult({ results: [r] }); }
      else if (type === "error") rec.onerror(payload);
      else rec["on" + type]();
    }, { index, type, payload });
    return {
      ctx, page, errors, fire,
      tap: () => page.locator("#micButton").tap(),
      waitRec: count => page.waitForFunction(n => window.__recs.length >= n && window.__recs[n - 1].calls.includes("start"), count),
      recs: () => page.evaluate(() => window.__recs.length),
      calls: () => page.evaluate(() => window.__recs.map(r => r.calls.join(","))),
      spoken: () => page.evaluate(() => window.__spoken),
      last: async () => (await page.evaluate(() => window.__spoken)).pop(),
      said: () => page.evaluate(() => window.__utter.onend()),
      label: () => page.locator("#micLabel").innerText(),
      tip: () => page.locator("#askTip").innerText(),
      text: selector => page.locator(selector).evaluate(node => { const copy = node.cloneNode(true); copy.querySelectorAll("rt,rp").forEach(el => el.remove()); return copy.textContent; }),
      store: key => page.evaluate(k => localStorage.getItem(k), key),
      logHas: text => page.waitForFunction(t => (localStorage.getItem("ruogu-wenzi-voicelog-v1") || "").includes(t), text),
      synth: () => page.evaluate(() => ({ speaking: window.speechSynthesis.speaking, cancels: window.speechSynthesis.cancels })),
    };
  };
  const headingIs = (pad, word) => pad.page.waitForFunction(w => { const h = document.querySelector("#writingResult .word-heading h2"); if (!h) return false; const c = h.cloneNode(true); c.querySelectorAll("rt,rp").forEach(e => e.remove()); return new RegExp(w).test(c.textContent); }, word);
  const pad = await openPad();
  await pad.page.goto(url);
  assert.equal(await pad.label(), "按了变红就说");
  // ① 头一回：不读提示语，直接打开麦克风（bug 里每一份报告，头一回都是好的）；说完整句问字，落到「冒」的田字格
  await pad.tap();
  assert.equal(await pad.label(), "打开麦克风…");
  await pad.waitRec(1);
  assert.deepEqual(await pad.spoken(), []);
  await pad.fire(0, "start");
  assert.equal(await pad.label(), "我在听…");
  assert.equal(await pad.page.evaluate(() => typeof JSON.parse(localStorage.getItem("ruogu-wenzi-voice-timing-v1")).first), "number");
  await pad.fire(0, "result", { text: "冒着缕缕轻烟的冒", final: false });
  await pad.fire(0, "result", { text: "冒着缕缕轻烟的冒怎么写", final: true });
  await pad.page.locator("#gridBox svg").first().waitFor();
  assert.match(await pad.text("#result .said"), /冒着缕缕轻烟/);
  assert.equal(await pad.label(), "按了变红就说");
  // 识别自己结束 → 想提前读「查到啦」。可页面里还没在按键时朗读过，这一句被 iPad 悄悄吞了：等一小会儿没动静就作废，不挂在那里
  await pad.fire(0, "end");
  await pad.page.waitForFunction(() => /提前读没成（没开口）/.test(localStorage.getItem("ruogu-wenzi-voicelog-v1")));
  assert.deepEqual(await pad.spoken(), []);
  // 页签照常能点
  await pad.page.locator("[data-view='synonyms']").first().tap();
  await pad.page.waitForFunction(() => WENZI_WRITING.getView() === "synonyms");
  // ② 第二回：先读「说吧」（这时候还没开识别），读完换一个新的识别对象；听的时候切页签也不掐断
  await pad.tap();
  assert.equal(await pad.label(), "准备听…");
  assert.match(await pad.tip(), /「说吧」/);
  assert.deepEqual(await pad.spoken(), ["说吧"]);
  await pad.page.waitForTimeout(120);
  assert.equal(await pad.recs(), 1);
  await pad.said();
  await pad.waitRec(2);
  assert.equal(await pad.label(), "打开麦克风…");
  await pad.fire(1, "start");
  await pad.page.locator("[data-view='characters']").first().tap();
  await pad.page.locator("[data-view='synonyms']").first().tap();
  await pad.fire(1, "result", { text: "可爱的近义词有哪些", final: true });
  assert.match(await pad.text("#writingResult"), /惹人喜爱/);
  // 识别自己结束之后，趁孩子看结果，把下一回的提示语提前读了（这回页面里朗读过了，读得出来）
  await pad.fire(1, "end");
  assert.deepEqual(await pad.spoken(), ["说吧", "查到啦"]);
  assert.equal(await pad.label(), "按了变红就说");
  await pad.said();
  // ③ 第三回：按下去不读提示语，直接打开麦克风；真听进了字 → 记下「按了就能说」在这台 iPad 上成了
  await pad.tap();
  assert.equal(await pad.label(), "打开麦克风…");
  await pad.waitRec(3);
  assert.deepEqual(await pad.spoken(), ["说吧", "查到啦"]);
  await pad.fire(2, "start");
  await pad.fire(2, "result", { text: "绿地的绿", final: true });
  await pad.page.locator("#gridBox svg").first().waitFor();
  assert.equal(await pad.store(QUICK), "ok");
  // 家长在「我问过的字」里看得到：成了、量到的等待
  await pad.page.locator("#historyButton").tap();
  assert.equal(await pad.page.locator("#quickVoice").isChecked(), true);
  const okNote = await pad.page.locator("#quickNote").innerText();
  assert.match(okNote, /试过了，成了/);
  assert.match(await pad.page.locator("#sheetBody").innerText(), WAIT);
  await pad.page.locator(".sheet-close").tap();
  // ④ 「查到啦」还在读就按了麦克风：不重读，等它读完才开始听
  await pad.fire(2, "end");
  assert.deepEqual(await pad.spoken(), ["说吧", "查到啦", "查到啦"]);
  await pad.tap();
  assert.equal(await pad.label(), "准备听…");
  assert.match(await pad.tip(), /「查到啦」/);
  await pad.page.waitForTimeout(150);
  assert.equal(await pad.recs(), 3);
  assert.equal((await pad.spoken()).length, 3);
  await pad.said();
  await pad.waitRec(4);
  assert.equal(await pad.label(), "打开麦克风…");
  // 听的时候切到近义词页签（不掐断）；说了一半再按一下 = 说完了，马上查
  await pad.fire(3, "start");
  await pad.page.locator("[data-view='synonyms']").first().tap();
  await pad.page.waitForFunction(() => WENZI_WRITING.getView() === "synonyms");
  await pad.fire(3, "result", { text: "高兴", final: false });
  await pad.tap();
  assert.match(await pad.text("#writingResult"), /开心/);
  // ⑤ 等它读完的时候「查到啦」被打断了（比如切去后台又回来）：这一回照常读提示语，不干等
  await pad.fire(3, "end");
  assert.equal(await pad.last(), "查到啦");
  await pad.tap();
  assert.equal(await pad.label(), "准备听…");
  await pad.page.evaluate(() => window.__utter.onerror({ error: "canceled" }));
  await pad.page.waitForFunction(() => window.__spoken[window.__spoken.length - 1] === "说吧");
  assert.equal(await pad.label(), "准备听…");
  assert.equal(await pad.recs(), 4);
  await pad.said();
  await pad.waitRec(5);
  // 只给中间结果、不给最终结果：停顿一会儿就照听到的查
  await pad.fire(4, "start");
  await pad.fire(4, "result", { text: "安静", final: false });
  await headingIs(pad, "安静");
  // ⑥ 上一次查完了但还没自己结束：提示语照读，等它结束才开始听（两件事同时等，不是先后等）
  await pad.tap();
  assert.equal(await pad.last(), "说吧");
  await pad.said();
  await pad.page.waitForTimeout(150);
  assert.equal(await pad.recs(), 5);
  await pad.fire(4, "end");
  await pad.waitRec(6);
  await pad.fire(5, "start");
  await pad.fire(5, "result", { text: "可爱的近义词有哪些", final: true });
  await pad.page.waitForFunction(() => /惹人喜爱/.test(document.getElementById("writingResult").textContent));
  await pad.fire(5, "end");
  assert.equal(await pad.last(), "查到啦");
  await pad.said();
  // ⑦ 「聋」了：没等提示语就开始听，却一个字也没听到。先只换一句提示、不收（分不清是孩子还没开口还是聋了，这会儿开口照样听得进）；
  //    孩子说了却没反应、又按了一下 → 这才是聋：「按了就能说」自动关掉，提示里说明要划掉重开；接下来按麦克风直接打开键盘，不再开新的识别
  await pad.tap();
  await pad.waitRec(7);
  assert.equal((await pad.spoken()).length, 7);
  await pad.fire(6, "start");
  await pad.page.waitForFunction(() => /还没听到声音/.test(document.getElementById("askTip").textContent));
  assert.equal(await pad.label(), "我在听…");
  assert.equal(await pad.store(QUICK), "ok");
  await pad.tap();
  await pad.page.waitForFunction(() => /麦克风这会儿不灵/.test(document.getElementById("askTip").textContent));
  assert.match(await pad.tip(), /从后台划掉再打开（打开后照旧等提示语）/);
  assert.equal(await pad.store(QUICK), "failed");
  assert.equal(await pad.label(), "按了变红就说");
  await pad.tap();
  assert.equal(await pad.page.evaluate(() => document.activeElement && document.activeElement.id), "askInput");
  assert.match(await pad.tip(), /🎤/);
  assert.equal(await pad.recs(), 7);
  // ⑧ 过一阵再按，又试麦克风（聋的那次没结束，等满时限才开始）。关掉之后照旧读「说吧」，这回 iPad 直接回「不允许」
  //    → 读完「说吧」还是不灵，这台 iPad 以后改读「准备一下」；提示里带上 iPad 的原话
  await pad.page.waitForTimeout(1600);
  await pad.tap();
  assert.equal(await pad.last(), "说吧");
  await pad.said();
  await pad.waitRec(8);
  await pad.fire(7, "error", { error: "service-not-allowed", message: "Speech recognition service is not available" });
  const padTip = await pad.tip();
  assert.match(padTip, /service-not-allowed/);
  assert.match(padTip, /从后台划掉/);
  assert.equal(await pad.store(CUE), "long");
  // ⑨ 再按：读的是长的那句
  await pad.page.waitForTimeout(1600);
  await pad.tap();
  assert.match(await pad.tip(), /「准备一下」/);
  assert.equal(await pad.last(), "准备一下");
  await pad.said();
  await pad.waitRec(9);
  await pad.fire(8, "start");
  await pad.fire(8, "result", { text: "高兴", final: true });
  await pad.fire(8, "end");
  assert.equal((await pad.spoken()).length, 9); // 关着：查完不再说「查到啦」
  // 整个过程页面一次也没有 stop()/abort()
  assert.deepEqual(await pad.calls(), Array(9).fill("start"));
  // 语音记录：在「我问过的字」里能看到、能复制；每一步带「按下之后过了多少毫秒」。家长也看得到「没成」和量到的等待，还能重新打开
  await pad.page.locator("#historyButton").tap();
  assert.equal(await pad.page.locator("#quickVoice").isChecked(), false);
  const failedNote = await pad.page.locator("#quickNote").innerText();
  assert.match(failedNote, /没成，已经自动关掉/);
  assert.match(await pad.page.locator("#sheetBody").innerText(), WAIT);
  assert.match(await pad.page.locator("#sheetBody").innerText(), /现在读「准备一下」/);
  await pad.page.locator(".voice-log summary").tap();
  // 窗口里只列最近 60 条（复制出去的是全量），所以对着本机的完整记录核对
  assert.match(await pad.page.locator(".voice-log pre").innerText(), /service-not-allowed · Speech recognition service is not available/);
  const padLog = await pad.page.evaluate(() => JSON.parse(localStorage.getItem("ruogu-wenzi-voicelog-v1")).join(" / "));
  assert.match(padLog, /#1 \+\d+ms 按麦克风｜头一回，不读提示语/);
  assert.match(padLog, /#2 \+\d+ms 提示语读完/);
  assert.match(padLog, /提前读没成（没开口）/);
  assert.match(padLog, /「按了就能说」成了/);
  assert.match(padLog, /「查到啦」还在读，等它读完/);
  assert.match(padLog, /「查到啦」没读完，改读提示语/);
  assert.match(padLog, /上一次还没结束，不等了/);
  assert.match(padLog, /读完「说吧」还是不灵/);
  assert.match(padLog, /「按了就能说」没成，已自动关掉/);
  assert.match(padLog, /提示之后又按了一下，还是一个字也没听到/);
  assert.match(padLog, /service-not-allowed · Speech recognition service is not available/);
  await pad.page.locator("#quickVoice").check();
  assert.equal(await pad.store(QUICK), "on");
  assert.match(await pad.page.locator("#quickNote").innerText(), /已打开/);
  assert.deepEqual(pad.errors, []);
  await pad.ctx.close();
  // ---------- iPad：家长关掉「按了就能说」→ 每回都读「说吧」，查完不再说「查到啦」 ----------
  const offPad = await openPad(() => localStorage.setItem("ruogu-wenzi-quick-voice-v1", "off"));
  await offPad.page.goto(url);
  await offPad.tap();
  await offPad.waitRec(1);
  await offPad.fire(0, "start");
  await offPad.fire(0, "result", { text: "蓝天的蓝", final: true });
  await offPad.fire(0, "end");
  await offPad.page.waitForTimeout(300);
  assert.deepEqual(await offPad.spoken(), []);
  await offPad.page.locator("#historyButton").tap();
  assert.equal(await offPad.page.locator("#quickVoice").isChecked(), false);
  assert.match(await offPad.page.locator("#quickNote").innerText(), /已关掉/);
  await offPad.page.locator(".sheet-close").tap();
  await offPad.tap();
  assert.deepEqual(await offPad.spoken(), ["说吧"]);
  await offPad.said();
  await offPad.waitRec(2);
  await offPad.fire(1, "start");
  await offPad.fire(1, "result", { text: "绿地的绿", final: true });
  await offPad.fire(1, "end");
  await offPad.page.waitForTimeout(300);
  assert.deepEqual(await offPad.spoken(), ["说吧"]);
  await offPad.tap();
  assert.deepEqual(await offPad.spoken(), ["说吧", "说吧"]);
  await offPad.said();
  await offPad.waitRec(3);
  // 一直没人说话、也没再按：先提示，到点照「不灵」处理，不让麦克风干等
  await offPad.fire(2, "start");
  await offPad.page.waitForFunction(() => /还没听到声音/.test(document.getElementById("askTip").textContent));
  assert.equal(await offPad.label(), "我在听…");
  await offPad.page.waitForFunction(() => /麦克风这会儿不灵/.test(document.getElementById("askTip").textContent));
  assert.equal(await offPad.label(), "按了变红就说");
  assert.equal(await offPad.store(CUE), "long");
  assert.deepEqual(await offPad.calls(), ["start", "start", "start"]);
  assert.deepEqual(offPad.errors, []);
  await offPad.ctx.close();
  // ---------- iPad：查完头一个字马上又按（「查到啦」还没出声就被吞了）：这一回照常读「说吧」，不干等 ----------
  const fastPad = await openPad(() => { window.WENZI_VOICE_TIMING.primeStart = 5000; }); // 这一段要试的正是「还挂着没作废」的时候按下去
  await fastPad.page.goto(url);
  await fastPad.tap();
  await fastPad.waitRec(1);
  await fastPad.fire(0, "start");
  await fastPad.fire(0, "result", { text: "蓝天的蓝", final: true });
  await fastPad.fire(0, "end");
  await fastPad.tap();
  assert.equal(await fastPad.label(), "准备听…");
  assert.deepEqual(await fastPad.spoken(), ["说吧"]);
  await fastPad.said();
  await fastPad.waitRec(2);
  assert.match(await fastPad.page.evaluate(() => localStorage.getItem("ruogu-wenzi-voicelog-v1")), /提前读没成（被打断）/);
  // 孩子按了之后先没吭声：提示归提示，这回不收，等他开口照样听得进、照样查
  await fastPad.fire(1, "start");
  await fastPad.page.waitForFunction(() => /还没听到声音/.test(document.getElementById("askTip").textContent));
  assert.equal(await fastPad.label(), "我在听…");
  await fastPad.fire(1, "result", { text: "绿地的绿", final: true });
  await fastPad.page.locator("#gridBox svg").first().waitFor();
  assert.equal(await fastPad.label(), "按了变红就说");
  await fastPad.fire(1, "end");
  assert.deepEqual(await fastPad.calls(), ["start", "start"]);
  assert.deepEqual(fastPad.errors, []);
  await fastPad.ctx.close();
  // ---------- iPad：问字自己念的声音（点了词的读音、「写对啦」）和听相遇的时候 ----------
  // 作废一句被 iPad 吞了的「查到啦」，不能掐掉孩子正在听的读音（超时兜底的那一下也一样）；查完时有读音在念，这一回不提前读；
  // 「查到啦」还在念时孩子点了词：读音优先，下一回照常读「说吧」；不等提示语就要开麦克风、可还有声音在念：等它念完（最多等一下，还在念就掐掉）；
  // 麦克风开着时问字自己念「写对啦」：不算孩子问的
  const busyPad = await openPad(() => { window.WENZI_VOICE_TIMING.primeStart = 5000; window.WENZI_VOICE_TIMING.cueMax = 1200; window.WENZI_VOICE_TIMING.quiet = 300; });
  const wordButton = busyPad.page.locator("#wordRow [data-word]").first();
  const hearWord = async () => { const word = await wordButton.getAttribute("data-word"); await wordButton.tap(); return word; };
  await busyPad.page.goto(url);
  await busyPad.tap();
  await busyPad.waitRec(1);
  await busyPad.fire(0, "start");
  await busyPad.fire(0, "result", { text: "蓝天的蓝", final: true });
  await busyPad.fire(0, "end");
  const wordA = await hearWord(); // 「查到啦」挂着没出声，孩子先点了组词里的一个词听读音
  await busyPad.logHas("提前读没成（超时）"); // 兜底到点：作废这一句，读音照念
  assert.deepEqual(await busyPad.synth(), { speaking: true, cancels: 1 });
  assert.deepEqual(await busyPad.spoken(), [wordA]);
  await busyPad.said();
  await busyPad.tap();
  assert.equal(await busyPad.last(), "说吧");
  await busyPad.said();
  await busyPad.waitRec(2);
  // 查完的时候，孩子刚点的词的读音还在念：让给它，这一回不提前读
  await busyPad.fire(1, "start");
  await busyPad.fire(1, "result", { text: "绿地的绿", final: true });
  const wordB = await hearWord();
  await busyPad.fire(1, "end");
  await busyPad.logHas("有朗读在放，这一回不提前读");
  assert.deepEqual(await busyPad.spoken(), [wordA, "说吧", wordB]);
  await busyPad.said();
  await busyPad.tap();
  assert.equal(await busyPad.last(), "说吧");
  await busyPad.said();
  await busyPad.waitRec(3);
  // 「查到啦」还在念，孩子点了词听读音：读音优先，「查到啦」作废，下一回照常读提示语
  await busyPad.fire(2, "start");
  await busyPad.fire(2, "result", { text: "红花的红", final: true });
  await busyPad.fire(2, "end");
  assert.equal(await busyPad.last(), "查到啦");
  const wordC = await hearWord();
  await busyPad.logHas("提前读没成（被打断）");
  await busyPad.said();
  await busyPad.tap();
  await busyPad.page.waitForFunction(() => window.__spoken[window.__spoken.length - 1] === "说吧");
  assert.equal(await busyPad.label(), "准备听…");
  await busyPad.said();
  await busyPad.waitRec(4);
  // 这一回查完提前读了「查到啦」；读音还在念的时候按了麦克风：不开麦克风，等它念完
  await busyPad.fire(3, "start");
  await busyPad.fire(3, "result", { text: "黄花的黄", final: true });
  await busyPad.fire(3, "end");
  assert.equal(await busyPad.last(), "查到啦");
  await busyPad.said();
  await hearWord();
  await busyPad.tap();
  assert.equal(await busyPad.label(), "准备听…");
  assert.match(await busyPad.tip(), /等这个声音念完/);
  await busyPad.page.waitForTimeout(150);
  assert.equal(await busyPad.recs(), 4);
  const cancelsBefore = (await busyPad.synth()).cancels;
  await busyPad.said();
  await busyPad.waitRec(5);
  assert.equal(await busyPad.label(), "打开麦克风…");
  assert.equal((await busyPad.synth()).cancels, cancelsBefore);
  await busyPad.logHas("有声音在念，等它念完");
  // 麦克风开着，孩子没说话、先去描字，描对了问字念「写对啦」：不算他问的
  await busyPad.fire(4, "start");
  assert.equal(await busyPad.label(), "我在听…");
  await busyPad.fire(4, "result", { text: "写对啦", final: true });
  await busyPad.logHas("听到的是问字自己念的，不算");
  assert.equal(await busyPad.label(), "我在听…");
  await busyPad.fire(4, "end");
  assert.match(await busyPad.tip(), /没听清/);
  assert.equal(await busyPad.label(), "按了变红就说");
  // 读音还在念（比如一句长的）：最多等一下，还在念就掐掉，再开麦克风
  await busyPad.tap();
  assert.equal(await busyPad.last(), "说吧");
  await busyPad.said();
  await busyPad.waitRec(6);
  await busyPad.fire(5, "start");
  await busyPad.fire(5, "result", { text: "黑板的黑", final: true });
  await busyPad.fire(5, "end");
  assert.equal(await busyPad.last(), "查到啦");
  await busyPad.said();
  await hearWord();
  // 就算掐掉之后 iPad 还咬定「在念」（它偶尔会这样），也只能等这一下，不能一直等下去
  await busyPad.page.evaluate(() => { window.speechSynthesis.stuck = true; });
  await busyPad.tap();
  assert.equal(await busyPad.label(), "准备听…");
  await busyPad.waitRec(7);
  await busyPad.logHas("等不及了，掐掉正在念的");
  assert.equal((await busyPad.synth()).speaking, true);
  assert.equal(await busyPad.page.evaluate(() => JSON.parse(localStorage.getItem("ruogu-wenzi-voicelog-v1")).filter(line => line.includes("等不及了")).length), 1);
  await busyPad.fire(6, "start");
  assert.equal(await busyPad.label(), "我在听…");
  assert.deepEqual(await busyPad.calls(), Array(7).fill("start"));
  assert.deepEqual(busyPad.errors, []);
  await busyPad.ctx.close();
  // 真正的离线检查：安装本应用的缓存后断网重载。
  const offlineContext = await browser.newContext({ serviceWorkers: "allow" });
  const offlinePage = await offlineContext.newPage();
  await offlinePage.goto(url);
  await offlinePage.evaluate(async () => { await navigator.serviceWorker.ready; if (!navigator.serviceWorker.controller) await new Promise(resolve => navigator.serviceWorker.addEventListener("controllerchange", resolve, { once: true })); });
  // 整词问字离线也能用：在线时先把「强大」两个字的笔顺缓存下来。
  await offlinePage.evaluate(() => { WENZI_WRITING.setView("characters"); WENZI_DEBUG.ask("强大"); });
  await offlinePage.locator("#result .char-cell .grid-box svg").nth(1).waitFor();
  await offlinePage.waitForTimeout(500);
  await offlinePage.evaluate(() => WENZI_WRITING.setView("synonyms"));
  await offlineContext.setOffline(true);
  await offlinePage.reload();
  await offlinePage.locator(".word-slip").first().waitFor();
  assert.ok(await offlinePage.locator("#writingResult rt").count() > 40);
  await offlinePage.evaluate(() => WENZI_WRITING.route("丰富的近义词"));
  assert.ok(await offlinePage.locator(".dictionary-group").count() > 0);
  assert.equal(await offlinePage.locator(".usage-focus .usage-pairs button").count(), 2);
  assert.match(await offlinePage.locator(".usage-focus").innerText(), /辨一辨/);
  await offlinePage.evaluate(() => document.fonts.ready);
  assert.equal(await offlinePage.evaluate(() => document.fonts.check('28px "Ruogu Kai Web"', "丰富清晰")), true);
  await offlinePage.evaluate(() => { WENZI_WRITING.setView("characters"); WENZI_DEBUG.ask("强大"); });
  await offlinePage.locator("#result .char-cell .grid-box svg").nth(1).waitFor();
  assert.equal(await offlinePage.locator("#result .char-cell").count(), 2);
  assert.match(await offlinePage.locator("#result .word-syn").evaluate(node => { const copy = node.cloneNode(true); copy.querySelectorAll("rt,rp").forEach(el => el.remove()); return copy.textContent; }), /强烈/);
  await offlineContext.close();
  console.log(JSON.stringify({ ok: true, tested: "默认页签为问字、词典查询与浏览、楷体实际加载、语音路由、iPad 语音（头一回不读提示语、之后先读「说吧」、「按了就能说」默认开（提前读提示语、读的时候按下去等它读完、成了记一笔、不成自动关掉）、读完「说吧」还聋换回「准备一下」、不掐断、等上一次结束、没声音先提示再按才算聋、到点兜底、聋了改键盘、量到的等待、问字自己念的读音不掐掉也不听进去）、朗读、拼音、词袋重载、查字笔顺、整词问字（田字格＋近义词，含离线）、旧记录保留、存储异常、离线、三种屏幕", qaDir }));
})().catch(error => { console.error(error); process.exitCode = 1; }).finally(async () => { if (browser) await browser.close(); server.close(); });
