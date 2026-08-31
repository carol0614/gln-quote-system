/**
 * GLN 線上預算分配計算引擎 v3.3
 * 對應 GLN 預算分配系統 v3 總表（generate_v3_master.py v3.3）
 *
 * 9-Step 公式：
 *   1. 每坪單價 = 7 × 案型參數 × 規模折扣 × 風格倍率 × (1 + 區域% + 屋況%)
 *   2. 主體小計 = Step 1 × 室內坪數
 *   3-1 冷氣        = (房數 + 1) × 4.5 萬
 *   3-2 大型設備    = Σ 勾選項目（大樓/透天單價不同）
 *   3-3 智能家電    = 單選層級
 *   3-4 廚房        = 屋齡 < 15 = 0；≥ 15 依房數 27/35/45
 *   3-5 衛浴        = 屋齡 < 15 = 0；≥ 15 翻新×15 + 新增×25
 *   3-6 窗戶        = 一般窗 0.8/扇 + 落地窗 3.5/扇
 *   4. 工程小計 = Step 2 + Σ Step 3
 *   5. 設計費 = max(室內坪數, 15) × 設計費單價
 *   6. 監工費 = 工程小計 × 10%
 *   7. 稅 = (工程 + 設計 + 監工) × 5%
 *   8. 預估總價 = 工程 + 設計 + 監工 + 稅
 *   9. 客戶區間 = 總價 × (1 + 下緣%) ~ 總價 × (1 + 上緣%)，依信心度動態
 */

(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.GLNEstimate = factory();
  }
}(typeof self !== 'undefined' ? self : this, function () {

  // ────────────────────────────────────────────────
  // 工具
  // ────────────────────────────────────────────────

  function findCaseType(params, caseTypeKey) {
    const opt = params.case_type.options.find(o => o.key === caseTypeKey);
    if (!opt) throw new Error(`找不到案型：${caseTypeKey}`);
    return opt;
  }

  function findScaleMultiplier(params, ping, caseTypeOpt) {
    if (caseTypeOpt.force_scale_one) return 1.00;
    for (const r of params.scale_discount.rules) {
      if (ping <= r.ping_max) return r.multiplier;
    }
    return 1.00;
  }

  function findRegionZone(params, county) {
    for (const z of params.region_adjustment.zones) {
      if (z.counties.some(c => county.includes(c))) return z;
    }
    return params.region_adjustment.zones.find(z => z.key === 'south');
  }

  function sumConditionAdj(params, conditionKeys) {
    const lookup = Object.fromEntries(
      params.condition_adjustment.options.map(o => [o.key, o.adjustment_pct])
    );
    const raw = conditionKeys.reduce((s, k) => s + (lookup[k] || 0), 0);
    const cap = params.condition_adjustment.cap_pct;
    return { raw, capped: Math.min(raw, cap), cap };
  }

  function findStyleMultiplier(params, styleKey) {
    const opt = params.style_factor.options.find(o => o.key === styleKey);
    if (!opt) throw new Error(`找不到風格：${styleKey}`);
    return opt;
  }

  function calcLargeEquipment(params, equipKeys, caseTypeOpt, rooms, floors) {
    const isTownhouse = caseTypeOpt.category === 'townhouse';
    let total = 0;
    const lines = [];
    for (const key of equipKeys) {
      const opt = params.large_equipment.options.find(o => o.key === key);
      if (!opt) continue;
      let amount = 0;
      if (opt.quote_on_request) {
        // 價格不固定（充電樁 / Powerwall / 其他）→ 計 0 元，只在結果頁列註記，避免亂報
        amount = 0;
      } else if (opt.apartment_10k_per_unit != null) {
        const perUnit = isTownhouse ? opt.townhouse_10k_per_unit : opt.apartment_10k_per_unit;
        const basis = isTownhouse ? opt.unit_basis_townhouse : opt.unit_basis_apartment;
        const units = basis === 'floors' ? (floors || 2) : (rooms + 1);
        amount = perUnit * units;
      } else {
        const v = isTownhouse ? opt.townhouse_10k : opt.apartment_10k;
        amount = (v == null) ? 0 : v;
      }
      // 防 NaN：任一參數缺漏都不可污染總價
      if (!Number.isFinite(amount)) amount = 0;
      total += amount;
      lines.push({
        key,
        label: opt.label,
        amount,
        quoteOnRequest: !!opt.quote_on_request,
        note: opt.note || ''
      });
    }
    return { total, lines };
  }

  function calcSmartHome(params, smartKey, caseTypeOpt) {
    const opt = params.smart_home.options.find(o => o.key === smartKey) ||
                params.smart_home.options[0];
    const isTownhouse = caseTypeOpt.category === 'townhouse';
    const amount = isTownhouse ? opt.townhouse_10k : opt.apartment_10k;
    return { amount, label: opt.label, key: opt.key };
  }

  function calcKitchen(params, rooms, age, hasKitchen) {
    if (!hasKitchen) return 0;
    if (age < params.kitchen_addon.age_threshold) return 0;
    let pick = params.kitchen_addon.rules[0];
    for (const r of params.kitchen_addon.rules) {
      if (rooms >= r.rooms) pick = r;
    }
    return pick.amount_10k;
  }

  function calcBathroom(params, renovate, addNew, age) {
    if (age < params.bathroom_addon.age_threshold) return 0;
    return renovate * params.bathroom_addon.renovate_per_unit_10k
         + addNew   * params.bathroom_addon.add_new_per_unit_10k;
  }

  function calcWindow(params, regularCount, balconyCount) {
    return regularCount * params.window_addon.regular_per_unit_10k
         + balconyCount * params.window_addon.balcony_per_unit_10k;
  }

  function findDesignFeePerPing(params, regionZone, caseTypeKey) {
    const feeZoneKey = regionZone.design_fee_zone;
    const feeZone = params.design_fee.rates_per_ping[feeZoneKey];
    const isNewHouse = (caseTypeKey === 'new_house');
    return isNewHouse ? feeZone.new_house : feeZone.midage_old;
  }

  function calcConfidence(params, inputs) {
    const f = params.confidence.factors;
    let score = 0;
    const reasons = [];

    // 代碼 → 中文（查 params.json 的 label，不另外維護對照表，避免兩邊 drift）
    const labelOf = (group, key) => {
      const opts = (group && group.options) || [];
      const hit = opts.find(o => o.key === key);
      return (hit && hit.label) || key || '';
    };

    // 案型
    const caseScore = f.case_type[inputs.caseType] || 0;
    score += caseScore;
    // 表單不再直接問案型，是由「房屋型態 × 屋齡」推導的——標註出來，免得客戶疑惑「我沒選過這個」
    reasons.push({ factor: '案型（依屋齡與房屋型態判定）', detail: labelOf(params.case_type, inputs.caseType), score: caseScore });

    // 屋況勾選數
    // 三態：明確「無特殊狀況」＞ 勾了 N 項 ＞ 完全沒勾（＝不確定）
    const condKeys = inputs.conditions || [];
    let condScore = 0;
    let condDetail = '';
    if (condKeys.indexOf('none') !== -1) {
      condScore = (f.condition_none_score != null) ? f.condition_none_score : 1;
      condDetail = '無特殊狀況';
    } else if (condKeys.length === 0) {
      condScore = (f.condition_unknown_score != null) ? f.condition_unknown_score : 0;
      condDetail = '未勾選（現勘確認）';
    } else {
      for (const tier of f.condition_count) {
        if (condKeys.length <= tier.max_count) { condScore = tier.score; break; }
      }
      condDetail = `${condKeys.length} 項`;
    }
    score += condScore;
    reasons.push({ factor: '屋況勾選', detail: condDetail, score: condScore });

    // 風格
    const styleScore = f.style[inputs.style] || 0;
    score += styleScore;
    reasons.push({ factor: '風格', detail: labelOf(params.style_factor, inputs.style), score: styleScore });

    // 大設備數（只算「有定價」的項目；none / 價格未定項目不進這條）
    const equipOpts = (params.large_equipment && params.large_equipment.options) || [];
    const equipOptOf = (k) => equipOpts.find(o => o.key === k);
    const equipKeys = inputs.largeEquipment || [];
    const unpricedKeys = equipKeys.filter(k => {
      const o = equipOptOf(k);
      return !!(o && o.quote_on_request);
    });
    const pricedCount = equipKeys.filter(k => {
      const o = equipOptOf(k);
      return !!o && !o.quote_on_request && o.key !== 'none';
    }).length;
    // 三態：明確「無需求」＞ 勾了 N 項 ＞ 完全沒勾（＝不確定），與 C 區屋況同一套邏輯
    let equipScore = 0;
    let equipDetail = '';
    if (equipKeys.indexOf('none') !== -1) {
      equipScore = (f.equipment_none_score != null) ? f.equipment_none_score : 1;
      equipDetail = '無需求';
    } else if (equipKeys.length === 0) {
      equipScore = (f.equipment_unknown_score != null) ? f.equipment_unknown_score : 0;
      equipDetail = '未勾選（現勘確認）';
    } else {
      for (const tier of f.large_equipment_count) {
        if (pricedCount <= tier.max_count) { equipScore = tier.score; break; }
      }
      equipDetail = `${pricedCount} 項`;
    }
    score += equipScore;
    reasons.push({ factor: '大設備勾選', detail: equipDetail, score: equipScore });

    // 價格未定設備（充電樁 / Powerwall、其他）：每項 -1
    if (f.unpriced_equipment && unpricedKeys.length > 0) {
      const raw = unpricedKeys.length * f.unpriced_equipment.per_item;
      const unpricedScore = Math.max(f.unpriced_equipment.min_score, raw);
      score += unpricedScore;
      reasons.push({ factor: '價格未定設備', detail: `${unpricedKeys.length} 項`, score: unpricedScore });
    }

    // 年輕屋齡加分
    let ageScore = 0;
    if (inputs.age < f.young_age_bonus.age_below) {
      ageScore = f.young_age_bonus.score;
    }
    score += ageScore;
    reasons.push({ factor: `屋齡 < ${f.young_age_bonus.age_below}`, detail: `${inputs.age} 年`, score: ageScore });

    // 找對應 tier（未填題數刻意不進 score——見下）
    const tier = params.confidence.tiers.find(t => score >= t.min_score) ||
                 params.confidence.tiers[params.confidence.tiers.length - 1];

    // 未填題數（非必填留白、走預設值估算）：只拉寬區間，不動信心度等級。
    // 2026-08-30 Carol 拍板：等級只有 4 階，任何扣分都會整階掉下去，
    // 會讓大多數客戶看到「區間僅供概念」紅字。改成「不確定性反映在區間寬度」。
    // 0 項時整條不列——否則結果頁會多一行「未填題數 0 項」的空氣列。
    const missingCount = (inputs.missingAnswers || []).length;
    let widenPct = 0;
    if (f.missing_answers && missingCount > 0) {
      const raw = missingCount * f.missing_answers.range_widen_pct_per_item;
      widenPct = Math.min(f.missing_answers.max_widen_pct, raw);
      reasons.push({ factor: '未填題數', detail: `${missingCount} 項`, score: 0, widenPct: widenPct });
    }

    return { score, tier, reasons, widenPct };
  }

  // ────────────────────────────────────────────────
  // 主函式
  // ────────────────────────────────────────────────

  /**
   * @param {Object} params - 從 params.json 載入
   * @param {Object} inputs
   * @param {string} inputs.caseType - new_house | midage | old_house | townhouse_mid | townhouse_old
   * @param {number} inputs.age      - 屋齡（年）
   * @param {number} inputs.ping     - 室內坪數
   * @param {string} inputs.county   - 縣市名稱
   * @param {string[]} inputs.conditions - 屋況 key 陣列
   * @param {string} inputs.style    - simple | local | refined
   * @param {number} inputs.rooms    - 房數
   * @param {number} [inputs.floors] - 樓層數（透天用，預設 2）
   * @param {boolean} inputs.hasKitchen   - 廚房翻新
   * @param {number} inputs.bathroomsRenovate
   * @param {number} inputs.bathroomsNew
   * @param {number} inputs.regularWindows - 一般窗扇數
   * @param {number} inputs.balconyWindows - 落地窗扇數
   * @param {string[]} inputs.largeEquipment - 大設備 key 陣列
   * @param {string} inputs.smartHome - 智能家電層級 key
   * @param {Object[]} [inputs.missingAnswers] - 未填題目清單（每項 { step, section, label, defaultLabel }），只影響信心度
   */
  function estimate(params, inputs) {
    const {
      caseType, age, ping, county,
      conditions = [], style = 'local',
      rooms = 3, floors = 2,
      hasKitchen = false,
      bathroomsRenovate = 0, bathroomsNew = 0,
      regularWindows = 0, balconyWindows = 0,
      largeEquipment = [],
      smartHome = 'none',
      missingAnswers = [],
      // 新增輸入：兩者都有預設值，既有 10 個對拍案例沒傳也不受影響
      scope = 'full',            // 'full' | 'partial'
      houseForm = 'apartment'    // 'apartment' | 'apartment_walkup' | 'townhouse'
    } = inputs;

    const caseOpt = findCaseType(params, caseType);
    const scaleMult = findScaleMultiplier(params, ping, caseOpt);
    const region = findRegionZone(params, county);
    const cond = sumConditionAdj(params, conditions);
    const styleOpt = findStyleMultiplier(params, style);

    // Step 1: 每坪單價
    const adjMultiplier = 1 + (region.adjustment_pct + cond.capped) / 100;
    const unitPrice = params.base_price_per_ping_10k
                    * caseOpt.multiplier
                    * scaleMult
                    * styleOpt.multiplier
                    * adjMultiplier;

    // Step 2: 主體小計（局部翻新只折這一段）
    const scopeMult = scopeMultiplier_(params, scope);
    const mainBody = unitPrice * ping * scopeMult;

    // Step 3-1 ~ 3-6
    const aircon = (rooms + 1) * params.aircon.per_unit_10k;
    const equip  = calcLargeEquipment(params, largeEquipment, caseOpt, rooms, floors);
    const smart  = calcSmartHome(params, smartHome, caseOpt);
    const kitchen = calcKitchen(params, rooms, age, hasKitchen);
    const bathroom = calcBathroom(params, bathroomsRenovate, bathroomsNew, age);
    const windowFee = calcWindow(params, regularWindows, balconyWindows);

    // 公寓（無電梯）搬運/清運加成 —— 計入工程小計，
    // 所以會再被監工 10% 與稅 5% 放大約 15%，這符合實務
    const walkupSurcharge = calcWalkupSurcharge_(params, houseForm, ping);

    // Step 4: 工程小計
    const engineeringSubtotal = mainBody + aircon + equip.total + smart.amount
                              + kitchen + bathroom + windowFee + walkupSurcharge;

    // Step 5: 設計費
    const feePerPing = findDesignFeePerPing(params, region, caseType);
    const designPing = Math.max(ping, params.design_fee.min_ping);
    const designFee = (designPing * feePerPing) / 10000; // 元 → 萬

    // Step 6: 監工費
    const supervisionFee = engineeringSubtotal * (params.additional_fees.supervision_pct / 100);

    // Step 7: 稅
    const taxBase = engineeringSubtotal + supervisionFee + designFee;
    const tax = taxBase * (params.additional_fees.tax_pct / 100);

    // Step 8: 總價
    const total = engineeringSubtotal + designFee + supervisionFee + tax;

    // Step 9: 客戶區間（依信心度）
    const conf = calcConfidence(params, { caseType, conditions, style, largeEquipment, age, missingAnswers });
    // 未填題目讓區間上下各拉寬 widenPct，但不改 tier 的標籤與文案
    const lowerPct = conf.tier.lower_pct - conf.widenPct;
    const upperPct = conf.tier.upper_pct + conf.widenPct;
    const lower = total * (1 + lowerPct / 100);
    const upper = total * (1 + upperPct / 100);

    // 6 大類分區（給結果頁顯示用）
    // 2026-05-24：split 以 caseType 為 key，5 類各自區分（含 townhouse_mid / townhouse_old）
    const splitRef = params.category_breakdown_ref.main_body_split;
    const split = splitRef[caseType] || splitRef.midage;
    const splitTotal = (split.基礎工程_pct + split.裝修工程_pct);
    const categoryBreakdown = {
      '基礎工程':  round0(mainBody * split.基礎工程_pct / splitTotal),
      '裝修工程':  round0(mainBody * split.裝修工程_pct / splitTotal),
      '冷氣':      round1(aircon),
      '大型設備':  round1(equip.total),
      '智能家電':  round1(smart.amount),
      '廚房設備':  round1(kitchen),
      '衛浴設備':  round1(bathroom),
      '窗戶':      round1(windowFee),
      // 公寓加成也計入工程小計，這裡不列的話結果頁的分類加總會比工程小計
      // 少一整筆（5／8／10 萬），而且沒有任何一列解釋差額跑去哪
      '搬運清運':  round1(walkupSurcharge)
    };

    return {
      unitPrice: round2(unitPrice),
      // 局部翻新時主體乘了 0.8，但 unitPrice 是折前的。結果頁若印折前單價，
      // 客戶自己乘坪數會得到一個和「基礎＋裝修」對不起來的數字（實測差 69.5 萬）。
      unitPriceEffective: round2(unitPrice * scopeMult),
      mainBody: round1(mainBody),
      aircon: round1(aircon),
      largeEquipmentTotal: round1(equip.total),
      largeEquipmentLines: equip.lines,
      // 價格未定的設備（充電樁 / Powerwall、其他）→ 結果頁列註記用，金額未計入區間
      largeEquipmentNotes: equip.lines
        .filter(l => l.quoteOnRequest)
        .map(l => ({ key: l.key, label: l.label, note: l.note })),
      smartHome: { ...smart, amount: round1(smart.amount) },
      kitchen: round1(kitchen),
      bathroom: round1(bathroom),
      windowFee: round1(windowFee),
      walkupSurcharge: round1(walkupSurcharge),
      scope: scope,
      scopeMultiplier: scopeMult,
      engineeringSubtotal: round1(engineeringSubtotal),
      designFee: round1(designFee),
      supervisionFee: round2(supervisionFee),
      tax: round2(tax),
      total: round0(total),
      clientRange: [round0(lower), round0(upper)],
      confidence: {
        score: conf.score,
        label: conf.tier.label,
        lowerPct: lowerPct,
        upperPct: upperPct,
        widenPct: conf.widenPct,
        strategy: conf.tier.strategy,
        color: conf.tier.color,
        reasons: conf.reasons
      },
      breakdown: {
        basePrice: params.base_price_per_ping_10k,
        caseTypeKey: caseType,
        caseTypeMultiplier: caseOpt.multiplier,
        scaleMultiplier: scaleMult,
        styleKey: style,
        styleMultiplier: styleOpt.multiplier,
        regionZone: region.label,
        regionAdjPct: region.adjustment_pct,
        conditionAdjRaw: cond.raw,
        conditionAdjCapped: cond.capped,
        conditionCap: cond.cap,
        designFeePerPing: feePerPing,
        designPing: designPing
      },
      categoryBreakdown
    };
  }

  /**
   * 由「房屋型態 × 屋齡」推導 caseType。
   *
   * 表單原本直接問案型，但那題和「設計需求」問到同一件事，而且可以選出
   * 自相矛盾的組合（案型＝新成屋 ＋ 設計需求＝老屋翻新改造）。案型本質就是
   * 屋齡 band × (大樓公寓｜透天)，屋齡已經是必填，所以只留房屋型態這一個 bit。
   *
   * estimate() 的介面不動，照樣吃 caseType，只是改由這裡算出來。
   *
   *   大樓/公寓  < 5     → new_house      （對齊原卡片文案「建商已附廚房／衛浴」）
   *   大樓/公寓  5–19    → midage      （新古屋）
   *   大樓/公寓  20+     → old_house   （中古／老屋）
   *   透天       < 20    → townhouse_mid
   *   透天       20+     → townhouse_old
   *
   * 分界 20 年（不是 25）＝ Carol 2026-08-31 拍板，大樓公寓與透天一致。
   *
   * apartment 與 apartment_walkup 走同一條：係數表沒有無電梯分類，
   * 公寓的搬運/清運成本另計（見 calcWalkupSurcharge_）。
   * land / other 不進估價，由呼叫端分流到「專人評估」留資。
   *
   * 透天一律不套 new_house：params 沒有 townhouse_new，而 new_house 帶
   * force_scale_one 與「建商已附廚衛」的預設，套到透天新建會低估。
   */
  function deriveCaseType(houseForm, age) {
    // 土地／其他沒有對應的住宅案型。回空字串而不是硬塞一個，
    // 否則土地案會在 Sheet 的「案型」欄與 Notion 的【案型】顯示
    // 「新成屋 / 預售客變」這種客戶從來沒選過、也不成立的值。
    // 這兩種一定走 needsConsult 分流，不會進 estimate()。
    if (houseForm === 'land' || houseForm === 'other') return '';
    const a = Number.isFinite(age) ? age : 0;
    if (houseForm === 'townhouse') return a < 20 ? 'townhouse_mid' : 'townhouse_old';
    if (a < 5)  return 'new_house';
    if (a < 20) return 'midage';
    return 'old_house';
  }

  /**
   * 這組答案要不要改走「專人評估」留資（不給金額）。
   * 土地／其他型態、自地自建、旅宿、商用都沒有估價模型，
   * 硬套住宅係數會報出誤導客戶的數字。
   */
  const NEEDS_CONSULT_HOUSE_FORM = ['land', 'other'];
  const NEEDS_CONSULT_DESIGN_TYPE = ['自地自建', '旅宿空間', '商用空間'];

  function needsConsult(houseForm, designType) {
    if (NEEDS_CONSULT_HOUSE_FORM.indexOf(houseForm) !== -1) return true;
    const dt = String(designType || '');
    return NEEDS_CONSULT_DESIGN_TYPE.some(k => dt.indexOf(k) === 0);
  }

  // 公寓（無電梯）搬運與廢料清運加成，依坪數分三檔。大樓／透天皆為 0。
  function calcWalkupSurcharge_(params, houseForm, ping) {
    if (houseForm !== 'apartment_walkup') return 0;
    const cfg = params.walkup_surcharge;
    if (!cfg || !cfg.tiers) return 0;
    for (const t of cfg.tiers) {
      if (ping <= t.max_ping) return t.amount_10k;
    }
    return 0;
  }

  // 施作範圍：局部翻新只折主體工程，其餘一律不折
  function scopeMultiplier_(params, scope) {
    const opts = params.scope_factor && params.scope_factor.options;
    const opt = opts && opts[scope];
    const m = opt && opt.main_body_multiplier;
    return Number.isFinite(m) ? m : 1;
  }

  function round2(x) { return Math.round(x * 100) / 100; }
  function round1(x) { return Math.round(x * 10) / 10; }
  function round0(x) { return Math.round(x); }

  return { estimate, deriveCaseType, needsConsult };
}));
