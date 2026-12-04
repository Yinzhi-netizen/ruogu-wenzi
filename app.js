(function () {
  const DATA = window.WENZI_CHARS || { chars: {}, homophones: {}, textbook: [] };
  const SYN = { groups: [], glosses: {}, ...window.WENZI_LEXICON };
  const CARDS = window.WENZI_CARDS || {};
  const STORE_KEY = "ruogu-wenzi-v1";
  const textbook = new Set(DATA.textbook);

  const els = {
    mic: document.getElementById("micButton"),
    micLabel: document.getElementById("micLabel"),
    form: document.getElementById("askForm"),
    input: document.getElementById("askInput"),
    tip: document.getElementById("askTip"),
    result: document.getElementById("result"),
    welcome: document.getElementById("welcome"),
    recentRow: document.getElementById("recentRow"),
    historyButton: document.getElementById("historyButton"),
    sheet: document.getElementById("sheet"),
    sheetBody: document.getElementById("sheetBody")
  };

  // 词 → 所在近义词组（写作组在前）
  const synIndex = new Map();
  SYN.groups.forEach((group) => {
    group.words.forEach((word) => {
      if (!synIndex.has(word)) synIndex.set(word, []);
      synIndex.get(word).push(group);
    });
  });

  let writer = null;
  let current = null;

  // ---------- 小工具 ----------
  function escapeHtml(value) {
    return String(value).replace(/[&<>'"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "'": "&#39;", '"': "&quot;" }[c]));
  }

  function plainPinyin(py) {
    return py.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/ü/g, "v");
  }

  function readingsOf(ch) {
    const info = DATA.chars[ch];
    return info ? info.py : [];
  }

  function sameSound(a, b) {
    const pa = readingsOf(a).map(plainPinyin);
    return readingsOf(b).map(plainPinyin).some((p) => pa.includes(p));
  }

  function markChar(word, ch) {
    return escapeHtml(word).split(escapeHtml(ch)).join(`<mark>${escapeHtml(ch)}</mark>`);
  }

  function speak(text) {
    if (window.WENZI_WRITING) return window.WENZI_WRITING.speak(text);
    if (!("speechSynthesis" in window)) return;
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = "zh-CN";
    utterance.rate = .8;
    window.speechSynthesis.speak(utterance);
  }

  // ---------- 记录 ----------
  function loadStore() {
    try {
      const data = JSON.parse(localStorage.getItem(STORE_KEY) || "null");
      if (data && Array.isArray(data.history)) return { wish: {}, ...data };
    } catch (_) {}
    return { history: [], wish: {} };
  }

  function saveStore(store) {
    try { localStorage.setItem(STORE_KEY, JSON.stringify(store)); } catch (_) {}
  }

  function remember(ch, ctx) {
    const store = loadStore();
    store.history.push({ ch, ctx: ctx || "", at: new Date().toISOString() });
    if (store.history.length > 2000) store.history = store.history.slice(-2000);
    saveStore(store);
    renderRecent();
  }

  // ---------- 解析一句话 ----------
  // 孩子常把问题说成一句话：「冒着缕缕轻烟的冒怎么写」「冒字怎么写呀」。
  // 先把问句尾巴（怎么写、怎么读、笔顺…）去掉，再去句子里找那个字。
  const ASK_TAIL = /(?:(?:这|那)(?:个)?)?字?(?:的)?(?:到底)?(?:要)?(?:怎么写呀|怎么写啊|怎么写呢|怎么写|怎样写|如何写|怎么读呀|怎么读啊|怎么读|怎样读|怎么念|念什么|读什么|笔顺怎么写|笔顺是什么|笔顺|不会写|写错了)$/u;

  function parseQuery(raw) {
    let text = String(raw || "").replace(/[\s，。！？、,.!?“”"'「」《》：:；;]/g, "");
    if (!text) return null;
    if (/^[a-zü]+$/i.test(text)) {
      const key = text.toLowerCase().replace(/ü/g, "v");
      const choices = DATA.homophones[key] || DATA.homophones[key.replace(/v/g, "u")] || [];
      return { mode: "choose", choices: choices.slice(0, 24), ctx: "", heading: `读 ${key} 的字` };
    }
    const writing = window.WENZI_WRITING;
    text = text.replace(/^(我要找|我想找|找一下|找|查一下|查)/, "");
    const withoutAsk = text.replace(ASK_TAIL, "");
    if (withoutAsk !== text) {
      // 只说了「怎么写」，没说要问哪个字
      if (!withoutAsk) return null;
      text = withoutAsk;
    }
    // 「强大的字」「艳字」去掉末尾的「字」；「名字」「数字」本身是以「字」结尾的词，要留着
    if (text.length > 1 && /字$/.test(text) && !(writing && writing.hasWord(text))) text = text.replace(/字$/, "");
    const match = text.match(/^(.+?)(?:里面|里|中)?的(?:那个)?(.)$/);
    if (match) {
      const ctx = match[1];
      let target = match[2];
      let heard = "";
      if (!ctx.includes(target)) {
        // 语音常把「鲜艳的艳」听成「鲜艳的燕」：语境词里有同音字，就用语境词里的那个
        const fix = [...ctx].find((c) => sameSound(c, target));
        if (fix) { heard = target; target = fix; }
      }
      return { mode: "char", ch: target, ctx, heard };
    }
    if (text.length === 1) return { mode: "char", ch: text, ctx: "" };
    // 整个词一起问（「强大」「兴高采烈」）：不用再选哪个字，每个字一个田字格，下面接这个词的近义词。
    // 「强大的」这种说到一半的还算不上词，照旧让他选字；「目的」这类本身就以「的」结尾的词除外。
    if (text.length <= 4 && !/[^\p{Script=Han}]/u.test(text) && ((writing && writing.hasWord(text)) || !/的$/.test(text))) return { mode: "word", word: text };
    const choices = [...new Set([...text])].filter((c) => /\p{Script=Han}/u.test(c));
    if (choices.length === 1) return { mode: "char", ch: choices[0], ctx: text };
    return { mode: "choose", choices, ctx: text, heading: `你要找「${text}」里的哪个字？` };
  }

  function ask(raw) {
    if (window.WENZI_WRITING && window.WENZI_WRITING.route(raw)) return;
    const query = parseQuery(raw);
    if (!query) { setTip("说一个字或词试试，比如「鲜艳的艳」，「怎么写」前面要带上那个字。", true); return; }
    if (query.mode === "choose") return renderChoose(query);
    if (query.mode === "word") return showWord(query.word);
    showChar(query.ch, query.ctx, query.heard);
  }

  // ---------- 渲染 ----------
  function renderChoose(query) {
    els.welcome.hidden = true;
    if (!query.choices.length) {
      els.result.innerHTML = `<section class="card"><p class="empty">没找到这个读音的字，换个说法试试？</p></section>`;
      return;
    }
    els.result.innerHTML = `
      <section class="card">
        <h2 class="section-title">${escapeHtml(query.heading)}</h2>
        <div class="choose-row">${query.choices.map((c) => {
          const word = query.ctx || (DATA.chars[c] && DATA.chars[c].w[0]) || "";
          return `<button class="pick" type="button" data-ch="${escapeHtml(c)}">${escapeHtml(c)}<small>${escapeHtml(word)}</small></button>`;
        }).join("")}</div>
      </section>`;
    els.result.querySelectorAll(".pick").forEach((button) => {
      button.addEventListener("click", () => showChar(button.dataset.ch, query.ctx));
    });
  }

  function wordsFor(ch) {
    const info = DATA.chars[ch];
    const words = info ? [...info.w] : [];
    const card = CARDS[ch];
    if (card && card.character_relations) {
      (card.character_relations.word_family || []).forEach((item) => {
        if (!words.includes(item.word)) words.push(item.word);
      });
    }
    return words;
  }

  function showChar(ch, ctx, heard) {
    if (window.WENZI_WRITING) window.WENZI_WRITING.setView("characters");
    els.welcome.hidden = true;
    const info = DATA.chars[ch];
    const card = CARDS[ch];
    const words = wordsFor(ch);
    const contextWord = ctx && ctx.includes(ch) && ctx.length >= 2 ? ctx : "";
    if (contextWord && !words.includes(contextWord)) words.unshift(contextWord);
    const firstWithSyn = words.find((w) => synIndex.has(w));
    const activeWord = contextWord || firstWithSyn || words[0] || "";
    current = { ch, ctx: contextWord, activeWord };

    const reading = info ? info.py[0] : "";
    const confusable = card && card.character_relations && card.character_relations.confusable_chars || [];
    const store = loadStore();
    const wished = Boolean(store.wish[ch]);
    const sound = info ? plainPinyin(info.py[0]) : "";
    // 只列主读音相同的字（「核」「喝」的冷僻读音也是 kai，不算）
    const homophones = (DATA.homophones[sound] || [])
      .filter((c) => c !== ch && plainPinyin(DATA.chars[c].py[0]) === sound)
      .slice(0, 8);

    els.result.innerHTML = `
      <section class="card hero">
        <div class="grid-box" id="gridBox"></div>
        <div class="hero-info">
          <div class="py">${reading ? `<span>${escapeHtml(reading)}</span>` : ""}</div>
          ${contextWord ? `<p class="said"><span class="label">你说的</span>${markChar(contextWord, ch)}</p>` : ""}
          ${heard ? `<p class="note">我听到的是「${escapeHtml(heard)}」，你要的应该是「${escapeHtml(contextWord)}」里的 <b>${escapeHtml(ch)}</b>。</p>` : ""}
          ${!info ? `<p class="note">这个字不太常用，字典里还没收它的词。</p>` : ""}
          <div class="hero-actions">
            <button class="btn solid" type="button" data-act="animate">▶ 看怎么写</button>
            <button class="btn" type="button" data-act="quiz">✍️ 跟着描</button>
            <button class="btn" type="button" data-act="speak">🔊 读一读</button>
            ${card
              ? `<button class="btn stamp" type="button" data-act="card">字源</button>`
              : `<button class="btn quiet" type="button" data-act="wish">${wished ? "已记下，等妈妈做字源卡" : `想听「${escapeHtml(ch)}」的故事`}</button>`}
          </div>
          ${confusable.length ? `<div class="confuse">${confusable.map((item) => `别写成 <b>${escapeHtml(item.char)}</b>：${escapeHtml(item.difference)}`).join("<br>")}</div>` : ""}
          ${homophones.length ? `<p class="note">不是这个字？同音的还有：</p><div class="chip-row" style="margin-top:6px">${homophones.map((c) => `<button class="word-chip" type="button" data-ch="${escapeHtml(c)}">${escapeHtml(c)}</button>`).join("")}</div>` : ""}
        </div>
      </section>

      <section class="card">
        <h2 class="section-title">组词 <small>📖 是课本里学过的 · 点一个词看它的近义词</small></h2>
        <div class="chip-row" id="wordRow">${words.length
          ? words.map((w) => `<button class="word-chip${textbook.has(w) ? " is-book" : ""}${w === activeWord ? " is-active" : ""}" type="button" data-word="${escapeHtml(w)}">${window.WENZI_WRITING ? window.WENZI_WRITING.ruby(w) : markChar(w, ch)}</button>`).join("")
          : `<p class="empty">这个字还没有收常用词。</p>`}</div>
      </section>

      <section class="card" id="synCard"></section>`;

    els.result.querySelectorAll("[data-act]").forEach((button) => button.addEventListener("click", () => heroAction(button.dataset.act, button)));
    els.result.querySelectorAll(".hero [data-ch]").forEach((button) => button.addEventListener("click", () => showChar(button.dataset.ch, ctx)));
    els.result.querySelectorAll("#wordRow [data-word]").forEach((button) => {
      button.addEventListener("click", () => {
        speak(button.dataset.word);
        selectWord(button.dataset.word);
      });
    });

    renderSynonyms(activeWord);
    writer = drawChar(ch, null, () => { writer = null; });
    remember(ch, contextWord);
    els.result.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  // ---------- 整个词一起问：每个字一个田字格，下面接这个词的近义词 ----------
  function showWord(word) {
    const writing = window.WENZI_WRITING;
    if (writing) writing.setView("characters");
    els.welcome.hidden = true;
    const chars = [...word];
    // 多音字按这个词里的读法注音（「音乐」的乐读 yuè），词库里没有这个词再用单字的主读音
    const syllables = (writing && writing.syllables(word)) || [];
    const store = loadStore();
    els.result.innerHTML = `
      <section class="card word-hero">
        <div class="char-cells">${chars.map((ch, i) => {
          const info = DATA.chars[ch];
          const reading = syllables[i] || (info ? info.py[0] : "");
          return `<div class="char-cell">
            <div class="py">${reading ? `<span>${escapeHtml(reading)}</span>` : ""}</div>
            <div class="grid-box"></div>
            <div class="hero-actions">
              <button class="btn solid" type="button" data-act="animate">▶ 看怎么写</button>
              <button class="btn" type="button" data-act="quiz">✍️ 跟着描</button>
              ${CARDS[ch]
                ? `<button class="btn stamp" type="button" data-act="card">字源</button>`
                : `<button class="btn quiet" type="button" data-act="wish">${store.wish[ch] ? "已记下，等妈妈做字源卡" : `想听「${escapeHtml(ch)}」的故事`}</button>`}
            </div>
          </div>`;
        }).join("")}</div>
      </section>
      ${writing ? `<div class="word-syn">${writing.wordBody(word)}</div>` : ""}`;

    const writers = [];
    const finished = new Set();
    els.result.querySelectorAll(".char-cell").forEach((cell, i) => {
      const ch = chars[i];
      writers[i] = drawChar(ch, cell.querySelector(".grid-box"), () => { writers[i] = null; });
      cell.querySelectorAll("[data-act]").forEach((button) => button.addEventListener("click", () => heroAction(button.dataset.act, button, {
        ch, ctx: word, target: writers[i],
        // 整个词都描对了，就把这个词连起来读给他听
        done: () => {
          finished.add(i);
          const all = finished.size === chars.length;
          speak(all ? `${word}，写对啦` : "写对啦");
          if (all) finished.clear();
        }
      })));
    });
    els.result.querySelectorAll(".word-syn [data-say]").forEach((button) => button.addEventListener("click", () => speak(button.dataset.say)));
    chars.forEach((ch) => remember(ch, word));
    els.result.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  function selectWord(word) {
    current.activeWord = word;
    els.result.querySelectorAll("#wordRow [data-word]").forEach((button) => button.classList.toggle("is-active", button.dataset.word === word));
    renderSynonyms(word);
  }

  function renderSynonyms(word) {
    const box = document.getElementById("synCard");
    if (!box) return;
    if (window.WENZI_WRITING) {
      box.innerHTML = `<h2 class="section-title">写作时，换个词</h2><p class="note">去近义词小书房，看看拼音、搭配和短例句。</p><button class="btn solid" id="openWordDesk" type="button">找「${escapeHtml(word || current.ch)}」的近义词 →</button>`;
      document.getElementById("openWordDesk").addEventListener("click", () => window.WENZI_WRITING.route(`${word || current.ch}的近义词有哪些`));
      return;
    }
    const groups = word ? synIndex.get(word) || [] : [];
    if (!groups.length) {
      const others = wordsFor(current.ch).filter((w) => w !== word && synIndex.has(w)).slice(0, 6);
      box.innerHTML = `
        <h2 class="section-title">近义词</h2>
        <p class="empty">${word ? `「${escapeHtml(word)}」还没有收录近义词。` : "先选一个词。"}${others.length ? "可以看看这几个词：" : ""}</p>
        ${others.length ? `<div class="chip-row">${others.map((w) => `<button class="word-chip" type="button" data-word="${escapeHtml(w)}">${escapeHtml(w)}</button>`).join("")}</div>` : ""}`;
      box.querySelectorAll("[data-word]").forEach((button) => button.addEventListener("click", () => selectWord(button.dataset.word)));
      return;
    }
    // 不同主题里常有几乎一样的组：大半词已经出现过的组就跳过
    const shown = new Set([word]);
    const picked = [];
    groups.forEach((group) => {
      if (picked.length >= 3) return;
      const fresh = group.words.filter((w) => !shown.has(w));
      if (fresh.length < Math.max(1, Math.ceil(group.words.length * .4))) return;
      group.words.forEach((w) => shown.add(w));
      picked.push(group);
    });
    box.innerHTML = `
      <h2 class="section-title">近义词 <small>写作文时，除了「${escapeHtml(word)}」还可以用</small></h2>
      ${picked.map((group) => {
        const glossed = group.words.some((w) => SYN.glosses[w]);
        const head = group.topic ? `写「${escapeHtml(group.topic)}」的词` : "意思差不多的词";
        const items = group.words.map((w) => glossed
          ? `<button class="syn-item${w === word ? " is-self" : ""}" type="button" data-say="${escapeHtml(w)}"><strong>${escapeHtml(w)}</strong>${SYN.glosses[w] ? `<small>${escapeHtml(SYN.glosses[w])}</small>` : ""}</button>`
          : `<button class="word-chip${w === word ? " is-active" : ""}" type="button" data-say="${escapeHtml(w)}">${escapeHtml(w)}</button>`).join("");
        return `<div class="syn-group"><p class="syn-head">${head}</p><div class="${glossed ? "syn-list" : "syn-plain"}">${items}</div></div>`;
      }).join("")}`;
    box.querySelectorAll("[data-say]").forEach((button) => button.addEventListener("click", () => speak(button.dataset.say)));
  }

  // 单字查询用页面上的 gridBox；整词查询每个字各传一个格子进来
  function drawChar(ch, box, onLoadError) {
    box = box || document.getElementById("gridBox");
    if (!box) return null;
    let me = null;
    if (!window.HanziWriter) {
      box.innerHTML = `<div class="fallback-char">${escapeHtml(ch)}</div>`;
      return null;
    }
    const size = box.clientWidth;
    me = window.HanziWriter.create(box, ch, {
      width: size,
      height: size,
      padding: 14,
      strokeColor: "#3a3226",
      radicalColor: "#c0392b",
      outlineColor: "#eadfca",
      drawingColor: "#c0392b",
      highlightColor: "#e8b4a8",
      strokeAnimationSpeed: 1,
      delayBetweenStrokes: 260,
      charDataLoader: (c, onLoad, onError) => {
        fetch(`./strokes/${encodeURIComponent(c)}.json`)
          .then((res) => (res.ok ? res.json() : Promise.reject(new Error("no stroke data"))))
          .then(onLoad)
          .catch(onError);
      },
      onLoadCharDataError: () => {
        me = null;
        box.innerHTML = `<div class="fallback-char">${escapeHtml(ch)}</div>`;
        if (onLoadError) onLoadError();
      }
    });
    me.animateCharacter();
    return me;
  }

  // 单字查询用 current / writer；整词查询把那一格的字、所在词和笔顺实例放进 cell 传进来
  function heroAction(act, button, cell) {
    const { ch, ctx, target, done } = cell || { ch: current.ch, ctx: current.ctx, target: writer };
    if (act === "animate" && target) { target.cancelQuiz(); target.showCharacter(); target.animateCharacter(); }
    if (act === "quiz" && target) {
      target.showOutline();
      target.hideCharacter();
      target.quiz({
        onComplete: () => {
          if (done) done(); else speak("写对啦");
          window.setTimeout(() => target && target.animateCharacter(), 600);
        }
      });
    }
    if (act === "speak") speak(ctx ? `${ctx}的${ch}` : ch);
    if (act === "card") openCard(ch);
    if (act === "wish") {
      const store = loadStore();
      store.wish[ch] = (store.wish[ch] || 0) + 1;
      saveStore(store);
      button.textContent = "已记下，等妈妈做字源卡";
    }
  }

  // ---------- 字源卡 ----------
  function openCard(ch) {
    const c = CARDS[ch];
    if (!c) return;
    const rel = c.character_relations || {};
    const chips = (items, fn) => (items || []).map((item) => `<span class="mini-chip">${fn(item)}</span>`).join("");
    const reading = c.reading_context || {};
    const ladder = [
      ["字", c.char],
      ["词", (reading.words || []).join(" · ")],
      ...(reading.sentences || []).map((s) => ["句", s])
    ];
    els.sheetBody.innerHTML = `
      <div class="zy-hero">
        <div class="big">${escapeHtml(c.char)}</div>
        <div class="py">${escapeHtml(c.pinyin || "")}</div>
        <div class="tags">
          ${c.character_type ? `<span class="tag">${escapeHtml(c.character_type)}字</span>` : ""}
          ${c.stroke_count ? `<span class="tag">${c.stroke_count} 画</span>` : ""}
          ${c.radical ? `<span class="tag">部首：${escapeHtml(c.radical)}</span>` : ""}
          ${c.structure ? `<span class="tag">${escapeHtml(c.structure)}结构</span>` : ""}
        </div>
      </div>
      <section class="zy-card"><h3>字源故事</h3><p>${escapeHtml(c.child_story || c.core_origin || "")}</p></section>
      ${(c.glyph_stages || []).length ? `<section class="zy-card"><h3>字形演变</h3>${c.glyph_stages.map((s) => `<div class="stage"><b>${escapeHtml(s.stage)}</b><span>${escapeHtml(s.description)}</span></div>`).join("")}</section>` : ""}
      ${(c.meaning_journey || []).length ? `<section class="zy-card"><h3>意思的旅行</h3>${c.meaning_journey.map((j) => `<p class="chain-label">${escapeHtml(j.label)}</p><div class="nodes">${j.nodes.map((n) => `<span class="node">${escapeHtml(n)}</span>`).join('<span class="arrow">→</span>')}</div>`).join("")}</section>` : ""}
      <section class="zy-card"><h3>「${escapeHtml(c.char)}」的一家人</h3>
        ${(rel.word_family || []).length ? `<div class="fam"><h4>常用词</h4>${chips(rel.word_family, (i) => `<b>${escapeHtml(i.word)}</b> ${escapeHtml(i.gloss)}`)}</div>` : ""}
        ${rel.radical_family ? `<div class="fam"><h4>偏旁家族</h4><div class="hint">${escapeHtml(rel.radical_family.meaning_hint || "")}</div>${chips(rel.radical_family.examples, (i) => escapeHtml(i))}</div>` : ""}
        ${rel.phonetic_family ? `<div class="fam"><h4>读音家族</h4><div class="hint">${escapeHtml(rel.phonetic_family.sound_hint || "")}</div>${chips(rel.phonetic_family.examples, (i) => escapeHtml(i))}</div>` : ""}
        ${(rel.confusable_chars || []).length ? `<div class="fam"><h4>别认错啦</h4>${chips(rel.confusable_chars, (i) => `<b>${escapeHtml(i.char)}</b>：${escapeHtml(i.difference)}`)}</div>` : ""}
      </section>
      <section class="zy-card"><h3>读一读</h3>${ladder.filter(([, t]) => t).map(([lv, t]) => `<div class="ladder"><span class="lv">${lv}</span><span>${escapeHtml(t)}</span><button type="button" data-say="${escapeHtml(t)}">听</button></div>`).join("")}</section>`;
    els.sheetBody.querySelectorAll("[data-say]").forEach((b) => b.addEventListener("click", () => speak(b.dataset.say)));
    openSheet();
  }

  // ---------- 我问过的字 ----------
  function aggregate() {
    const store = loadStore();
    const map = new Map();
    store.history.forEach((item) => {
      const entry = map.get(item.ch) || { ch: item.ch, count: 0, ctx: new Set(), last: item.at };
      entry.count += 1;
      if (item.ctx) entry.ctx.add(item.ctx);
      entry.last = item.at;
      map.set(item.ch, entry);
    });
    return { store, list: [...map.values()] };
  }

  function renderRecent() {
    const { list } = aggregate();
    const recent = [...list].sort((a, b) => (a.last < b.last ? 1 : -1)).slice(0, 14);
    els.recentRow.innerHTML = recent.length
      ? recent.map((e) => `<button class="word-chip" type="button" data-ch="${escapeHtml(e.ch)}" data-ctx="${escapeHtml([...e.ctx].pop() || "")}">${e.ctx.size ? markChar([...e.ctx].pop(), e.ch) : escapeHtml(e.ch)}</button>`).join("")
      : `<p class="empty">还没有问过字。按上面的红色按钮，说「鲜艳的艳」试试。</p>`;
    els.recentRow.querySelectorAll("[data-ch]").forEach((b) => b.addEventListener("click", () => showChar(b.dataset.ch, b.dataset.ctx)));
  }

  function openHistory() {
    const { store, list } = aggregate();
    const sorted = [...list].sort((a, b) => b.count - a.count || (a.last < b.last ? 1 : -1));
    const wishList = Object.keys(store.wish).filter((ch) => !CARDS[ch]);
    els.sheetBody.innerHTML = `
      <h2 class="section-title">我问过的字 <small>问得越多的排越前，常问的字值得多练几遍</small></h2>
      ${sorted.length ? sorted.map((e) => `
        <div class="history-row">
          <button class="h-char" type="button" data-ch="${escapeHtml(e.ch)}">${escapeHtml(e.ch)}</button>
          <div class="h-meta"><b>问了 ${e.count} 次</b>${store.wish[e.ch] && !CARDS[e.ch] ? ' <span class="wish-badge">想听故事</span>' : ""}<br>${[...e.ctx].map(escapeHtml).join("、") || "直接查的字"}</div>
        </div>`).join("") : '<p class="empty">还没有记录。</p>'}
      <div class="hero-actions">
        <button class="btn" type="button" id="copyHistory">复制给妈妈（问过的字）</button>
        ${wishList.length ? `<button class="btn stamp" type="button" id="copyWish">复制「想听故事」${wishList.length} 个字</button>` : ""}
      </div>
      <p class="note" id="copyNote"></p>
      <details class="voice-log" style="margin-top:18px">
        <summary>语音记录（麦克风不灵时，复制发给忘言）</summary>
        <pre style="white-space:pre-wrap;word-break:break-all;font-size:12px;line-height:1.5;max-height:40vh;overflow:auto;margin:10px 0">${escapeHtml(readVoiceLog().slice(-60).join("\n") || "还没有记录。")}</pre>
        <button class="btn" type="button" id="copyVoiceLog">复制语音记录</button>
      </details>`;
    els.sheetBody.querySelectorAll("[data-ch]").forEach((b) => b.addEventListener("click", () => { closeSheet(); showChar(b.dataset.ch, ""); }));
    const copy = (text) => {
      const note = document.getElementById("copyNote");
      const done = () => { note.textContent = "已复制，可以粘贴到微信发给妈妈。"; };
      if (navigator.clipboard) navigator.clipboard.writeText(text).then(done).catch(() => { note.textContent = text; });
      else note.textContent = text;
    };
    document.getElementById("copyHistory").addEventListener("click", () => {
      copy("若谷问过的字：\n" + sorted.map((e) => `${e.ch}（${[...e.ctx].join("、") || "单字"}）×${e.count}`).join("\n"));
    });
    const wishButton = document.getElementById("copyWish");
    if (wishButton) wishButton.addEventListener("click", () => copy("若谷想听字源故事的字：" + wishList.join("、")));
    document.getElementById("copyVoiceLog").addEventListener("click", () => copy("问字语音记录：\n" + readVoiceLog().join("\n")));
    openSheet();
  }

  let sheetFocus = null;
  function openSheet() { sheetFocus = document.activeElement; els.sheet.hidden = false; document.body.style.overflow = "hidden"; els.sheet.querySelector(".sheet-panel").focus(); }
  function closeSheet() { els.sheet.hidden = true; document.body.style.overflow = ""; if (sheetFocus) sheetFocus.focus(); }
  els.sheet.addEventListener("keydown", event => {
    if (event.key === "Escape") return closeSheet();
    if (event.key !== "Tab") return;
    const buttons = [...els.sheet.querySelectorAll("button, [href], input, [tabindex='0']")];
    const first = buttons[0], last = buttons[buttons.length - 1];
    if (event.shiftKey && (document.activeElement === first || document.activeElement.classList.contains("sheet-panel"))) { event.preventDefault(); last.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
  });

  // ---------- 语音 ----------
  const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  // iPad / iPhone（iPad 上的 Safari 自称 Macintosh，靠触点数认出来）。
  // iOS / iPadOS 27 起，网页语音识别有个系统毛病（WebKit bug 321436）：打开后第一次识别正常，之后常常「聋」——
  // 麦克风亮着却听不进一个字，或者直接回「不允许」；刷新没用，要把应用彻底关掉重开才好一次。
  // bug 里两位开发者实测有效的绕法（其中一位就是 iPadOS 27.2.1 的主屏网页应用）：
  //   ① 每次开始听之前先朗读一句短话，读完再 start()；② 一次只听一句（continuous = false）；
  //   ③ 页面永远不 stop()/abort() 掐断，让每一次自己结束——掐断过一次，之后就一直聋。
  const IOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
  const CUE = "你说，我在听";
  const T = { cueGap: 300, cueMax: 4000, settle: 5000, startMax: 15000, silence: 2500, listenMax: 12000, keyboard: 90000, ...(window.WENZI_VOICE_TIMING || {}) };
  const VOICE_LOG = "ruogu-wenzi-voicelog-v1";
  let session = null;      // 正在进行的这一次「听」
  let lastSession = null;  // 最近开过的一次（iPad 上要等它自己结束，再开下一次）
  let sessionCount = 0;
  let failures = 0;
  let misses = 0;          // iPad 上连着几次什么也没听到
  let keyboardUntil = 0;   // iPad 麦克风不灵时，这段时间里按麦克风改成打开键盘，用 🎤 听写

  function setTip(text, hot) {
    els.tip.textContent = text;
    els.tip.classList.toggle("is-hot", Boolean(hot));
  }

  function readVoiceLog() {
    try { const log = JSON.parse(localStorage.getItem(VOICE_LOG) || "[]"); return Array.isArray(log) ? log : []; } catch (_) { return []; }
  }

  // 每一步都记在这台设备上（不上传）。麦克风不灵时，在「我问过的字」里复制出来，就能看到 iPad 到底回了什么。
  function voiceNote(text) {
    const log = readVoiceLog();
    log.push(`${new Date().toTimeString().slice(0, 8)} ${text}`);
    try { localStorage.setItem(VOICE_LOG, JSON.stringify(log.slice(-150))); } catch (_) {}
  }

  // iPad 上的识别结果不一定是能展开的列表，逐条取更稳。
  function heardFrom(event) {
    const results = event && event.results;
    if (!results || !results.length) return "";
    let text = "";
    for (let i = 0; i < results.length; i += 1) {
      const result = results[i];
      const alternative = result && (result[0] || (result.item && result.item(0)));
      if (alternative && alternative.transcript) text += alternative.transcript;
    }
    return text;
  }

  function lastIsFinal(event) {
    const results = event && event.results;
    if (!results || !results.length) return false;
    const last = results[results.length - 1] || (results.item && results.item(results.length - 1));
    return Boolean(last && last.isFinal);
  }

  function micUi(state) {
    const labels = { idle: "按一下，说话", cue: "准备听…", listening: "我在听…" };
    els.mic.classList.toggle("is-listening", state === "listening");
    els.mic.setAttribute("aria-pressed", String(state !== "idle"));
    els.micLabel.textContent = labels[state] || labels.idle;
  }

  function later(s, fn, ms) {
    const id = window.setTimeout(() => { s.timers = s.timers.filter((t) => t !== id); fn(); }, ms);
    s.timers.push(id);
    return id;
  }

  function useKeyboard(text) {
    els.input.focus();
    setTip(text, true);
  }

  function chineseVoice() {
    try {
      const voices = window.speechSynthesis.getVoices() || [];
      return voices.find((v) => /^zh[-_]CN/i.test(v.lang)) || voices.find((v) => /^zh/i.test(v.lang)) || null;
    } catch (_) { return null; }
  }

  function startListening() {
    if (!Recognition) return useKeyboard("这里不能直接听。请点键盘上的 🎤 说话，说完点「找一找」。");
    if (session) return tapAgain(session);
    if (IOS && Date.now() < keyboardUntil) {
      voiceNote("麦克风不灵，这次改用键盘听写");
      return useKeyboard(`先用键盘上的 🎤 说话，说完点「找一找」。${failures >= 2 ? "麦克风一直不灵的话，把「问字」从后台划掉再打开。" : ""}`);
    }
    const s = { id: ++sessionCount, phase: "cue", heard: "", answered: false, ended: false, timers: [], prev: lastSession };
    session = s;
    lastSession = s;
    if (s.id === 1) {
      const standalone = window.navigator.standalone || (window.matchMedia && window.matchMedia("(display-mode: standalone)").matches);
      voiceNote(`环境 ${navigator.userAgent}${standalone ? "｜主屏应用" : ""}`);
    }
    voiceNote(`#${s.id} 按麦克风`);
    if (IOS) return cue(s, () => afterPrevious(s, () => listen(s)));
    if ("speechSynthesis" in window) { try { window.speechSynthesis.cancel(); } catch (_) {} }
    listen(s);
  }

  // iPad：开始听之前先读一句短话（绕开系统「第二次就聋」的毛病），读完再开始听。
  function cue(s, next) {
    micUi("cue");
    setTip("听到「你说，我在听」，再开口说。", true);
    const synth = window.speechSynthesis;
    let done = false;
    let guard = 0;
    const go = (how) => {
      if (done) return;
      done = true;
      window.clearTimeout(guard);
      voiceNote(`#${s.id} 提示语${how}`);
      if (session === s) later(s, next, T.cueGap);
    };
    if (!synth || typeof window.SpeechSynthesisUtterance !== "function") return go("（这里不能朗读，直接开始）");
    try { if (synth.speaking || synth.pending) synth.cancel(); } catch (_) {}
    const utterance = new window.SpeechSynthesisUtterance(CUE);
    utterance.lang = "zh-CN";
    utterance.rate = 1;
    const voice = chineseVoice();
    if (voice) utterance.voice = voice;
    utterance.onend = () => go("读完");
    utterance.onerror = (event) => go(`没读完（${(event && event.error) || "?"}）`);
    s.cue = utterance; // 留住引用：iOS 上朗读对象被回收，就收不到 onend
    // 朗读卡住（iPad 上偶尔 onend 永远不来）：清掉朗读队列，照样开始听
    guard = later(s, () => { try { synth.cancel(); } catch (_) {} go("超时"); }, T.cueMax);
    try { synth.speak(utterance); } catch (_) { go("没读出来"); }
  }

  // iPad：上一次还没自己结束就开新的，系统会把它掐断（之后就一直聋）。等它结束，最多等 T.settle。
  function afterPrevious(s, next) {
    const prev = s.prev;
    const since = Date.now();
    const check = () => {
      if (session !== s) return;
      if (!prev || !prev.rec || prev.ended || Date.now() - since >= T.settle) {
        if (prev && prev.rec && !prev.ended) voiceNote(`#${s.id} 上一次还没结束，不等了`);
        return next();
      }
      later(s, check, 150);
    };
    check();
  }

  function listen(s) {
    if (session !== s) return;
    let rec;
    try { rec = new Recognition(); } catch (error) { return fail(s, `new 出错 ${(error && error.message) || error}`); }
    s.rec = rec;
    s.phase = "starting";
    rec.lang = "zh-CN";
    rec.continuous = false;
    rec.interimResults = true;
    if ("maxAlternatives" in rec) rec.maxAlternatives = 1;
    const note = (text) => voiceNote(`#${s.id} ${text}`);
    rec.onstart = () => {
      note("开始听");
      if (session !== s || s.phase !== "starting") return;
      s.phase = "listening";
      micUi("listening");
      const charMode = !window.WENZI_WRITING || window.WENZI_WRITING.getView() === "characters";
      setTip(charMode ? "说吧，比如「鲜艳的艳」。" : "说吧，比如「可爱的近义词有哪些」。", true);
      // 听了一阵：听到了就照听到的查；一个字也没听到，iPad 上多半是「聋」了
      later(s, () => {
        if (session !== s) return;
        if (s.heard) return answer(s, "听够了");
        if (IOS) return fail(s, "开始听了却一直没听到声音");
        missed(s);
      }, T.listenMax);
    };
    rec.onaudiostart = () => note("麦克风开了");
    rec.onspeechstart = () => note("听到有人说话");
    rec.onnomatch = () => note("没认出来");
    rec.onresult = (event) => {
      const text = heardFrom(event);
      const final = lastIsFinal(event);
      note(`${final ? "结果" : "听到"}「${text.slice(0, 24)}」`);
      if (session !== s || !text) return;
      s.heard = text;
      els.input.value = text;
      if (final) return answer(s, "说完了");
      // 一直不给最终结果：停顿一会儿，就照听到的查
      window.clearTimeout(s.silence);
      s.silence = later(s, () => answer(s, "停顿了"), T.silence);
    };
    rec.onerror = (event) => {
      const code = (event && event.error) || "";
      const message = (event && event.message) || "";
      note(`出错 ${code}${message ? ` · ${message}` : ""}`);
      s.ended = true;
      if (session !== s) return;
      if (s.heard) return answer(s, "出错前听到的");
      voiceError(s, code, message);
    };
    rec.onend = () => {
      note("结束");
      s.ended = true;
      if (session !== s) return;
      // 有的浏览器只给中间结果、不给最终结果：说完了，也照听到的话查一次
      if (s.heard) return answer(s, "结束时听到的");
      missed(s);
    };
    note("start()");
    try { rec.start(); } catch (error) { return fail(s, `start() 出错 ${(error && error.message) || error}`); }
    later(s, () => { if (session === s && s.phase === "starting") fail(s, "等了很久也没开始听"); }, T.startMax);
  }

  // 正在听的时候又按了一下
  function tapAgain(s) {
    voiceNote(`#${s.id} 又按了一下（${s.phase}）`);
    if (s.phase === "listening") {
      if (s.heard) return answer(s, "按键说完了");
      if (!IOS) { try { s.rec.stop(); } catch (_) {} return; } // 电脑上：停下来等结果
      return setTip("我在听呢，说完停一下就好。", true);
    }
    if (!IOS && s.phase === "starting") { finish(s, "abort"); return startListening(); } // 电脑上：重新来
    setTip("听到「你说，我在听」，再开口说。", true);
  }

  function answer(s, why) {
    if (s.answered || !s.heard) return;
    s.answered = true;
    misses = 0;
    voiceNote(`#${s.id} 去查（${why}）`);
    const text = s.heard;
    finish(s);
    ask(text);
  }

  // 收起这一次：电脑上照常停下；iPad 上永远不掐断（掐断过一次，之后就一直聋），让它自己结束
  function finish(s, how) {
    if (s.phase === "done") return;
    s.phase = "done";
    s.timers.forEach((id) => window.clearTimeout(id));
    s.timers = [];
    if (session === s) { session = null; micUi("idle"); }
    if (!IOS && s.rec && !s.ended) { try { s.rec[how || "stop"](); } catch (_) {} }
  }

  // 这一次什么也没听到。iPad 上连着两次，多半是系统「聋」了，改用键盘听写
  function missed(s) {
    finish(s);
    if (IOS && ++misses >= 2) return fail(s, "连着两次什么也没听到");
    setTip("没听清，再按一下说一次吧。", true);
  }

  function fail(s, why, said) {
    if (why) voiceNote(`#${s.id} ${why}`);
    finish(s, "abort");
    failures += 1;
    misses = 0;
    if (!IOS) return setTip(`没启动成功，再按一下试试。${said ? `（${said}）` : ""}`, true);
    keyboardUntil = Date.now() + T.keyboard;
    setTip(`麦克风这会儿不灵${said ? `（iPad 回话：${said}）` : ""}。再按一下麦克风，用键盘上的 🎤 说话，说完点「找一找」。${failures >= 2 ? "一直这样的话，把「问字」从后台划掉再打开。" : ""}`, true);
  }

  function voiceError(s, code, message) {
    const said = `${code}${message ? ` · ${message}` : ""}`;
    if (code === "no-speech" || code === "aborted") return missed(s);
    if (IOS && ["not-allowed", "service-not-allowed", "audio-capture"].includes(code)) return fail(s, "", said);
    finish(s);
    if (code === "not-allowed" || code === "service-not-allowed") setTip(`需要允许使用麦克风才能直接说。也可以点键盘上的 🎤 说话。（${said}）`, true);
    else if (code === "network") setTip(`这会儿连不上语音服务。也可以点键盘上的 🎤 说话。（${said}）`, true);
    else setTip(`没听清，再试一次，或者点键盘上的 🎤 说话。${said ? `（${said}）` : ""}`, true);
  }

  // ---------- 事件 ----------
  els.mic.addEventListener("click", startListening);
  els.form.addEventListener("submit", (event) => {
    event.preventDefault();
    ask(els.input.value);
    els.input.blur();
  });
  els.historyButton.addEventListener("click", openHistory);
  els.sheet.addEventListener("click", (event) => { if (event.target.closest("[data-close]")) closeSheet(); });
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) return;
    if (session) { voiceNote(`#${session.id} 页面切到后台`); finish(session, "abort"); }
    if ("speechSynthesis" in window) { try { window.speechSynthesis.cancel(); } catch (_) {} }
  });
  // 换页签时还在听：电脑上停下来（照听到的查）；iPad 上不掐断，让它自己说完
  window.addEventListener("wenzi:viewchange", () => {
    if (IOS || !session || session.phase !== "listening" || !session.rec) return;
    try { session.rec.stop(); } catch (_) {}
  });

  // 课本里的字，空闲时把笔顺数据预先拉一遍（Service Worker 会缓存），断网也能看
  function warmStrokes() {
    const FLAG = "ruogu-wenzi-strokes-warm-v1";
    let warmed = false;
    try { warmed = localStorage.getItem(FLAG); } catch (_) {}
    if (location.protocol === "file:" || warmed || !navigator.serviceWorker) return;
    const chars = Object.keys(DATA.chars).filter((c) => DATA.chars[c].tb);
    let index = 0;
    const next = () => {
      if (!navigator.onLine) { window.setTimeout(next, 30000); return; }
      const batch = chars.slice(index, index + 12);
      index += batch.length;
      if (!batch.length) { try { localStorage.setItem(FLAG, "1"); } catch (_) {} return; }
      Promise.all(batch.map((c) => fetch(`./strokes/${encodeURIComponent(c)}.json`).catch(() => {}))).then(() => window.setTimeout(next, 400));
    };
    navigator.serviceWorker.ready.then(() => window.setTimeout(next, 3000));
  }

  renderRecent();
  warmStrokes();
  window.WENZI_DEBUG = { parseQuery, ask };
})();
