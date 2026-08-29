/**
 * v3 estimate.js 對拍腳本
 * 對應 generate_v3_master.py §7.2 的 10 個範例
 *
 * 跑法：node test_estimate.js
 */
const fs = require('fs');
const path = require('path');

const params = JSON.parse(
  fs.readFileSync(path.join(__dirname, 'params.json'), 'utf-8')
);
const { estimate } = require('./estimate.js');

const cases = [
  {
    name: '1. 台北客變新成屋',
    inputs: {
      caseType: 'new_house', age: 1, ping: 18, county: '台北',
      conditions: [], style: 'simple',
      rooms: 2, hasKitchen: false,
      bathroomsRenovate: 0, bathroomsNew: 0,
      regularWindows: 0, balconyWindows: 0,
      largeEquipment: [], smartHome: 'none'
    },
    // baseline updated 2026-05-25: tpe 加成 +20→+15
    expected: { unitPrice: 5.47, mainBody: 98.5, aircon: 13.5, engineeringSubtotal: 112,
                designFee: 10.8, total: 141, range: [134, 148], confLabel: '🟢 高' }
  },
  {
    name: '2. 新北中古大樓翻新',
    inputs: {
      caseType: 'midage', age: 18, ping: 28, county: '新北',
      conditions: [], style: 'local',
      rooms: 3, hasKitchen: true,
      bathroomsRenovate: 2, bathroomsNew: 0,
      regularWindows: 0, balconyWindows: 0,
      largeEquipment: ['water_filter'], smartHome: 'none'
    },
    // baseline updated 2026-05-25: tpe 加成 +20→+15（新北）
    expected: { unitPrice: 8.33, total: 396, range: [356, 416], confLabel: '🟡 中' }
  },
  {
    name: '3. 台北老公寓重整',
    inputs: {
      caseType: 'old_house', age: 42, ping: 25, county: '台北',
      conditions: ['leak', 'partial_demolish'], style: 'refined',
      rooms: 2, hasKitchen: true,
      bathroomsRenovate: 1, bathroomsNew: 0,
      regularWindows: 6, balconyWindows: 0,
      largeEquipment: ['hrv', 'water_filter', 'dehumidifier'], smartHome: 'basic'
    },
    // baseline updated 2026-05-25: tpe 加成 +20→+15
    expected: { unitPrice: 13.11, total: 519, range: [415, 597], confLabel: '🔴 低' }
  },
  {
    name: '4. 新竹預售客變',
    inputs: {
      caseType: 'new_house', age: 0, ping: 32, county: '新竹',
      conditions: [], style: 'local',
      rooms: 3, hasKitchen: false,
      bathroomsRenovate: 0, bathroomsNew: 0,
      regularWindows: 0, balconyWindows: 0,
      largeEquipment: [], smartHome: 'none'
    },
    expected: { unitPrice: 7.08, total: 298, range: [283, 313], confLabel: '🟢 高' }
  },
  {
    name: '5. 台中中古漏水',
    inputs: {
      caseType: 'midage', age: 22, ping: 30, county: '台中',
      conditions: ['leak'], style: 'simple',
      rooms: 3, hasKitchen: true,
      bathroomsRenovate: 2, bathroomsNew: 0,
      regularWindows: 0, balconyWindows: 0,
      largeEquipment: ['water_filter'], smartHome: 'none'
    },
    expected: { unitPrice: 6.05, total: 335, range: [318, 352], confLabel: '🟢 高' }
  },
  {
    name: '6. 高雄老屋打隔',
    inputs: {
      caseType: 'old_house', age: 30, ping: 30, county: '高雄',
      conditions: ['leak', 'partial_demolish'], style: 'local',
      rooms: 3, hasKitchen: true,
      bathroomsRenovate: 2, bathroomsNew: 0,
      regularWindows: 0, balconyWindows: 0,
      largeEquipment: [], smartHome: 'none'
    },
    expected: { unitPrice: 10.27, total: 474, range: [403, 521], confLabel: '🟠 中低' }
  },
  {
    name: '7. 台南透天老屋全翻',
    inputs: {
      caseType: 'townhouse_old', age: 38, ping: 55, county: '台南',
      conditions: ['full_demolish', 'structural'], style: 'refined',
      rooms: 4, floors: 3, hasKitchen: true,
      bathroomsRenovate: 3, bathroomsNew: 0,
      regularWindows: 7, balconyWindows: 2,
      largeEquipment: ['water_filter', 'water_softener', 'heat_pump', 'solar'],
      smartHome: 'mid'
    },
    // baseline updated 2026-05-25: smart_home mid 透天 60→47
    expected: { unitPrice: 12.66, total: 1108, range: [886, 1274], confLabel: '🔴 低' }
  },
  {
    name: '8. 屏東透天老屋',
    inputs: {
      caseType: 'townhouse_old', age: 28, ping: 50, county: '屏東',
      conditions: ['leak', 'partial_demolish'], style: 'local',
      rooms: 4, floors: 2, hasKitchen: true,
      bathroomsRenovate: 3, bathroomsNew: 0,
      regularWindows: 6, balconyWindows: 1,
      largeEquipment: ['water_filter'], smartHome: 'none'
    },
    expected: { unitPrice: 10.65, total: 800, range: [640, 920], confLabel: '🔴 低' }
  },
  {
    name: '9. 澎湖老屋（套雙北）',
    inputs: {
      caseType: 'old_house', age: 25, ping: 28, county: '澎湖',
      conditions: ['leak'], style: 'simple',
      rooms: 3, hasKitchen: true,
      bathroomsRenovate: 2, bathroomsNew: 0,
      regularWindows: 4, balconyWindows: 0,
      largeEquipment: [], smartHome: 'none'
    },
    expected: { unitPrice: 8.38, total: 394, range: [355, 414], confLabel: '🟡 中' }
  },
  {
    name: '10. 桃園老公寓漏水',
    inputs: {
      caseType: 'old_house', age: 40, ping: 22, county: '桃園',
      conditions: ['leak'], style: 'local',
      rooms: 2, hasKitchen: true,
      bathroomsRenovate: 1, bathroomsNew: 0,
      regularWindows: 4, balconyWindows: 0,
      largeEquipment: ['water_filter'], smartHome: 'none'
    },
    expected: { unitPrice: 10.44, total: 356, range: [303, 392], confLabel: '🟠 中低' }
  }
];

const TOL_UNIT = 0.05;
const TOL_TOTAL = 3;
const TOL_RANGE = 5;

let pass = 0, fail = 0;
const failed = [];

console.log('\n========== v3 estimate.js 對拍 ==========\n');

for (const c of cases) {
  const r = estimate(params, c.inputs);
  const exp = c.expected;

  const checks = [
    { name: '每坪價',  got: r.unitPrice, exp: exp.unitPrice, tol: TOL_UNIT },
    { name: '總價',    got: r.total,     exp: exp.total,     tol: TOL_TOTAL }
  ];
  if (exp.range) {
    checks.push({ name: '區間下', got: r.clientRange[0], exp: exp.range[0], tol: TOL_RANGE });
    checks.push({ name: '區間上', got: r.clientRange[1], exp: exp.range[1], tol: TOL_RANGE });
  }
  if (exp.mainBody != null) checks.push({ name: '主體', got: r.mainBody, exp: exp.mainBody, tol: 1 });
  if (exp.aircon != null) checks.push({ name: '冷氣', got: r.aircon, exp: exp.aircon, tol: 0.5 });
  if (exp.engineeringSubtotal != null) checks.push({ name: '工程小計', got: r.engineeringSubtotal, exp: exp.engineeringSubtotal, tol: 2 });
  if (exp.designFee != null) checks.push({ name: '設計費', got: r.designFee, exp: exp.designFee, tol: 0.5 });

  const ok = checks.every(ch => Math.abs(ch.got - ch.exp) <= ch.tol);
  const confOk = !exp.confLabel || r.confidence.label === exp.confLabel;

  if (ok && confOk) {
    pass++;
    console.log(`✅ ${c.name}`);
    console.log(`   每坪 ${r.unitPrice}（exp ${exp.unitPrice}）｜總價 ${r.total}（exp ${exp.total}）｜區間 ${r.clientRange[0]}-${r.clientRange[1]} ${r.confidence.label}`);
  } else {
    fail++;
    failed.push(c.name);
    console.log(`❌ ${c.name}`);
    console.log(`   每坪 ${r.unitPrice}（exp ${exp.unitPrice}）｜總價 ${r.total}（exp ${exp.total}）`);
    console.log(`   區間 ${r.clientRange[0]}-${r.clientRange[1]}（exp ${exp.range?.[0]}-${exp.range?.[1]}）`);
    console.log(`   信心度 ${r.confidence.label}（exp ${exp.confLabel}）｜分 ${r.confidence.score}`);
    checks.filter(ch => Math.abs(ch.got - ch.exp) > ch.tol).forEach(ch => {
      console.log(`     ↳ ${ch.name}：got ${ch.got}, exp ${ch.exp}, diff ${(ch.got - ch.exp).toFixed(2)}`);
    });
  }
}

console.log(`\n========== 結果：${pass} / ${cases.length} pass ==========`);

// ══════════════════════════════════════════════════════
// 2026-08-30 新增：互斥選項 / 價格未定設備 / 未填題數 的行為驗證
// （原 10 個對拍案例未動，baseline 不變）
// ══════════════════════════════════════════════════════
console.log('\n========== 新行為驗證 ==========\n');

const BASE = {
  caseType: 'midage', age: 18, ping: 28, county: '新北',
  conditions: [], style: 'local',
  rooms: 3, hasKitchen: true,
  bathroomsRenovate: 2, bathroomsNew: 0,
  regularWindows: 0, balconyWindows: 0,
  largeEquipment: [], smartHome: 'none'
};
const reasonOf = (r, factor) => (r.confidence.reasons || []).find(x => x.factor === factor);

const behaviours = [
  {
    name: 'C 區「無特殊狀況」＝加成 0、信心 +1、reason 顯示文字',
    run: () => {
      const none = estimate(params, { ...BASE, conditions: ['none'] });
      const blank = estimate(params, { ...BASE, conditions: [] });
      const rNone = reasonOf(none, '屋況勾選');
      return none.total === blank.total          // 加成 0 → 總價不變
        && rNone.score === 1                     // 拿最高那一檔
        && rNone.detail === '無特殊狀況'
        && reasonOf(blank, '屋況勾選').score === 0  // 沒勾＝不確定，比 none 低
        && none.confidence.score > blank.confidence.score;
    }
  },
  {
    name: 'F 區「無需求」＝金額 0、不算大設備項數、不 NaN',
    run: () => {
      const r = estimate(params, { ...BASE, largeEquipment: ['none'] });
      return Number.isFinite(r.total)
        && r.largeEquipmentTotal === 0
        && reasonOf(r, '大設備勾選').detail === '0 項';
    }
  },
  {
    name: '充電樁／Powerwall＋其他＝計 0 元、各 −1 分、產生註記',
    run: () => {
      const r = estimate(params, { ...BASE, largeEquipment: ['ev_powerwall', 'other'] });
      const base = estimate(params, BASE);
      return r.largeEquipmentTotal === 0
        && r.total === base.total                       // 不進總價，避免亂報
        && reasonOf(r, '價格未定設備').score === -2      // 每項 −1
        && r.largeEquipmentNotes.length === 2
        && r.largeEquipmentNotes.every(n => n.note);
    }
  },
  {
    name: '有定價設備混價格未定：只有定價項計金額',
    run: () => {
      const mix = estimate(params, { ...BASE, largeEquipment: ['water_filter', 'ev_powerwall'] });
      const only = estimate(params, { ...BASE, largeEquipment: ['water_filter'] });
      return mix.largeEquipmentTotal === only.largeEquipmentTotal
        && Number.isFinite(mix.total);
    }
  },
  {
    name: 'missingAnswers：每 1 項 −1、最低 −3、不影響金額',
    run: () => {
      const m1 = estimate(params, { ...BASE, missingAnswers: [{ label: 'a' }] });
      const m5 = estimate(params, { ...BASE, missingAnswers: [1, 2, 3, 4, 5].map(i => ({ label: i })) });
      const base = estimate(params, BASE);
      return reasonOf(base, '未填題數').score === 0
        && reasonOf(m1, '未填題數').score === -1
        && reasonOf(m5, '未填題數').score === -3        // 觸底
        && m5.total === base.total                      // 只動信心度，不動金額
        && m5.confidence.score === base.confidence.score - 3;
    }
  },
  {
    name: '未填愈多→區間愈寬（信心度確實下調）',
    run: () => {
      const base = estimate(params, BASE);
      const m3 = estimate(params, { ...BASE, missingAnswers: [1, 2, 3].map(i => ({ label: i })) });
      const w = r => r.clientRange[1] - r.clientRange[0];
      return w(m3) > w(base);
    }
  },
  {
    name: '未知 equip key 不 crash、不產生 NaN',
    run: () => {
      const r = estimate(params, { ...BASE, largeEquipment: ['其他：中央除塵', 'nope'] });
      return Number.isFinite(r.total) && r.largeEquipmentTotal === 0;
    }
  }
];

let bPass = 0;
for (const b of behaviours) {
  let ok = false, err = null;
  try { ok = b.run() === true; } catch (e) { err = e; }
  if (ok) { bPass++; console.log(`✅ ${b.name}`); }
  else {
    fail++; failed.push(b.name);
    console.log(`❌ ${b.name}${err ? ' — 例外：' + err.message : ''}`);
  }
}
console.log(`\n========== 新行為：${bPass} / ${behaviours.length} pass ==========`);

if (fail > 0) {
  console.log(`失敗案例：${failed.join(', ')}`);
  process.exit(1);
}
