/* Section: เจาะลึกพื้นที่ — ทั้งประเทศ → ภาคสงฆ์ | เขตสุขภาพ → จังหวัด → (แสดงทุก) อำเภอ
   ข้อมูลจาก /api/drill (D1) เท่านั้น · ไม่ลงระดับตำบล/วัด เพื่อป้องกันการระบุตัวบุคคล
   สถานะของหน้าอยู่ใน URL hash เช่น #drilldown?level=province&id=นครราชสีมา&metric=I10 */

import { colorFor } from './utils.js';
import { DATA as PREV, MAP } from './data/data-prevalence.js';
import { loadDrill, loadProvinces } from './api.js';

const DEFAULTS = { view: 'sangha', level: 'national', id: 'TH', year: '2568', status: 'all', age: 'all', metric: 'm2', focus: '', unit: 'pct' };
const YEARS = ['2568', '2567'];
const STATUS_LABEL = { all: 'ทั้งหมด', monk: 'พระภิกษุ', novice: 'สามเณร' };
const AGE_LABEL = { all: 'ทุกช่วงอายุ', '<20': 'ต่ำกว่า 20 ปี', '20-39': '20–39 ปี', '40-59': '40–59 ปี', '60+': '60 ปีขึ้นไป' };
const MULTI_LABEL = { m2: 'ป่วยร่วม ≥2 โรค', m3: 'ป่วยร่วม ≥3 โรค', m4: 'ป่วยร่วม ≥4 โรค', m5: 'ป่วยร่วม ≥5 โรค' };
const LEVEL_CHILD = { national: null, sangha: 'จังหวัด', region: 'จังหวัด', province: 'อำเภอ' };
const SMALL_N = 50; // ตัวหารน้อยกว่านี้ ค่าแกว่งมาก → แสดงคำเตือน
const GROUP_ORDER = ['เมตาบอลิก/หัวใจ', 'ไต/ทางเดินปัสสาวะ', 'ทางเดินหายใจ', 'มะเร็ง', 'จิตเวช/สารเสพติด', 'โรคติดต่อ', 'อื่นๆ'];
const CODES_BY_GROUP = GROUP_ORDER.map((g) => [g, Object.keys(PREV.disease_names).filter((c) => PREV.disease_group[c] === g)]);
const CODES_ORDERED = CODES_BY_GROUP.flatMap(([, cs]) => cs);
const MULTI_KEYS = Object.keys(MULTI_LABEL);
const shortMetric = (m) => MULTI_LABEL[m] || PREV.disease_names[m] || m;
// ค่าของตัวชี้วัด key ในพื้นที่ a: ป่วยร่วมจาก a.multi, โรคจาก a.profile (พื้นที่ย่อย) หรือ profileMap (พื้นที่หลัก)
const valOf = (a, key, profileMap) => key in MULTI_LABEL ? (a?.multi?.[key] ?? null)
  : profileMap ? (profileMap[key] ?? null) : (a?.profile?.[key] ?? null);

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmtN = (n) => n == null ? '—' : Number(n).toLocaleString('th-TH');
// หน่วย: pct = ร้อยละ · p100k = ต่อแสนรูป (ตัวหาร = พระสงฆ์ที่พบประวัติใน สปสช. ไม่ใช่ประชากรทั่วไป)
const isP100k = () => state.unit === 'p100k';
const unitWord = () => isP100k() ? 'ต่อแสนรูป' : '%';
const fmtNum = (v) => v == null ? '—' : isP100k()
  ? Math.round(v * 1000).toLocaleString('th-TH')
  : v.toFixed(v < 1 ? 2 : 1);
const fmtPct = (v) => v == null ? '—' : isP100k() ? `${fmtNum(v)} ต่อแสน` : `${fmtNum(v)}%`;
const fmtSigned = (d) => d == null ? '—' : `${d >= 0 ? '+' : '−'}${isP100k()
  ? Math.round(Math.abs(d) * 1000).toLocaleString('th-TH') : Math.abs(d).toFixed(1)}`;
const diffUnit = () => isP100k() ? 'ต่อแสน' : 'จุด';
const metricLabel = (m) => MULTI_LABEL[m] || `${PREV.disease_names[m] || m} (${m})`;
const ratio = (a, b) => (a == null || b == null || !b) ? null : a / b;
const fmtRatio = (r) => r == null ? '—' : `×${r.toFixed(2)}`;
const fmtDiff = (a, b) => (a == null || b == null) ? '—' : fmtSigned(a - b);

let state = { ...DEFAULTS };
let provs = null;         // [{province, region_id, sangha_id, …}]
let data = null;          // ผล /api/drill ล่าสุด
let loadToken = 0;
let sortKey = 'value', sortDir = -1;
let root = null;

/* ---------- state <-> URL ---------- */
function readState() {
  const qs = location.hash.split('?')[1] || '';
  const p = new URLSearchParams(qs);
  const s = { ...DEFAULTS };
  for (const k of Object.keys(DEFAULTS)) if (p.has(k)) s[k] = p.get(k);
  if (!['sangha', 'region'].includes(s.view)) s.view = DEFAULTS.view;
  if (!['national', s.view, 'province'].includes(s.level)) { s.level = 'national'; s.id = 'TH'; }
  if (!YEARS.includes(s.year)) s.year = DEFAULTS.year;
  if (!(s.status in STATUS_LABEL)) s.status = 'all';
  if (!(s.age in AGE_LABEL)) s.age = 'all';
  if (!(s.metric in MULTI_LABEL || s.metric in PREV.disease_names)) s.metric = DEFAULTS.metric;
  if (!['pct', 'p100k'].includes(s.unit)) s.unit = DEFAULTS.unit;
  if (s.level === 'province') s.status = 'all'; else s.focus = '';
  return s;
}
function writeState(push) {
  const p = new URLSearchParams();
  for (const k of Object.keys(DEFAULTS)) if (state[k] !== DEFAULTS[k]) p.set(k, state[k]);
  const h = '#drilldown' + (p.toString() ? `?${p}` : '');
  if (location.hash !== h) history[push ? 'pushState' : 'replaceState'](null, '', h);
}
function go(patch, push = false) {
  if (('level' in patch || 'id' in patch || 'view' in patch) && !('focus' in patch)) patch = { ...patch, focus: '' };
  state = { ...state, ...patch };
  if (state.level === 'province') state.status = 'all';
  writeState(push);
  load();
}

/* ---------- render ---------- */
export async function render(container) {
  root = container;
  state = readState();
  container.innerHTML = shell();
  bindControls();

  try {
    provs = await loadProvinces();
  } catch (e) {
    console.warn('[drilldown]', e);
    showUnavailable();
    return;
  }
  buildMap();
  const navH = document.querySelector('nav')?.offsetHeight || 0;
  root.querySelector('#dSticky').style.top = `${navH}px`;
  root.querySelector('#dPanel').style.scrollMarginTop = `${navH + 12}px`;
  root.querySelector('#dMetricBar').style.scrollMarginTop = `${navH + 70}px`;
  load();

  const onHash = () => {
    if (!location.hash.startsWith('#drilldown')) return;
    const next = readState();
    if (JSON.stringify(next) !== JSON.stringify(state)) { state = next; load(); }
  };
  window.addEventListener('hashchange', onHash);
  return () => { window.removeEventListener('hashchange', onHash); loadToken++; root = null; };
}

function shell() {
  return `
<header class="hero">
  <div class="hero-inner">
    <p class="eyebrow" style="color:var(--saffron-500);">Area Drill-down · ภาคสงฆ์ / เขตสุขภาพ → จังหวัด → อำเภอ</p>
    <h1>เจาะลึกพื้นที่:<br><span>จากทั้งประเทศ ลงถึงภาพรายอำเภอ</span></h1>
    <p>เลือกดูตามการปกครองคณะสงฆ์ (ภาคสงฆ์ 18 ภาค) หรือตามเขตสุขภาพ (13 เขต) แล้วคลิกลงไปทีละระดับจนถึงจังหวัด
      ซึ่งจะแสดงทุกอำเภอในจังหวัดนั้น ไม่ลงถึงระดับตำบลหรือวัด เพื่อป้องกันการระบุตัวบุคคล</p>
    <div class="badge-row">
      <span class="badge">ภาคสงฆ์ 18 ภาค (มหานิกาย)</span>
      <span class="badge">เขตสุขภาพ 13 เขต</span>
      <span class="badge">77 จังหวัด</span>
      <span class="badge">รายอำเภอ</span>
    </div>
  </div>
</header>

<section id="drill">
  <div class="card drill-panel" id="dPanel">
    <div class="drill-step">
      <div class="drill-step-n">1</div>
      <div class="drill-step-body">
        <div class="drill-step-t">เลือกพื้นที่</div>
        <div class="drill-field">
          <span class="drill-field-l">จัดกลุ่มจังหวัดตาม</span>
          <div class="drill-seg" id="dView">
            <button data-view="sangha">ภาคสงฆ์ <small>18 ภาค</small></button>
            <button data-view="region">เขตสุขภาพ <small>13 เขต</small></button>
          </div>
        </div>
        <div class="drill-cascade">
          <label class="drill-field"><span class="drill-field-l" id="dGroupL"></span><select id="dGroup"></select></label>
          <span class="drill-arrow" aria-hidden="true">›</span>
          <label class="drill-field"><span class="drill-field-l">จังหวัด</span><select id="dProv"></select></label>
          <span class="drill-arrow" aria-hidden="true">›</span>
          <label class="drill-field"><span class="drill-field-l">อำเภอ</span><select id="dAmp"></select></label>
        </div>
        <p class="drill-tip">เลือกจากช่องด้านบน หรือคลิกบนแผนที่และกราฟด้านล่างเพื่อเจาะลงทีละระดับ</p>
      </div>
    </div>

    <div class="drill-step">
      <div class="drill-step-n">2</div>
      <div class="drill-step-body">
        <div class="drill-step-t">ตัวกรองเพิ่มเติม <span class="drill-opt">(ไม่บังคับ)</span></div>
        <div class="drill-cascade">
          <div class="drill-field drill-field-unit"><span class="drill-field-l">หน่วย</span>
            <div class="drill-seg" id="dUnit">
              <button data-unit="pct">ร้อยละ <small>%</small></button>
              <button data-unit="p100k">ต่อแสนรูป</button>
            </div></div>
          <label class="drill-field"><span class="drill-field-l">ปี</span>
            <select id="dYear">${YEARS.map((y) => `<option value="${y}">พ.ศ. ${y}</option>`).join('')}</select></label>
          <label class="drill-field"><span class="drill-field-l">สถานะ</span>
            <select id="dStatus">${Object.entries(STATUS_LABEL).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select></label>
          <label class="drill-field"><span class="drill-field-l">ช่วงอายุ</span>
            <select id="dAge">${Object.entries(AGE_LABEL).map(([k, v]) => `<option value="${esc(k)}">${v}</option>`).join('')}</select></label>
          <button class="drill-reset" id="dReset">ล้างตัวกรอง</button>
        </div>
        <p class="drill-hint" id="dHint"></p>
      </div>
    </div>
  </div>

  <div class="drill-sticky" id="dSticky" aria-live="polite"></div>

  <div class="drill-crumbs" id="dCrumbs" role="navigation" aria-label="ระดับพื้นที่"></div>
  <p class="drill-also" id="dAlso"></p>

  <div class="stat-strip" id="dKpi"></div>

  <div class="card">
    <div class="drill-metricbar" id="dMetricBar">
      <span class="drill-field-l">แสดงบนแผนที่และกราฟ</span>
      <div class="drill-seg" id="dMulti">
        ${MULTI_KEYS.map((k) => `<button data-metric="${k}">${MULTI_LABEL[k].replace('ป่วยร่วม ', '')}</button>`).join('')}
      </div>
      <span class="drill-metric-other" id="dOther"></span>
    </div>
    <h3 class="drill-h3" id="dChildTitle"></h3>
    <div class="drill-layout">
      <div>
        <div class="map-svg-wrap"><svg id="dMap" viewBox="${MAP.viewBox}" role="img" aria-label="แผนที่"></svg></div>
        <div class="legend-scale"><div class="legend-bar"></div></div>
        <div class="legend-labels"><span id="dLegMin"></span><span id="dLegMax"></span></div>
        <p class="drill-mapnote" id="dMapNote"></p>
      </div>
      <div>
        <div class="drill-rank" id="dRank"></div>
      </div>
    </div>
  </div>

  <div class="card drill-card">
    <h3 class="drill-h3" id="dProfTitle"></h3>
    <p class="drill-sub">คลิกชื่อโรคเพื่อเปลี่ยนตัวชี้วัดของแผนที่และกราฟด้านบน</p>
    <div id="dProfile"></div>
  </div>

  <div class="card drill-card">
    <h3 class="drill-h3" id="dHeatTitle"></h3>
    <p class="drill-sub" id="dHeatSub"></p>
    <div class="drill-heatwrap"><table class="drill-heat" id="dHeat"></table></div>
    <div class="drill-heatlegend">
      <span><i style="background:rgba(79,107,88,.7)"></i>ต่ำกว่ามาก (≤×0.5)</span>
      <span><i style="background:rgba(79,107,88,.3)"></i>ต่ำกว่า</span>
      <span><i style="background:var(--card);border:1px solid var(--parchment-deep)"></i>ใกล้เคียง</span>
      <span><i style="background:rgba(138,42,46,.3)"></i>สูงกว่า</span>
      <span><i style="background:rgba(138,42,46,.7)"></i>สูงกว่ามาก (≥×2)</span>
      <span><i class="drill-hatch"></i>ข้อมูลน้อยเกินไป</span>
    </div>
  </div>

  <div class="card drill-card">
    <div class="drill-tablehead">
      <h3 class="drill-h3" id="dTableTitle"></h3>
      <button class="metric-chip" id="dCsv">ดาวน์โหลด CSV</button>
    </div>
    <div class="drill-tablewrap"><table class="data-table" id="dTable"></table></div>
  </div>

  <div class="card drill-card">
    <h3 class="drill-h3">หมายเหตุ</h3>
    <div class="caveat-note"><b>ภาคสงฆ์:</b> ใช้การแบ่งภาคของคณะสงฆ์<b>ฝ่ายมหานิกาย 18 ภาค</b> ตามกฎมหาเถรสมาคม ฉบับที่ 14 (พ.ศ. 2535)
      ทะเบียนพระภิกษุสามเณรที่ใช้ไม่มีข้อมูลนิกาย พระสงฆ์ฝ่ายธรรมยุตจึงถูกนับรวมในภาคมหานิกายของจังหวัดที่วัดตั้งอยู่
      ไม่ได้แยกตามการรวมเขตภาคของฝ่ายธรรมยุต (ซึ่งรวมบางภาคเข้าด้วยกัน เช่น ภาค 1-2-3, ภาค 12-13)</div>
    <div class="caveat-note"><b>ที่อยู่ที่ใช้จัดพื้นที่:</b> จังหวัดและอำเภอของ<b>วัดที่พำนักปัจจุบัน</b> ไม่ใช่วัดต้นสังกัด
      พระสงฆ์ที่ย้ายมาจำพรรษาจึงนับในพื้นที่ที่พำนักอยู่ ส่วนรูปที่ไม่มีข้อมูลวัดที่พำนัก (ราว 6%) นับรวมเฉพาะในยอดทั้งประเทศ</div>
    <div class="caveat-note"><b>การป้องกันการระบุตัวบุคคล:</b> ไม่แสดงข้อมูลระดับตำบลหรือวัด · กลุ่มที่น้อยกว่า 10 รูปถูกตัดทิ้ง และตัวเลขที่เหลือปัดเป็นพหุคูณของ 5
      · ระดับอำเภอไม่แยกสถานะ (พระภิกษุ/สามเณร) และไม่แสดงมรณภาพ · ถ้าจังหวัดใดมีอำเภอถูกตัดเพียงอำเภอเดียว จะตัดอำเภอที่เล็กที่สุดเพิ่มอีก 1 อำเภอ
      เพื่อไม่ให้คำนวณย้อนกลับจากยอดจังหวัดได้ · ช่องที่ถูกตัดแสดงเป็นลายขีดและข้อความ "ข้อมูลน้อยเกินไป"</div>
    <div class="caveat-note"><b>การอ่านค่า:</b> ค่าของระดับบนคำนวณจากข้อมูลเต็มก่อนตัด จึงไม่เท่ากับผลรวมของพื้นที่ย่อย
      · % และ "ต่อแสนรูป" คิดจากพระสงฆ์ที่พบประวัติในระบบบริการ สปสช. (ไม่ใช่ประชากรทั่วไปในพื้นที่) และเป็นการวินิจฉัยสะสม ไม่ใช่อุบัติการณ์รายปี
      · ต่อแสนรูป = ร้อยละ × 1,000 · พื้นที่ที่ตัวหารน้อยกว่า ${SMALL_N} รูป (มีเครื่องหมาย ⚠) ค่าแกว่งได้มาก ควรอ่านด้วยความระมัดระวัง</div>
  </div>
</section>`;
}

function showUnavailable() {
  const sec = root?.querySelector('#drill');
  if (sec) sec.innerHTML = `<div class="card"><div class="caveat-note"><b>หน้านี้ต้องใช้ข้อมูลจากฐานข้อมูล (D1)</b>
    ซึ่งยังไม่พร้อมใช้งานในขณะนี้ ลองรีเฟรชอีกครั้ง หรือดูข้อมูลรายจังหวัดได้ที่หน้า "สำรวจความชุก"</div></div>`;
}

const groupName = (gid) => state.view === 'sangha'
  ? `ภาคสงฆ์ ${gid}`
  : (provs.find((p) => String(p.region_id) === String(gid))?.region_name || `เขต ${gid}`);
const groupIds = () => [...new Set(provs.map((p) => String(state.view === 'sangha' ? p.sangha_id : p.region_id)))]
  .sort((a, b) => a - b);
const provsIn = (gid) => provs.filter((p) => groupOfProv(p.province) === String(gid))
  .map((p) => p.province).sort((a, b) => a.localeCompare(b, 'th'));
const currentGroup = () => state.level === 'national' ? '' : state.level === 'province' ? groupOfProv(state.id) : state.id;

function bindControls() {
  root.querySelectorAll('#dView [data-view]').forEach((b) => b.addEventListener('click', () => {
    if (b.dataset.view === state.view) return;
    // จังหวัดยังอยู่ที่เดิม แค่สลับระดับบน; ระดับภาค/เขต สลับกันไม่ได้ → กลับไปทั้งประเทศ
    const patch = { view: b.dataset.view };
    if (state.level !== 'province') Object.assign(patch, { level: 'national', id: 'TH' });
    go(patch, true);
  }));
  root.querySelector('#dGroup').addEventListener('change', (e) => {
    const v = e.target.value;
    go(v ? { level: state.view, id: v } : { level: 'national', id: 'TH' }, true);
  });
  root.querySelector('#dProv').addEventListener('change', (e) => {
    const v = e.target.value;
    if (v) return go({ level: 'province', id: v }, true);
    const g = currentGroup();
    go(g ? { level: state.view, id: g } : { level: 'national', id: 'TH' }, true);
  });
  root.querySelector('#dAmp').addEventListener('change', (e) => {
    go({ focus: e.target.value });
    if (e.target.value) root.querySelector('#dProfTitle').scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
  // เปลี่ยนหน่วยไม่ต้องโหลดข้อมูลใหม่ — แค่วาดใหม่
  root.querySelectorAll('#dUnit [data-unit]').forEach((b) => b.addEventListener('click', () => {
    if (b.dataset.unit === state.unit) return;
    state = { ...state, unit: b.dataset.unit };
    writeState(false);
    syncControls();
    if (data) renderAll();
  }));
  root.querySelector('#dYear').addEventListener('change', (e) => go({ year: e.target.value }));
  root.querySelector('#dStatus').addEventListener('change', (e) => go({ status: e.target.value }));
  root.querySelector('#dAge').addEventListener('change', (e) => go({ age: e.target.value }));
  root.querySelector('#dReset').addEventListener('click', () => go({ year: DEFAULTS.year, status: 'all', age: 'all' }));
  root.querySelector('#dCsv').addEventListener('click', downloadCsv);
  root.querySelectorAll('#dMulti [data-metric]').forEach((b) => b.addEventListener('click', () => go({ metric: b.dataset.metric })));
  root.querySelector('#dOther').addEventListener('click', (e) => { if (e.target.closest('button')) go({ metric: DEFAULTS.metric }); });
}

/* ตั้งค่าช่องเลือกให้ตรงกับ state (เรียกก่อนโหลดข้อมูล ให้หน้าตอบสนองทันที) */
function syncControls() {
  root.querySelectorAll('#dView [data-view]').forEach((b) => b.classList.toggle('active', b.dataset.view === state.view));
  root.querySelectorAll('#dUnit [data-unit]').forEach((b) => b.classList.toggle('active', b.dataset.unit === state.unit));
  root.querySelectorAll('#dMulti [data-metric]').forEach((b) => b.classList.toggle('active', b.dataset.metric === state.metric));
  // ถ้ากำลังดูโรคเฉพาะ (เลือกจาก heatmap/โปรไฟล์) แสดงชิปพร้อมปุ่มกลับไปป่วยร่วม
  root.querySelector('#dOther').innerHTML = state.metric in MULTI_LABEL ? ''
    : `<span class="drill-other-chip">${esc(metricLabel(state.metric))}<button title="กลับไปดูป่วยร่วม ≥2 โรค" aria-label="ล้างโรคที่เลือก">×</button></span>`;

  const g = currentGroup();
  const gSel = root.querySelector('#dGroup');
  root.querySelector('#dGroupL').textContent = state.view === 'sangha' ? 'ภาคสงฆ์' : 'เขตสุขภาพ';
  gSel.innerHTML = `<option value="">ทั้งประเทศ</option>` + groupIds().map((id) =>
    `<option value="${id}">${esc(groupName(id))} — ${esc(provsIn(id).join(', '))}</option>`).join('');
  gSel.value = g;

  const pSel = root.querySelector('#dProv');
  pSel.innerHTML = `<option value="">— ทุกจังหวัด —</option>` + (g
    ? provsIn(g).map((p) => `<option value="${esc(p)}">${esc(p)}</option>`).join('')
    : groupIds().map((id) => `<optgroup label="${esc(groupName(id))}">${provsIn(id).map((p) =>
        `<option value="${esc(p)}">${esc(p)}</option>`).join('')}</optgroup>`).join(''));
  pSel.value = state.level === 'province' ? state.id : '';

  const aSel = root.querySelector('#dAmp');
  if (state.level !== 'province') {
    aSel.innerHTML = `<option value="">เลือกจังหวัดก่อน</option>`;
    aSel.disabled = true;
  } else if (data?.level === 'province' && data.id === state.id) {
    aSel.disabled = false;
    aSel.innerHTML = `<option value="">— ทุกอำเภอ (ภาพรวมจังหวัด) —</option>` +
      [...data.children].sort((a, b) => a.name.localeCompare(b.name, 'th', { numeric: true }))
        .map((c) => `<option value="${esc(c.id)}">${esc(c.name)}</option>`).join('');
    aSel.value = state.focus;
  } else {
    aSel.innerHTML = `<option value="">กำลังโหลด…</option>`;
    aSel.disabled = true;
  }


  root.querySelector('#dYear').value = state.year;
  const sSel = root.querySelector('#dStatus');
  [...sSel.options].forEach((o) => { o.disabled = state.level === 'province' && o.value !== 'all'; });
  sSel.value = state.status;
  root.querySelector('#dAge').value = state.age;
  root.querySelector('#dReset').hidden = state.year === DEFAULTS.year && state.status === 'all' && state.age === 'all';
  root.querySelector('#dHint').textContent = state.level === 'province'
    ? 'ระดับอำเภอแสดงเฉพาะสถานะ "ทั้งหมด" เพื่อป้องกันการระบุตัวบุคคล'
    : '';
}

/* แถบสรุปที่ติดด้านบนขณะเลื่อนหน้า: กำลังดูอะไรอยู่ + ปุ่มกลับไปแก้ */
function renderSticky() {
  const el = root.querySelector('#dSticky');
  const focus = state.focus ? data.children.find((c) => c.id === state.focus) : null;
  const path = data.crumbs.map((c) => c.name).concat(focus ? [`อำเภอ${focus.name}`] : []);
  const filt = [`พ.ศ. ${data.year}`, isP100k() ? 'ต่อแสนรูป' : '', state.status !== 'all' ? STATUS_LABEL[state.status] : '', state.age !== 'all' ? AGE_LABEL[state.age] : '']
    .filter(Boolean).join(' · ');
  el.innerHTML = `<span class="ds-l">กำลังดู</span>
    <span class="ds-path">${path.map(esc).join(' › ')}</span>
    <button class="ds-metric" id="dStickyMetric" title="เปลี่ยนตัวชี้วัด">${esc(metricLabel(state.metric))} ▾</button>
    <span class="ds-filt">${esc(filt)}</span>
    <button class="ds-edit" id="dEdit">เปลี่ยนพื้นที่ ▴</button>`;
  el.querySelector('#dStickyMetric').addEventListener('click', () =>
    root.querySelector('#dMetricBar').scrollIntoView({ behavior: 'smooth', block: 'start' }));
  el.querySelector('#dEdit').addEventListener('click', () =>
    root.querySelector('#dPanel').scrollIntoView({ behavior: 'smooth', block: 'start' }));
}

async function load() {
  if (!root) return;
  syncControls();
  const token = ++loadToken;
  root.querySelector('#drill').classList.add('drill-loading');
  let d;
  try {
    d = await loadDrill({
      view: state.view, level: state.level, id: state.id, year: state.year,
      status: state.status, age_band: state.age, metric: state.metric
    });
  } catch (e) {
    console.warn('[drilldown]', e);
    if (token === loadToken) showUnavailable();
    return;
  }
  if (token !== loadToken || !root) return;
  root.querySelector('#drill').classList.remove('drill-loading');
  data = d;
  syncControls();
  renderAll();
}

function renderAll() {
  renderSticky();
  renderCrumbs();
  renderKpi();
  renderMap();
  renderRank();
  renderProfile();
  renderHeat();
  renderTable();
}

/* ---------- breadcrumb ---------- */
function renderCrumbs() {
  const el = root.querySelector('#dCrumbs');
  el.innerHTML = data.crumbs.map((c, i) => {
    const last = i === data.crumbs.length - 1;
    return last
      ? `<span class="drill-crumb current">${esc(c.name)}</span>`
      : `<button class="drill-crumb" data-i="${i}">${esc(c.name)}</button><span class="drill-sep">›</span>`;
  }).join('');
  el.querySelectorAll('button[data-i]').forEach((b) => b.addEventListener('click', () => {
    const c = data.crumbs[+b.dataset.i];
    go({ level: c.level, id: c.id }, true);
  }));

  const also = root.querySelector('#dAlso');
  if (data.also_in) {
    const other = state.view === 'sangha' ? data.also_in.region : data.also_in.sangha;
    const otherView = state.view === 'sangha' ? 'region' : 'sangha';
    also.innerHTML = `จังหวัดนี้อยู่ใน <b>${esc(data.also_in.sangha.name)}</b> และ <b>${esc(data.also_in.region.name)}</b> · ` +
      `<button class="drill-link" id="dSwap">ดูเทียบกับ${esc(other.name)}แทน</button>`;
    also.querySelector('#dSwap').addEventListener('click', () => go({ view: otherView }, true));
  } else {
    also.innerHTML = '';
  }
}

/* ---------- KPI ---------- */
function renderKpi() {
  const s = data.self, p = data.parent;
  const hisoPct = s.n && s.n_hiso != null ? (s.n_hiso / s.n) * 100 : null;
  const r = ratio(s.value, p?.value);
  const box = (n, l, sub = '') => `<div class="stat-box"><div class="n">${n}</div><div class="l">${l}</div>${sub ? `<div class="drill-kpi-sub">${sub}</div>` : ''}</div>`;
  const filt = [state.status !== 'all' ? STATUS_LABEL[state.status] : '', state.age !== 'all' ? AGE_LABEL[state.age] : ''].filter(Boolean).join(' · ');
  root.querySelector('#dKpi').innerHTML =
    box(fmtN(s.n), `พระสงฆ์ (รูป)${filt ? ` · ${esc(filt)}` : ''}`, `${esc(s.name)} · พ.ศ. ${data.year}`) +
    box(hisoPct == null ? '—' : `${hisoPct.toFixed(1)}%`, 'พบประวัติในระบบ สปสช.', `${fmtN(s.n_hiso)} รูป (ตัวหารของอัตรา)`) +
    box(s.value == null ? '—' : fmtPct(s.value), esc(metricLabel(state.metric)),
      data.prev_year ? `พ.ศ. ${data.prev_year}: ${fmtPct(s.value_prev)} (${fmtDiff(s.value, s.value_prev)} ${diffUnit()})` : '') +
    box(p ? fmtRatio(r) : '—', p ? `เทียบ${esc(p.name)}` : 'ระดับบนสุด',
      p ? `${esc(p.name)}: ${fmtPct(p.value)}` : 'ทั้งประเทศ');
}

/* ---------- map ---------- */
function buildMap() {
  const svg = root.querySelector('#dMap');
  const ns = 'http://www.w3.org/2000/svg';
  svg.innerHTML = `<defs><pattern id="dHatch" width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
    <rect width="5" height="5" fill="#F1ECE2"/><line x1="0" y1="0" x2="0" y2="5" stroke="#B9AE9C" stroke-width="1.6"/></pattern></defs><g id="dMapG"></g>`;
  const g = svg.querySelector('#dMapG');
  for (const [name, pd] of Object.entries(MAP.provinces)) {
    const path = document.createElementNS(ns, 'path');
    path.setAttribute('d', pd.d);
    path.setAttribute('class', 'map-province');
    path.dataset.prov = name;
    path.appendChild(document.createElementNS(ns, 'title'));
    path.addEventListener('click', () => onMapClick(name));
    g.appendChild(path);
  }
}

const provRec = (name) => provs.find((p) => p.province === name);
const groupOfProv = (name) => { const p = provRec(name); return p ? String(state.view === 'sangha' ? p.sangha_id : p.region_id) : null; };

function onMapClick(name) {
  if (!data) return;
  // แผนที่แสดงเฉพาะระดับประเทศและภาค/เขต
  if (data.level !== 'national' && groupOfProv(name) === data.id) go({ level: 'province', id: name }, true);
  else go({ level: state.view, id: groupOfProv(name) }, true);
}

function renderMap() {
  const lvl = data.level;
  // ระดับจังหวัด: ยังไม่มีแผนที่รายอำเภอ (ระยะ 2) → ซ่อนแผนที่ ให้กราฟจัดอันดับอำเภอเต็มความกว้าง
  const noMap = lvl === 'province';
  root.querySelector('.drill-layout').classList.toggle('no-map', noMap);
  if (noMap) return;
  const svg = root.querySelector('#dMap');
  const paths = [...svg.querySelectorAll('path[data-prov]')];
  const groupId = lvl === 'national' ? null : data.id;
  const vals = data.children.map((c) => c.value).filter((v) => v != null);
  const vmin = vals.length ? Math.min(...vals) : 0, vmax = vals.length ? Math.max(...vals) : 0;
  const childBy = Object.fromEntries(data.children.map((c) => [c.id, c]));
  const focus = [];

  for (const path of paths) {
    const name = path.dataset.prov;
    const gid = groupOfProv(name);
    let fill, title, op = 1;
    if (lvl === 'national') {
      const c = childBy[gid];
      fill = c?.value != null ? colorFor(c.value, vmin, vmax) : 'url(#dHatch)';
      title = `${c?.name ?? ''} (${name}): ${c?.value != null ? fmtPct(c.value) : 'ข้อมูลน้อยเกินไป'} — คลิกเพื่อเจาะลง`;
    } else if (gid === groupId) {
      const c = childBy[name];
      fill = c?.value != null ? colorFor(c.value, vmin, vmax) : 'url(#dHatch)';
      title = `${name}: ${c?.value != null ? fmtPct(c.value) : 'ข้อมูลน้อยเกินไป'} — คลิกเพื่อดูรายอำเภอ`;
      focus.push(path);
    } else {
      fill = '#EFEAE0'; op = 0.55;
      title = `${name} — คลิกเพื่อไปยังพื้นที่นี้`;
    }
    path.setAttribute('fill', fill);
    path.style.opacity = op;
    path.querySelector('title').textContent = title;
  }

  // ซูมเข้าพื้นที่ที่สนใจ
  if (focus.length) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const p of focus) {
      const b = p.getBBox();
      x0 = Math.min(x0, b.x); y0 = Math.min(y0, b.y); x1 = Math.max(x1, b.x + b.width); y1 = Math.max(y1, b.y + b.height);
    }
    const pad = Math.max(x1 - x0, y1 - y0) * 0.12 + 4;
    svg.setAttribute('viewBox', `${x0 - pad} ${y0 - pad} ${x1 - x0 + 2 * pad} ${y1 - y0 + 2 * pad}`);
  } else {
    svg.setAttribute('viewBox', MAP.viewBox);
  }

  const showLegend = vals.length > 0;
  root.querySelector('.drill-layout .legend-scale').style.visibility = showLegend ? 'visible' : 'hidden';
  root.querySelector('#dLegMin').textContent = showLegend ? `น้อยสุด (${fmtPct(vmin)})` : '';
  root.querySelector('#dLegMax').textContent = showLegend ? `มากสุด (${fmtPct(vmax)})` : '';
  root.querySelector('#dMapNote').innerHTML = lvl === 'national'
      ? `แต่ละจังหวัดระบายสีตามค่าของ${state.view === 'sangha' ? 'ภาคสงฆ์' : 'เขตสุขภาพ'}ที่สังกัด · คลิกเพื่อเจาะลง`
      : 'ลายขีด = ข้อมูลน้อยเกินไป · คลิกจังหวัดเพื่อดูรายอำเภอ';
}

/* คลิกพื้นที่ย่อย: ระดับภาค/เขต/ประเทศ = เจาะลง · ระดับจังหวัด = เลือกอำเภอเพื่อดูโปรไฟล์โรค */
function onChild(id, scrollTo = true) {
  if (data.level === 'province') {
    go({ focus: state.focus === id ? '' : id });
    if (scrollTo && state.focus) root.querySelector('#dProfTitle').scrollIntoView({ behavior: 'smooth', block: 'start' });
  } else {
    go({ level: data.child_level === 'province' ? 'province' : state.view, id }, true);
  }
}

/* ---------- ranking bars ---------- */
function renderRank() {
  const childWord = LEVEL_CHILD[data.level] || (state.view === 'sangha' ? 'ภาคสงฆ์' : 'เขตสุขภาพ');
  root.querySelector('#dChildTitle').innerHTML =
    `${esc(metricLabel(state.metric))} ราย${childWord} — ${esc(data.self.name)} <span class="drill-yr">พ.ศ. ${data.year}</span>`;

  const kids = [...data.children];
  const shown = kids.filter((c) => c.value != null).sort((a, b) => b.value - a.value);
  const hidden = kids.filter((c) => c.value == null);
  const max = Math.max(...shown.map((c) => c.value), data.self.value ?? 0, 0.01);
  const ref = data.self.value;
  const canDrill = true;

  const rows = shown.map((c) => {
    const small = c.den != null && c.den < SMALL_N;
    return `<div class="drill-bar-row${small ? ' small' : ''}${canDrill ? ' clickable' : ''}${c.id === state.focus ? ' focus' : ''}" data-id="${esc(c.id)}"
        title="${esc(c.name)}: ${fmtPct(c.value)} จาก ${fmtN(c.den)} รูป${small ? ' (ตัวหารน้อย ค่าแกว่งได้มาก)' : ''}">
      <div class="pname">${esc(c.name)} <span class="drill-n">(n=${fmtN(c.den)})</span></div>
      <div class="ptrack">
        <div class="pfill" style="width:${Math.max(2, (c.value / max) * 100)}%;"></div>
        ${ref != null ? `<div class="drill-ref" style="left:${(ref / max) * 100}%;"></div>` : ''}
      </div>
      <div class="pval">${fmtPct(c.value)}${small ? ' ⚠' : ''}</div>
    </div>`;
  }).join('');
  const hid = hidden.length
    ? `<div class="drill-hidden"><span class="drill-hatch"></span>ข้อมูลน้อยเกินไป ${hidden.length} ${childWord}:
        ${hidden.map((c) => esc(c.name)).join(', ')}</div>`
    : '';
  const legend = ref != null
    ? `<div class="drill-reflegend"><span class="drill-ref-key"></span> เส้นตั้ง = ค่าของ${esc(data.self.name)} (${fmtPct(ref)})</div>`
    : '';
  const el = root.querySelector('#dRank');
  el.innerHTML = legend + (rows || '<p class="drill-sub">ไม่มีพื้นที่ที่มีข้อมูลเพียงพอสำหรับตัวกรองนี้</p>') + hid;
  el.querySelectorAll('.drill-bar-row').forEach((r) => r.addEventListener('click', () => onChild(r.dataset.id)));
  if (data.level === 'province') {
    el.insertAdjacentHTML('beforeend', '<p class="drill-sub">คลิกอำเภอเพื่อดูโปรไฟล์ 30 โรคของอำเภอนั้น</p>');
  }
}

/* ---------- disease profile ---------- */
function renderProfile() {
  const focus = state.focus ? data.children.find((c) => c.id === state.focus) : null;
  // ถ้าเลือกอำเภอ: อำเภอนั้น vs จังหวัด · ไม่เลือก: พื้นที่นี้ vs ระดับบน
  const meArea = focus || data.self;
  const me = meArea.name;
  const ref = focus ? data.self : data.parent;
  const selfProf = Object.fromEntries(data.profile.map((p) => [p.icd, p.self]));
  const parProf = Object.fromEntries(data.profile.map((p) => [p.icd, p.parent]));
  const mine = (k) => focus ? valOf(focus, k) : valOf(data.self, k, selfProf);
  const theirs = (k) => focus ? valOf(data.self, k, selfProf) : valOf(data.parent, k, parProf);

  root.querySelector('#dProfTitle').innerHTML = (ref
    ? `ภาพรวมสุขภาพของ${focus ? 'อำเภอ' : ''}${esc(me)} เทียบกับ${esc(ref.name)}`
    : `ภาพรวมสุขภาพ — ${esc(me)}`) +
    (focus ? ` <button class="drill-link drill-unfocus" id="dUnfocus">× กลับไปดูทั้งจังหวัด</button>` : '');

  const multiRows = MULTI_KEYS.map((k) => ({ key: k, label: MULTI_LABEL[k], code: '', self: mine(k), parent: theirs(k) }));
  const disRows = CODES_ORDERED.map((c) => ({ key: c, label: PREV.disease_names[c], code: c, self: mine(c), parent: theirs(c) }))
    .sort((a, b) => (b.self ?? -1) - (a.self ?? -1));
  const block = (rows) => {
    const max = Math.max(...rows.map((r) => Math.max(r.self ?? 0, r.parent ?? 0)), 0.01);
    return `<div class="drill-prof">` + rows.map((r) => {
      const rt = ratio(r.self, r.parent);
      const cls = rt == null ? '' : rt >= 1.2 ? 'hi' : rt <= 0.8 ? 'lo' : '';
      return `<button class="drill-prof-row${r.key === state.metric ? ' active' : ''}" data-icd="${esc(r.key)}">
        <span class="dp-name">${esc(r.label)}${r.code ? ` <span class="drill-n">${esc(r.code)}</span>` : ''}</span>
        <span class="dp-track">
          ${r.self != null ? `<span class="dp-fill" style="width:${(r.self / max) * 100}%"></span>` : ''}
          ${r.parent != null ? `<span class="dp-ref" style="left:${(r.parent / max) * 100}%"></span>` : ''}
        </span>
        <span class="dp-val">${r.self == null ? 'ข้อมูลน้อยเกินไป' : fmtPct(r.self)}</span>
        ${ref ? `<span class="dp-ratio ${cls}">${fmtRatio(rt)}</span>` : ''}
      </button>`;
    }).join('') + `</div>`;
  };
  const small = focus && focus.n_hiso != null && focus.n_hiso < SMALL_N;
  root.querySelector('#dProfile').innerHTML =
    (focus ? `<p class="drill-sub">อำเภอ${esc(focus.name)}: พระสงฆ์ ${fmtN(focus.n)} รูป · พบใน สปสช. ${fmtN(focus.n_hiso)} รูป${small ? ' · ⚠ ตัวหารน้อย ค่าแกว่งได้มาก' : ''} · ค่าที่พบน้อยกว่า 10 รูปแสดงเป็น "ข้อมูลน้อยเกินไป"</p>` : '') +
    `<h4 class="drill-h4">ป่วยร่วมหลายโรค</h4>${block(multiRows)}` +
    `<h4 class="drill-h4">30 โรค <span class="drill-n">เรียงจากพบมากไปน้อย</span></h4>${block(disRows)}` +
    (ref ? `<p class="drill-sub">แท่ง = ${esc(me)} · เส้นตั้ง = ${esc(ref.name)} · ×1.20 ขึ้นไปเป็นสีแดง, ×0.80 ลงมาเป็นสีเขียว · คลิกรายการเพื่อดูเรื่องนั้นบนแผนที่ด้านบน</p>` : '');
  root.querySelectorAll('#dProfile [data-icd]').forEach((b) => b.addEventListener('click', () => {
    go({ metric: b.dataset.icd });
    root.querySelector('#dMetricBar').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }));
  root.querySelector('#dUnfocus')?.addEventListener('click', () => go({ focus: '' }));
}

/* ---------- heatmap: พื้นที่ย่อย × 30 โรค ---------- */
function heatBg(r) {
  if (r == null) return '';
  const t = Math.max(-1, Math.min(1, Math.log2(r)));     // ×0.5 → -1, ×2 → +1
  if (Math.abs(t) < 0.12) return '';
  const a = (0.15 + Math.abs(t) * 0.6).toFixed(2);
  return t > 0 ? `background:rgba(138,42,46,${a})` : `background:rgba(79,107,88,${a})`;
}
function renderHeat() {
  const childWord = LEVEL_CHILD[data.level] || (state.view === 'sangha' ? 'ภาคสงฆ์' : 'เขตสุขภาพ');
  root.querySelector('#dHeatTitle').textContent = `ป่วยร่วมและ 30 โรค ราย${childWord} — ${data.self.name}`;
  root.querySelector('#dHeatSub').textContent =
    `ตัวเลข = ${isP100k() ? 'จำนวนต่อแสนรูป' : '% ที่พบ'} · สี = เทียบกับค่าของ${data.self.name}ในเรื่องเดียวกัน · ` +
    `คลิกหัวคอลัมน์เพื่อดูเรื่องนั้นบนแผนที่ · คลิกชื่อ${childWord}เพื่อ${data.level === 'province' ? 'ดูโปรไฟล์โรค' : 'เจาะลง'}`;
  const selfP = Object.fromEntries(data.profile.map((p) => [p.icd, p.self]));
  const kids = [...data.children].sort((a, b) => a.name.localeCompare(b.name, 'th', { numeric: true }));
  // แสดงครบทุกโรคเสมอ — โรคที่ทุกพื้นที่ย่อยถูกตัด (มักเป็นโรคพบน้อยในระดับอำเภอ) แสดงหัวคอลัมน์สีจาง
  const hasData = (c) => kids.some((k) => valOf(k, c) != null);
  const groups = [['ป่วยร่วมหลายโรค', MULTI_KEYS], ...CODES_BY_GROUP];
  const codes = groups.flatMap(([, cs]) => cs);
  const empty = codes.filter((c) => !hasData(c));
  if (empty.length) {
    root.querySelector('#dHeatSub').textContent += ` · ${empty.length} รายการ (หัวคอลัมน์สีจาง) มีข้อมูลน้อยเกินไปในทุก${childWord} ` +
      `ดูค่าได้ที่ระดับ${data.self.name}ในแถวแรก`;
  }
  const groupHead = `<tr><th class="dh-corner"></th>${groups.map(([g, cs]) => `<th class="dh-group" colspan="${cs.length}">${esc(g)}</th>`).join('')}</tr>`;
  const codeHead = `<tr><th class="dh-corner">${esc(childWord)}</th>${codes.map((c) =>
    `<th class="dh-code${c === state.metric ? ' active' : ''}${c in MULTI_LABEL ? ' multi' : ''}${hasData(c) ? '' : ' empty'}" data-icd="${esc(c)}" title="${esc(metricLabel(c))}${hasData(c) ? '' : ` — ข้อมูลน้อยเกินไปในทุก${esc(childWord)}`}"><span>${esc(shortMetric(c))}</span></th>`).join('')}</tr>`;
  const refRow = `<tr class="dh-ref"><th class="dh-name">${esc(data.self.name)}</th>${codes.map((c) =>
    `<td class="${c === state.metric ? 'active' : ''}">${valOf(data.self, c, selfP) == null ? '—' : isP100k() ? fmtNum(valOf(data.self, c, selfP)) : fmtPct(valOf(data.self, c, selfP))}</td>`).join('')}</tr>`;
  const body = kids.map((k) => `<tr${k.id === state.focus ? ' class="focus"' : ''}>
    <th class="dh-name" data-id="${esc(k.id)}">${esc(k.name)}${k.n_hiso != null && k.n_hiso < SMALL_N ? ' ⚠' : ''}</th>
    ${codes.map((c) => {
      const v = valOf(k, c);
      const act = c === state.metric ? ' active' : '';
      if (v == null) return `<td class="dh-supp${act}" title="${esc(k.name)} · ${esc(shortMetric(c))}: ข้อมูลน้อยเกินไป"></td>`;
      const r = ratio(v, valOf(data.self, c, selfP));
      return `<td class="${act.trim()}" style="${heatBg(r)}" title="${esc(k.name)} · ${esc(shortMetric(c))}: ${fmtPct(v)} (${fmtRatio(r)} เทียบ${esc(data.self.name)})">${isP100k() ? fmtNum(v) : v < 10 ? v.toFixed(1) : Math.round(v)}</td>`;
    }).join('')}</tr>`).join('');
  const t = root.querySelector('#dHeat');
  t.classList.toggle('p100k', isP100k());
  t.innerHTML = `<thead>${groupHead}${codeHead}</thead><tbody>${refRow}${body}</tbody>`;
  t.querySelectorAll('th.dh-code').forEach((th) => th.addEventListener('click', () => {
    go({ metric: th.dataset.icd });
    root.querySelector('#dMetricBar').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }));
  t.querySelectorAll('th.dh-name[data-id]').forEach((th) => th.addEventListener('click', () => onChild(th.dataset.id)));
}

/* ---------- table ---------- */
// คอลัมน์: ป่วยร่วม ≥2..≥5 เสมอ (ภาพรวม) + เรื่องที่แสดงบนแผนที่ (เทียบระดับบน / ปีก่อน)
function tableCols() {
  const m = state.metric, ms = shortMetric(m);
  const u = unitWord();
  const cols = [
    { key: 'name', label: LEVEL_CHILD[data.level] || (state.view === 'sangha' ? 'ภาคสงฆ์' : 'เขตสุขภาพ'), num: false },
    { key: 'n', label: 'พระสงฆ์ (รูป)', num: true, fmt: fmtN, csv: (v) => v },
    { key: 'n_hiso', label: 'ตัวหาร (สปสช.)', num: true, fmt: fmtN, csv: (v) => v },
    ...MULTI_KEYS.map((k) => ({ key: k, label: `${MULTI_LABEL[k]} (${u})`, num: true, fmt: fmtNum, rate: true }))
  ];
  if (!(m in MULTI_LABEL)) cols.push({ key: 'value', label: `${ms} (${u})`, num: true, fmt: fmtNum, rate: true });
  cols.push(
    { key: 'ratio', label: `${ms}: เทียบ${data.self.name}`, num: true, fmt: fmtRatio, csv: (v) => v == null ? '' : v.toFixed(3) },
    { key: 'value_prev', label: `${ms}: พ.ศ. ${data.prev_year ?? '—'} (${u})`, num: true, fmt: fmtNum, rate: true },
    { key: 'diff', label: `${ms}: เปลี่ยน (${isP100k() ? 'ต่อแสนรูป' : 'จุด %'})`, num: true, fmt: fmtSigned, rate: true }
  );
  return cols;
}
function tableRows() {
  return data.children.map((c) => ({
    ...c,
    ...Object.fromEntries(MULTI_KEYS.map((k) => [k, c.multi?.[k] ?? null])),
    ratio: ratio(c.value, data.self.value),
    diff: c.value != null && c.value_prev != null ? c.value - c.value_prev : null
  }));
}
function renderTable() {
  const COLS = tableCols();
  if (!COLS.some((c) => c.key === sortKey)) { sortKey = state.metric in MULTI_LABEL ? state.metric : 'value'; sortDir = -1; }
  root.querySelector('#dTableTitle').textContent = `ตารางราย${COLS[0].label} — ${data.self.name}`;
  const rows = tableRows().sort((a, b) => {
    const x = a[sortKey], y = b[sortKey];
    if (x == null && y == null) return 0;
    if (x == null) return 1;
    if (y == null) return -1;
    return (typeof x === 'string' ? x.localeCompare(y, 'th') : x - y) * sortDir;
  });
  const head = `<thead><tr>${COLS.map((c) => `<th class="drill-th${c.num ? ' num' : ''}" data-k="${c.key}">${esc(c.label)}${sortKey === c.key ? (sortDir > 0 ? ' ▲' : ' ▼') : ''}</th>`).join('')}</tr></thead>`;
  const body = rows.map((r) => `<tr class="drill-tr${r.n_hiso == null ? ' drill-supp' : ''}${r.id === state.focus ? ' focus' : ''}" data-id="${esc(r.id)}">${COLS.map((c) => {
    if (c.key === 'name') return `<td>${esc(r.name)}${r.n_hiso != null && r.n_hiso < SMALL_N ? ' ⚠' : ''}</td>`;
    if (c.rate && r[c.key] == null && c.key !== 'diff' && c.key !== 'value_prev') return `<td class="num drill-na" title="ข้อมูลน้อยเกินไป">·</td>`;
    return `<td class="num">${c.fmt(r[c.key])}</td>`;
  }).join('')}</tr>`).join('');
  const t = root.querySelector('#dTable');
  t.innerHTML = head + `<tbody>${body}</tbody>`;
  t.querySelectorAll('th[data-k]').forEach((th) => th.addEventListener('click', () => {
    const k = th.dataset.k;
    if (sortKey === k) sortDir = -sortDir; else { sortKey = k; sortDir = k === 'name' ? 1 : -1; }
    renderTable();
  }));
  t.querySelectorAll('tr.drill-tr').forEach((tr) => tr.addEventListener('click', () => onChild(tr.dataset.id)));
}

function downloadCsv() {
  if (!data) return;
  const cell = (v) => { const s = String(v ?? ''); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const meta = [`# ${data.self.name} · หน่วย ${unitWord()} · พ.ศ. ${data.year} · สถานะ ${STATUS_LABEL[state.status]} · ${AGE_LABEL[state.age]}`,
    '# ตัวเลขปัดเป็นพหุคูณของ 5; ช่องว่าง = ข้อมูลน้อยเกินไป (ถูกตัดเพื่อป้องกันการระบุตัวบุคคล)'];
  const COLS = tableCols();
  const u = (v) => v == null ? '' : isP100k() ? Math.round(v * 1000) : v.toFixed(2);
  const lines = [COLS.map((c) => cell(c.label)).join(',')];
  for (const r of tableRows()) {
    lines.push(COLS.map((c) => cell(c.key === 'name' ? r.name : c.rate ? u(r[c.key]) : c.csv(r[c.key]))).join(','));
  }
  const blob = new Blob(['﻿' + meta.join('\n') + '\n' + lines.join('\n')], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `drilldown_${data.self.name}_${state.metric}_${data.year}.csv`.replace(/\s+/g, '_');
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
