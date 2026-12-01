// Two separate stores, never merged: DSE past papers and QB.
const STORES = { dse_mc: null, dse_lq: null, dse_sections: null, qb_items: null, qb_banks: null, qb_deployed: null, elective: null };
let selected = new Set(); // ids like "dse:2018-31" and "qb:PHY15031101"

function fetchJSON(path) {
  return fetch(path).then(r => { if(!r.ok) throw new Error(path+": "+r.status); return r.json(); });
}
const $ = id => document.getElementById(id);
const esc = s => String(s == null ? "" : s).replace(/[&<>"]/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]));
const noteAsset = path => `../${path}`;
const chapterOf = route => route.slice(0, route.lastIndexOf('/'));
const linkedLessons = routes => routes.map(route => {
  const section = route.split('/').at(-1).replace('.html', '').replace('-', '.');
  return `<a href="${esc(noteAsset(route))}">Book ${esc(route[4])} · §${esc(section)}</a>`;
}).join(' · ');
const query = new URLSearchParams(location.search);

function init() {
  Promise.all([
    fetchJSON("data/dse_mc.json"),
    fetchJSON("data/dse_lq.json"),
    fetchJSON("data/dse_sections.json"),
    fetchJSON("data/qb_book5.json"),
    fetchJSON("data/qb_banks.json"),
    fetchJSON("data/qb_deployed.json").catch(()=>null),
    fetchJSON("data/electives.json"),
  ]).then(([mc, lq, sec, qbBook5, qbBanks, qbDeployed, elective]) => {
    STORES.dse_mc = mc; STORES.dse_lq = lq; STORES.dse_sections = sec;
    STORES.qb_items = qbBook5; STORES.qb_banks = qbBanks; STORES.qb_deployed = qbDeployed;
    STORES.elective = elective;
    setupDSE();
    setupQB();
    updateSelectionUI();
  }).catch(err => {
    $("dse-count").textContent = $("qb-count").textContent = "Couldn't load. Try again.";
    console.error(err);
  });
}

function sectionLabel(n) {
  const sec = STORES.dse_sections.sections.find(s => s.number===n);
  return sec ? sec.name : `§${n}`;
}

function tag(text, kind) { return `<span class="qb-tag${kind ? " qb-tag--"+kind : ""}">${esc(text)}</span>`; }

function figure(src, alt, fullSize) {
  if (!src) return `<div class="qb-fig"><div class="qb-fig-miss">Crop coming soon</div></div>`;
  const image = `<img data-src="${esc(src)}" alt="${esc(alt)}" loading="lazy">`;
  return `<div class="qb-fig">${fullSize ? `<a href="${esc(src)}" target="_blank" rel="noopener" aria-label="Open ${esc(alt)} at full size">${image}</a>` : image}</div>`;
}

function pick(id, isSel) {
  return `<label class="qb-pick"><input type="checkbox" ${isSel?"checked":""} data-id="${esc(id)}"> Select</label>`;
}

function wirePicks(grid) {
  grid.querySelectorAll("img[data-src]").forEach(img=>{ img.src = img.dataset.src; });
  grid.querySelectorAll('input[type="checkbox"]').forEach(cb=>{
    cb.addEventListener("change", e=>{
      const id = e.target.dataset.id;
      if (e.target.checked) selected.add(id); else selected.delete(id);
      updateSelectionUI();
    });
  });
}

function setPressed(box, btn) {
  [...box.children].forEach(c=>c.setAttribute("aria-pressed","false"));
  btn.setAttribute("aria-pressed","true");
}

function setupDSE() {
  const atomic = STORES.elective.atomic.map(it => ({
    ...it, question: it.number, sections: ['atomic-all', it.topic], sectionNames: ['Atomic World', STORES.elective.atomicTopics[it.topic]],
  }));
  const all = [...STORES.dse_mc.items, ...STORES.dse_lq.items, ...atomic];
  const secStats = [...STORES.dse_sections.stats, { number: 'atomic-all', name: 'Atomic World', total: atomic.length },
    ...Object.entries(STORES.elective.atomicTopics).map(([number, name]) => ({
    number, name: `Atomic World · ${name}`, total: atomic.filter(it => it.topic === number).length,
  }))];
  const sel = $("dse-topic");
  const chipBox = $("dse-topic-counts");
  secStats.forEach(s => {
    const opt = document.createElement("option");
    opt.value = s.number;
    opt.textContent = `${typeof s.number === 'number' ? `${String(s.number).padStart(2,'0')} ` : ''}${s.name} (${s.total})`;
    sel.appendChild(opt);
    if (s.total===0) return;
    const b = document.createElement("button");
    b.type = "button"; b.className = "qb-chip"; b.setAttribute("aria-pressed","false");
    b.dataset.section = s.number;
    b.innerHTML = `${esc(s.name)} <small>${s.total}</small>`;
    b.addEventListener("click", () => { sel.value = b.dataset.section; applyDSEFilter(); setPressed(chipBox, b); });
    chipBox.appendChild(b);
  });
  const allBtn = document.createElement("button");
  allBtn.type="button"; allBtn.className="qb-chip"; allBtn.setAttribute("aria-pressed","true");
  allBtn.textContent="All";
  allBtn.addEventListener("click",()=>{ sel.value=""; $("dse-search").value=""; $("dse-type").value=""; applyDSEFilter(); setPressed(chipBox, allBtn); });
  chipBox.prepend(allBtn);
  sel.addEventListener("change", ()=>{ applyDSEFilter(); setPressed(chipBox, [...chipBox.children].find(c=>c.dataset.section===sel.value) || allBtn); });
  $("dse-type").addEventListener("change", applyDSEFilter);
  $("dse-search").addEventListener("input", applyDSEFilter);
  window._dseAll = all;
  if (query.get('dse-topic') === 'atomic-all') sel.value = 'atomic-all';
  sel.dispatchEvent(new Event('change'));
}

function applyDSEFilter() {
  const topic = $("dse-topic").value;
  const type = $("dse-type").value;
  const q = $("dse-search").value.trim().toLowerCase();
  let items = window._dseAll || [];
  if (topic) items = items.filter(it => it.sections.some(s => String(s) === topic));
  if (type) items = items.filter(it => it.type===type);
  if (q) {
    const terms = q.split(/\s+/);
    items = items.filter(it => {
      const hay = `${it.id} ${it.year} ${it.question} ${it.type} ${it.sectionNames.join(" ")} ${it.reason||""} ${it.note||""} ${it.statementPreview||""} ${it.performance||""}`.toLowerCase();
      return terms.every(t=> hay.includes(t));
    });
  }
  items = [...items].sort((a,b)=>{
    const order = year => ({ pp: 9997, sap: 9998, Sample: 9999 }[year] ?? Number(year));
    const ya = order(a.year), yb = order(b.year);
    if (ya!==yb) return ya-yb;
    return a.question-b.question;
  });
  $("dse-count").textContent = `${items.length} / ${window._dseAll.length}`;
  renderDSE(items);
}

function renderDSE(items) {
  const grid = $("dse-grid");
  grid.innerHTML = "";
  const frag = document.createDocumentFragment();
  items.slice(0, 400).forEach(it => { // cap for performance
    const card = document.createElement("article");
    card.className = "qb-card";
    const id = `dse:${it.id}`;
    const scheme = STORES.elective.schemes[it.year];
    const atomic = Boolean(it.topic);
    const ans = atomic && it.type === 'mc' ? { correctOption: scheme?.mcKeys[it.number - 1] } : (it.answer || {});
    const chips = [tag(it.type.toUpperCase())];
    if (atomic) chips.push(tag('Paper 2 · B'));
    if (it.type==="mc") {
      if (ans.deleted) chips.push(tag("Deleted"));
      else if (ans.correctOption) chips.push(tag(ans.percentage!=null ? `${ans.correctOption} · ${ans.percentage}%` : ans.correctOption, "ok"));
    }
    if (it.marks) chips.push(tag(`${it.marks} m`, "sun"));
    const topic = atomic ? it.sectionNames.join(' · ') : it.sections.length ? it.sections.map(sectionLabel).join(' + ') : 'Unsorted';
    const label = atomic ? `${it.year} · ${it.label}` : `${it.year.toUpperCase()} Q${it.question}`;
    const scans = atomic ? it.crops.map((crop, i) => figure(noteAsset(crop.path), `${it.id} question${i ? ' continued' : ''}`, true)).join('') : figure(it.hasCrop && it.image, `${it.id} ${it.type} question`);
    const answer = atomic && it.type === 'lq' && scheme ? scanLink(scheme.crop.path, 'Open Section B marking scheme') : '';
    const footnote = atomic ? [it.note && esc(it.note), linkedLessons(it.routes), answer, !scheme && 'No marking scheme available here.'].filter(Boolean).join(' · ') : '';
    card.innerHTML = `
      <div class="qb-card-head">
        <span class="qb-card-id">${esc(label)}</span>
        <span class="qb-card-chips">${chips.join('')}</span>
      </div>
      ${scans}
      <div class="qb-card-foot">
        <span class="qb-topic" title="${esc(topic)}">${esc(topic)}</span>
        ${pick(id, selected.has(id))}
      </div>${footnote ? `<p class="qb-card-note">${footnote}</p>` : ''}`;
    frag.appendChild(card);
  });
  if (items.length>400) {
    const more = document.createElement("div");
    more.className = "qb-empty";
    more.textContent = `${items.length-400} more. Narrow the filter.`;
    frag.appendChild(more);
  }
  if (!items.length) {
    const empty = document.createElement("div");
    empty.className = "qb-empty";
    empty.textContent = "Nothing here. Try another filter.";
    frag.appendChild(empty);
  }
  grid.appendChild(frag);
  wirePicks(grid);
}

function scanLink(path, text) {
  return `<a href="${esc(noteAsset(path))}" target="_blank" rel="noopener">${esc(text)}</a>`;
}

function setupQB() {
  const deployedBanks = STORES.qb_deployed?.deployed.banks || ['QB_501', 'QB_502', 'QB_503'];
  const elective = STORES.elective.qb.map(it => ({ ...it, topics: [...new Set(it.routes.map(chapterOf))] }));
  const topics = STORES.qb_banks.banks.filter(b => deployedBanks.includes(b.bank))
    .map(b => ({ key: b.bank, name: b.sectionName || b.bank, count: b.expectedItems }));
  for (const [key, name] of Object.entries(STORES.elective.qbTopics)) {
    topics.push({ key, name, count: elective.filter(it => it.topics.includes(key)).length });
  }
  const sel = $("qb-topic");
  const chipBox = $("qb-topic-counts");
  topics.forEach(({ key, name, count }) => {
    const opt = document.createElement("option");
    opt.value = key;
    opt.textContent = `${name} (${count})`;
    sel.appendChild(opt);
    const btn = document.createElement("button");
    btn.type = "button"; btn.className = "qb-chip"; btn.setAttribute("aria-pressed","false");
    btn.dataset.bank = key;
    btn.innerHTML = `${esc(name)} <small>${count}</small>`;
    btn.addEventListener("click",()=>{ sel.value=key; applyQBFilter(); setPressed(chipBox, btn); });
    chipBox.appendChild(btn);
  });
  const allBtn = document.createElement("button");
  allBtn.type="button"; allBtn.className="qb-chip"; allBtn.setAttribute("aria-pressed","true");
  allBtn.textContent="All";
  allBtn.addEventListener("click",()=>{ sel.value=""; $("qb-search").value=""; $("qb-type").value=""; applyQBFilter(); setPressed(chipBox, allBtn); });
  chipBox.prepend(allBtn);
  sel.addEventListener("change", ()=>{ applyQBFilter(); setPressed(chipBox, [...chipBox.children].find(c=>c.dataset.bank===sel.value) || allBtn); });
  $("qb-type").addEventListener("change", applyQBFilter);
  $("qb-search").addEventListener("input", applyQBFilter);
  window._qbAll = [...STORES.qb_items.items, ...elective];
  sel.dispatchEvent(new Event('change'));
}

function applyQBFilter(){
  const bank = $("qb-topic").value;
  const type = $("qb-type").value;
  const q = $("qb-search").value.trim().toLowerCase();
  let items = window._qbAll || [];
  if (bank) items = items.filter(it => it.topics ? it.topics.includes(bank) : it.bank === bank);
  if (type) items = items.filter(it=> it.type===type);
  if (q) {
    const terms = q.split(/\s+/);
    items = items.filter(it=>{
      const context = it.topics ? it.topics.map(t => STORES.elective.qbTopics[t]).join(' ') : `${it.bank} ${it.level} ${it.part} ${it.stem.text||''}`;
      const hay = `${it.id} ${it.type} ${context}`.toLowerCase();
      return terms.every(t=> hay.includes(t));
    });
  }
  items = [...items].sort((a,b)=> a.id.localeCompare(b.id));
  $("qb-count").textContent = `${items.length} / ${window._qbAll.length}`;
  renderQB(items);
}

function renderQB(items){
  const grid = $("qb-grid");
  grid.innerHTML = "";
  const frag = document.createDocumentFragment();
  const bankName = b => (STORES.qb_banks.banks.find(x=>x.bank===b)||{}).sectionName || "";
  items.slice(0,300).forEach(it=>{
    const id = `qb:${it.id}`;
    const levelTag = it.level==="dif" ? tag("Hard","sun") : it.level==="easy" ? tag("Easy","ok") : tag(it.level);
    const chips = [tag(it.type.toUpperCase()), it.level ? levelTag : '', it.marks ? tag(`${it.marks} m`, 'sun') : ''];
    const img = it.topics ? noteAsset(it.stem) : it.images?.stem?.[0];
    const topic = it.topics ? it.topics.map(t => STORES.elective.qbTopics[t]).join(' + ') : `Ch.${it.chapter} ${bankName(it.bank)}`;
    const footnote = it.topics ? [it.notices?.stem && esc(it.notices.stem), linkedLessons(it.routes), it.answer && scanLink(it.answer, 'Open marking scheme'), it.notices?.answer && esc(it.notices.answer), it.supplement && scanLink(it.supplement.path, 'Open source supplement')].filter(Boolean).join(' · ') : '';
    const card = document.createElement("article");
    card.className = "qb-card";
    card.innerHTML = `
      <div class="qb-card-head">
        <span class="qb-card-id">${esc(it.id)}</span>
        <span class="qb-card-chips">${chips.join("")}</span>
      </div>
      ${figure(img, `${it.id} question`, Boolean(it.topics))}
      <div class="qb-card-foot">
        <span class="qb-topic" title="${esc(topic)}">${esc(topic)}</span>
        ${pick(id, selected.has(id))}
      </div>${footnote ? `<p class="qb-card-note">${footnote}</p>` : ''}`;
    frag.appendChild(card);
  });
  if (items.length>300) {
    const more = document.createElement("div");
    more.className = "qb-empty";
    more.textContent = `${items.length-300} more. Narrow the filter.`;
    frag.appendChild(more);
  }
  if (!items.length) {
    const empty = document.createElement("div");
    empty.className = "qb-empty";
    empty.textContent = "Nothing here. Try another filter.";
    frag.appendChild(empty);
  }
  grid.appendChild(frag);
  wirePicks(grid);
}

function updateSelectionUI(){
  const arr = [...selected];
  const dse = arr.filter(id=>id.startsWith("dse:")).length;
  const qb = arr.filter(id=>id.startsWith("qb:")).length;
  $("sel-count").textContent = `${arr.length} selected`;
  $("sel-split").textContent = arr.length ? `DSE ${dse} · QB ${qb}` : "";
}

$("clear-selection").addEventListener("click", ()=>{ selected.clear(); document.querySelectorAll('input[type="checkbox"]').forEach(cb=>cb.checked=false); updateSelectionUI(); });
$("export-selection").addEventListener("click", ()=>{
  if (!selected.size) return;
  const txt = [...selected].join("\n");
  navigator.clipboard.writeText(txt).then(()=>{ const b=$("export-selection"); b.textContent="Copied"; setTimeout(()=>{ b.textContent="Copy IDs"; }, 1600); }, ()=> prompt("Copy:",txt));
});

init();
