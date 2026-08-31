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
const { estimate, deriveCaseType } = require('./estimate.js');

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
    name: 'F 區「無需求」＝金額 0、信心 +1、比完全沒勾高（F5 三態）',
    run: () => {
      const none  = estimate(params, { ...BASE, largeEquipment: ['none'] });
      const blank = estimate(params, { ...BASE, largeEquipment: [] });
      const rNone = reasonOf(none, '大設備勾選');
      return Number.isFinite(none.total)
        && none.largeEquipmentTotal === 0
        && none.total === blank.total                       // 金額 0，不影響總價
        && rNone.score === 1                                // 拿最高檔
        && rNone.detail === '無需求'
        && reasonOf(blank, '大設備勾選').score === 0         // 沒勾＝不確定
        && none.confidence.score > blank.confidence.score;  // 勾了確實比沒勾高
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
    name: 'missingAnswers：每 1 項區間 ±1%、最多 ±5%、不影響金額與等級',
    run: () => {
      const m1 = estimate(params, { ...BASE, missingAnswers: [{ label: 'a' }] });
      const m6 = estimate(params, { ...BASE, missingAnswers: [1,2,3,4,5,6].map(i => ({ label: i })) });
      const base = estimate(params, BASE);
      return reasonOf(base, '未填題數') === undefined      // 0 項不列（F7：不要空氣列）
        && reasonOf(m1, '未填題數').widenPct === 1
        && reasonOf(m6, '未填題數').widenPct === 5         // 觸頂
        && m6.total === base.total                         // 只動區間，不動金額
        && m6.confidence.score === base.confidence.score   // 不進 score
        && m6.confidence.label === base.confidence.label   // 等級不變
        && m6.confidence.lowerPct === base.confidence.lowerPct - 5
        && m6.confidence.upperPct === base.confidence.upperPct + 5;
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
    // 2026-08-30 Carol 拍板：等級只有 4 階，任何扣分都會整階掉下去，
    // 會讓多數客戶看到「區間僅供概念」紅字。改成不確定性只反映在區間寬度。
    name: '一路點完（D 區 5 題留白）：等級不掉、區間變寬',
    run: () => {
      const mk = (extra) => estimate(params, {
        caseType: 'midage', age: 18, ping: 28, county: '新北',
        conditions: [], style: 'local', rooms: 3,
        hasKitchen: true, bathroomsRenovate: 2, bathroomsNew: 0,
        regularWindows: 0, balconyWindows: 0,
        largeEquipment: [], smartHome: 'none', ...extra
      });
      const filled = mk({});
      const walked = mk({ missingAnswers: [1, 2, 3, 4, 5].map(i => ({ label: i })) });
      const w = r => r.clientRange[1] - r.clientRange[0];
      console.log(`   \u21b3 全填：${filled.confidence.label} 區間 ${filled.clientRange[0]}-${filled.clientRange[1]}（寬 ${w(filled)}）｜` +
                  `一路點完：${walked.confidence.label} 區間 ${walked.clientRange[0]}-${walked.clientRange[1]}（寬 ${w(walked)}）`);
      return filled.confidence.label === '🟡 中'
        && walked.confidence.label === '🟡 中'          // 等級不掉
        && walked.confidence.score === filled.confidence.score
        && w(walked) > w(filled);                        // 但區間確實變寬
    }
  },
  {
    name: '未知 equip key 不 crash、不產生 NaN',
    run: () => {
      const r = estimate(params, { ...BASE, largeEquipment: ['其他：中央除塵', 'nope'] });
      return Number.isFinite(r.total) && r.largeEquipmentTotal === 0;
    }
  },
  {
    // 表單移除「案型」5 張卡後，caseType 改由「房屋型態 × 屋齡」推導。
    // 推歪＝整份估價用錯係數，所以五種組合與兩個斷點都釘住。
    name: 'deriveCaseType：五種組合各一條',
    run: () => deriveCaseType('apartment', 2)  === 'new_house'
             && deriveCaseType('apartment', 12) === 'midage'
             && deriveCaseType('apartment', 40) === 'old_house'
             && deriveCaseType('townhouse', 12) === 'townhouse_mid'
             && deriveCaseType('townhouse', 40) === 'townhouse_old'
  },
  {
    name: 'deriveCaseType：斷點 4/5 年與 24/25 年',
    run: () => deriveCaseType('apartment', 4)  === 'new_house'      // 4 年還算新成屋
             && deriveCaseType('apartment', 5)  === 'midage'         // 5 年起轉中古
             && deriveCaseType('apartment', 24) === 'midage'
             && deriveCaseType('apartment', 25) === 'old_house'      // 25 年起算老屋
             && deriveCaseType('townhouse', 24) === 'townhouse_mid'
             && deriveCaseType('townhouse', 25) === 'townhouse_old'
  },
  {
    // 透天沒有 new_house：params 沒有 townhouse_new，而 new_house 帶
    // force_scale_one 與「建商已附廚衛」的預設，套到透天新建會低估。
    name: 'deriveCaseType：透天再新也不套 new_house',
    run: () => deriveCaseType('townhouse', 0) === 'townhouse_mid'
             && deriveCaseType('townhouse', 1) === 'townhouse_mid'
  },
  {
    // 沒選房屋型態／屋齡填 NaN 時不能丟例外，也不能算出 undefined 餵給 estimate()
    name: 'deriveCaseType：房屋型態未選、屋齡 NaN 都要有合法回傳',
    run: () => {
      const keys = Object.keys(params.case_type.options.reduce(
        (m, o) => (m[o.key] = 1, m), {}));
      const cases = [
        deriveCaseType(undefined, 30),
        deriveCaseType('apartment', NaN),
        deriveCaseType(undefined, NaN)
      ];
      return cases.every(k => keys.indexOf(k) !== -1)
          && cases.every(k => Number.isFinite(estimate(params, { ...BASE, caseType: k }).total));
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
