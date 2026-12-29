/**
 * GLN 線上預算分配系統 — 前端邏輯 v3.3
 * 對應 estimate.js v3.3 + params.json v3.3
 */

(function () {
  'use strict';

  // ────────────────────────────────────────────────
  // 案型推導（實作在 estimate.js，好讓 test_estimate.js 測得到）
  // 表單不再直接問案型：它和「設計需求」問到同一件事，也可能被選出
  // 自相矛盾的組合。改由「房屋型態 × 屋齡」推導後餵給 estimate()。
  // ────────────────────────────────────────────────
  const deriveCaseType = GLNEstimate.deriveCaseType;

  // ────────────────────────────────────────────────
  // 線索回傳端點（GAS Web App URL）
  // 部署完 Apps Script 後把 URL 貼到 web/config.json 的 leadEndpoint 欄位。
  // 空字串 = 不送（local dev 預設）。
  // ────────────────────────────────────────────────
  let LEAD_ENDPOINT = '';
  fetch('config.json?v=20261229e')
    .then(r => r.ok ? r.json() : {})
    .then(cfg => { LEAD_ENDPOINT = (cfg && cfg.leadEndpoint) || ''; })
    .catch(() => { /* 沒設定就跳過，不擋使用者 */ });

  // ────────────────────────────────────────────────
  // 載入係數參數
  // ────────────────────────────────────────────────
  let PARAMS = null;
  fetch('params.json?v=20261229e')
    .then(r => r.json())
    .then(json => { PARAMS = json; })
    .catch(err => {
      console.error('[GLN] 載入 params.json 失敗：', err);
      alert('系統參數載入失敗，請重新整理頁面。');
    });

  // ────────────────────────────────────────────────
  // 平滑跳轉
  // ────────────────────────────────────────────────
  document.querySelectorAll('[data-jump]').forEach(btn => {
    btn.addEventListener('click', () => {
      const target = document.getElementById(btn.dataset.jump);
      if (target) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  });

  // ────────────────────────────────────────────────
  // 進階模式：分頁導航
  // ────────────────────────────────────────────────
  const fullForm = document.getElementById('form-full');
  const steps = fullForm.querySelectorAll('.step');
  const totalSteps = steps.length;
  const progressBar = document.getElementById('progress-bar');
  const progressLabel = document.getElementById('progress-label');
  let currentStep = 1;

  function updateProgress() {
    progressBar.style.width = (currentStep / totalSteps * 100) + '%';
    progressLabel.textContent = `第 ${currentStep} / ${totalSteps} 區塊`;
  }

  // skipScroll = true：由送出時「跳回未填區塊」呼叫，改由 showFieldError 捲到該題，
  // 避免兩個 smooth scroll 互相打架。
  function showStep(n, skipScroll) {
    steps.forEach(s => s.classList.remove('active'));
    const target = fullForm.querySelector(`.step[data-step="${n}"]`);
    if (target) {
      target.classList.add('active');
      currentStep = n;
      updateProgress();
      if (!skipScroll) {
        document.getElementById('mode-full').scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    }
  }

  // ────────────────────────────────────────────────
  // 施作範圍：走「專人評估」的案子不估價，問全屋或局部沒有意義
  // 土地／其他型態，或自地自建／旅宿／商用 → 整塊隱藏並解除必填。
  // ⚠️ 不能用「元素看不見就不必填」這種通則——非當前區塊的 fieldset 本來就
  //    display:none，那樣全表掃描會把所有其他區的必填題一起放過。
  // ────────────────────────────────────────────────
  let scopeHidden = false;

  function currentNeedsConsult() {
    const hf = fullForm.querySelector('input[name="houseForm"]:checked')?.value || '';
    const dt = fullForm.querySelector('input[name="designType"]:checked')?.value || '';
    return GLNEstimate.needsConsult(hf, dt);
  }

  function updateScopeVisibility() {
    const block = document.getElementById('scope-block');
    if (!block) return;
    scopeHidden = currentNeedsConsult();
    block.hidden = scopeHidden;
    if (scopeHidden) {
      // 藏起來時順手把這一題殘留的錯誤提示收掉，免得客戶看到一條指不到任何東西的紅字
      block.querySelectorAll('.has-error').forEach(el => el.classList.remove('has-error'));
      block.querySelectorAll('.step-error').forEach(el => el.remove());
    }
  }

  // ────────────────────────────────────────────────
  // 必填 / 選填對照表 — validateStep 與 submit 共用同一份，避免兩邊各寫一套
  // ────────────────────────────────────────────────
  const STEP_TITLES = {
    1: 'A. 房屋型態、設計需求與屋齡',
    2: 'B. 物件資訊',
    3: 'C. 屋況勾選',
    4: 'D. 廚衛配置與窗戶',
    5: 'E. 設計風格層級',
    6: 'F. 設備配備',
    7: 'G. 預算、時程與設計需求',
    8: 'H. 居住需求與服務範圍',
    9: 'I. 您的基本資料'
  };

  // 全形數字、全形 @ 先轉半形再檢查，手機輸入法常會打出全形
  const tidy = v => String(v || '').normalize('NFKC').trim();
  function isPhone(v) {
    const n = tidy(v).replace(/(#|轉|分機|ext\.?).*$/i, '').replace(/[\s\-().]/g, '').replace(/^\+?886(?=[2-9])/, '0');
    return /^(09\d{8}|0[2-8]\d{7,8}|\+\d{8,15})$/.test(n);
  }
  const isEmail = v => /^[^\s@,;]+@[^\s@,;.]+(\.[^\s@,;.]+)*\.[a-z]{2,}$/i.test(tidy(v));

  // 真必填＝少了就算不出預算分配（或法遵必要）。順序＝檢查順序。
  // min / max：表單掛了 novalidate，瀏覽器不會擋，範圍一律由這裡把關。
  const REQUIRED_FIELDS = [
    { step: 1, name: 'houseForm',  label: '房屋型態',    type: 'radio' },
    { step: 1, name: 'designType', label: '設計需求',    type: 'radio' },
    { step: 1, name: 'scope',      label: '施作範圍',    type: 'radio' },
    { step: 1, name: 'age',        label: '屋齡',        type: 'number', min: 0, max: 100, rangeMsg: '請填 0–100 之間的屋齡' },
    { step: 2, name: 'county',    label: '所在縣市',    type: 'select' },
    { step: 2, name: 'ping',      label: '室內坪數',    type: 'number', min: 1, max: 500, rangeMsg: '請填 1–500 之間的坪數' },
    { step: 2, name: 'rooms',     label: '房數',        type: 'select', min: 1, max: 5,   rangeMsg: '請選 1–5 房' },
    { step: 5, name: 'styleLevel', label: '設計風格層級', type: 'radio' },
    { step: 9, name: 'name',      label: '姓名 / 稱呼', type: 'text' },
    { step: 9, name: 'phone',     label: '聯絡電話',    type: 'text', valid: isPhone, rangeMsg: '這個電話號碼格式不對，請檢查一次（手機例：0912-345-678，市話請加區碼）' },
    { step: 9, name: 'email',     label: 'Email',       type: 'text', valid: isEmail, rangeMsg: '這個 Email 格式不對，請檢查一次（例：name@example.com）' },
    { step: 9, name: 'consent1',  label: '同意 GLN 聯繫以提供預算建議服務', type: 'checkbox' },
    { step: 9, name: 'consent2',  label: '了解此預算建議為初步參考',        type: 'checkbox' }
  ];

  // 選填但會進計算的題目：留白＝未回答，走 fallback 並降信心度、結果頁列備註。
  // 注意：填 0 ＝ 已回答（不列入未填清單），只有「完全留白」才算未填。
  // trackMissing: false ＝ 只做範圍檢查、不列入未填清單（有合理預設值、留著不吵使用者）。
  const OPTIONAL_TRACKED = [
    { step: 1, name: 'floors',         label: '樓層數（透天用）', type: 'number', min: 1, max: 5,  rangeMsg: '請填 1–5 之間的樓層數', trackMissing: false },
    { step: 1, name: 'lastReno',       label: '最近一次裝修',   type: 'number', min: 0, max: 100, rangeMsg: '請填 0–100 之間的年數', trackMissing: false },
    { step: 2, name: 'balconies',      label: '陽台數',         type: 'number', min: 0, max: 20,  rangeMsg: '請填 0–20 之間的陽台數', trackMissing: false },
    { step: 4, name: 'bathRenovate',   label: '翻新既有廁所數', type: 'number', min: 0, max: 10, rangeMsg: '請填 0–10 之間的數量', defaultLabel: '2 間' },
    { step: 4, name: 'bathNew',        label: '新增廁所數',     type: 'number', min: 0, max: 10, rangeMsg: '請填 0–10 之間的數量', defaultLabel: '0 間' },
    { step: 4, name: 'kitchen',        label: '廚房翻新？',     type: 'radio',  defaultLabel: '是（翻新）' },
    { step: 4, name: 'regularWindows', label: '一般窗扇數',     type: 'number', min: 0, max: 50, rangeMsg: '請填 0–50 之間的扇數', defaultLabel: '0 扇' },
    { step: 4, name: 'balconyWindows', label: '落地窗扇數',     type: 'number', min: 0, max: 20, rangeMsg: '請填 0–20 之間的扇數', defaultLabel: '0 扇' }
  ];

  // 屋齡未滿 15 年，算法不計廚房和廁所的費用（params.json 的 age_threshold），留白時的說明要跟著換
  const FIT_FREE_LABEL = { bathRenovate: '沿用現有廁所，不計入金額', bathNew: '不新增廁所', kitchen: '沿用現有廚房，不計入金額' };

  // 驗證用的合併清單：必填在前、選填在後，同一區塊內維持宣告順序（sort 是穩定的）。
  const VALIDATED_FIELDS = REQUIRED_FIELDS.map(d => ({ ...d, required: true }))
    .concat(OPTIONAL_TRACKED.map(d => ({ ...d, required: false })))
    .sort((a, b) => a.step - b.step);

  // ────────────────────────────────────────────────
  // 取值 / 判空
  // 一律用 trim() === '' 判空，絕不用 falsy——否則屋齡 0、廁所數 0 會被誤判為未填。
  // ────────────────────────────────────────────────
  function rawValue(name) {
    const radios = fullForm.querySelectorAll(`input[type="radio"][name="${name}"]`);
    if (radios.length) {
      const checked = fullForm.querySelector(`input[type="radio"][name="${name}"]:checked`);
      return checked ? checked.value : '';
    }
    const el = fullForm.elements[name];
    if (!el) return '';
    if (el.type === 'checkbox') return el.checked ? (el.value || 'on') : '';
    return el.value == null ? '' : String(el.value);
  }

  function isAnswered(name) {
    return rawValue(name).trim() !== '';
  }

  // 數字欄位：已回答且可解析才回數字，否則回 null（讓呼叫端決定 fallback）
  function numOrNull(name) {
    const raw = rawValue(name).trim();
    if (raw === '') return null;
    const n = Number(raw);
    return Number.isFinite(n) ? n : null;
  }

  // 找到該欄位在畫面上的錯誤提示錨點（提示條插在它前面）
  function anchorFor(desc) {
    const el = fullForm.querySelector(`[name="${desc.name}"]`);
    if (!el) return null;
    return el.closest('.field') ||
           el.closest('.consent-block') ||
           el.closest('.case-type-grid') ||
           el.closest('.style-level-grid') ||
           el;
  }

  // ────────────────────────────────────────────────
  // 擋頁提示 — 沿用 #C67D5A 暖陶色系，插在該題正上方，捲動 + 聚焦 + 高亮
  // ────────────────────────────────────────────────
  function clearStepErrors() {
    fullForm.querySelectorAll('.step-error').forEach(el => el.remove());
    fullForm.querySelectorAll('.has-error').forEach(el => el.classList.remove('has-error'));
  }

  function showFieldError(problem) {
    const desc = problem.desc;
    clearStepErrors();
    const anchor = anchorFor(desc);
    if (!anchor) return;

    const section = STEP_TITLES[desc.step] || '';
    const bar = document.createElement('p');
    bar.className = 'step-error';
    bar.setAttribute('role', 'alert');
    bar.innerHTML = (problem.kind === 'range')
      ? `⚠️ 填寫有誤：<b>${section}</b> → <b>${desc.label}</b>：${desc.rangeMsg || '數值超出可接受範圍'}`
      : `⚠️ 未填寫完畢：<b>${section}</b> → <b>${desc.label}</b>（必填）`;
    anchor.parentNode.insertBefore(bar, anchor);
    anchor.classList.add('has-error');

    const field = fullForm.querySelector(`[name="${desc.name}"]`);
    if (field) {
      try { field.focus({ preventScroll: true }); } catch (e) { /* 舊瀏覽器忽略 */ }
    }
    bar.scrollIntoView({ behavior: 'smooth', block: 'center' });

    // 使用者改到「沒問題」才把提示收掉——只填了但仍超出範圍時要繼續留著
    const inputs = fullForm.querySelectorAll(`[name="${desc.name}"]`);
    inputs.forEach(inp => {
      const off = () => {
        if (!problemOf(desc)) {
          bar.remove();
          anchor.classList.remove('has-error');
          inputs.forEach(i => {
            i.removeEventListener('change', off);
            i.removeEventListener('input', off);
          });
        }
      };
      inp.addEventListener('change', off);
      inp.addEventListener('input', off);
    });
  }

  // 檢查單一欄位。回傳 { desc, kind:'missing'|'range' }，沒問題回 null。
  // 一律走 isAnswered / numOrNull（trim 判空），不用 falsy——否則坪數 0、屋齡 0 會被誤判。
  function problemOf(desc) {
    // 施作範圍被藏起來時（專人評估案）不算必填
    if (desc.name === 'scope' && scopeHidden) return null;
    if (!isAnswered(desc.name)) {
      return desc.required ? { desc, kind: 'missing' } : null;
    }
    if (desc.valid && !desc.valid(rawValue(desc.name))) return { desc, kind: 'range' };
    if (desc.min != null || desc.max != null) {
      const n = numOrNull(desc.name);
      if (n == null) return { desc, kind: 'range' };                 // 填了但不是數字
      if (desc.min != null && n < desc.min) return { desc, kind: 'range' };
      if (desc.max != null && n > desc.max) return { desc, kind: 'range' };
    }
    return null;
  }

  // 回傳該區第一個有問題的欄位；全部 OK 回 null
  function firstProblemIn(n) {
    for (const desc of VALIDATED_FIELDS) {
      if (desc.step !== n) continue;
      const p = problemOf(desc);
      if (p) return p;
    }
    return null;
  }

  // 全表掃描（送出時用）
  function firstProblemAll() {
    for (const desc of VALIDATED_FIELDS) {
      const p = problemOf(desc);
      if (p) return p;
    }
    return null;
  }

  function validateStep(n) {
    const problem = firstProblemIn(n);
    if (!problem) { clearStepErrors(); return true; }
    showFieldError(problem);
    return false;
  }

  fullForm.querySelectorAll('.btn-next').forEach(btn => {
    btn.addEventListener('click', () => {
      if (!validateStep(currentStep)) return;
      if (currentStep < totalSteps) showStep(currentStep + 1);
    });
  });
  fullForm.querySelectorAll('.btn-prev').forEach(btn => {
    btn.addEventListener('click', () => {
      clearStepErrors();
      if (currentStep > 1) showStep(currentStep - 1);
    });
  });

  // ────────────────────────────────────────────────
  // Enter 鍵：全表單唯一的 submit 鈕在第 9 區，HTML implicit submission 會直接打到它，
  // 客戶在 B 區按 Enter（或手機鍵盤的「送出／Go」）就會被彈到第 5 區、無聲跳過 C/D。
  // 非第 9 區時一律改成「下一步」語意；textarea 要能正常換行。
  // ────────────────────────────────────────────────
  fullForm.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    if (e.target.tagName === 'TEXTAREA') return;
    if (currentStep === 9) return;
    e.preventDefault();
    if (validateStep(currentStep) && currentStep < totalSteps) showStep(currentStep + 1);
  });

  // ────────────────────────────────────────────────
  // 互斥選項：C 區「無特殊狀況」／F 區「無需求」
  // 勾了互斥項 → 其餘同組取消 + disable；取消 → 全部恢復
  // ────────────────────────────────────────────────
  function wireExclusiveCheckbox(groupName, exclusiveValue) {
    const all = Array.from(fullForm.querySelectorAll(`input[type="checkbox"][name="${groupName}"]`));
    const exclusive = all.find(c => c.value === exclusiveValue);
    if (!exclusive) return;
    const others = all.filter(c => c !== exclusive);

    function sync() {
      const lock = exclusive.checked;
      others.forEach(c => {
        if (lock) c.checked = false;
        c.disabled = lock;
        const card = c.closest('.equip-card, label');
        if (card) card.classList.toggle('is-disabled', lock);
      });
    }

    exclusive.addEventListener('change', () => { sync(); syncEquipOther(); });
    // 勾任一其他項時，互斥項自動取消（防止兩邊同時成立）
    others.forEach(c => c.addEventListener('change', () => {
      if (c.checked && exclusive.checked) { exclusive.checked = false; sync(); }
    }));
    sync();
  }

  // F 區「其他」→ 展開文字輸入框
  const equipOtherWrap = document.getElementById('equip-other-wrap');
  const equipOtherInput = document.getElementById('equip-other-input');
  function syncEquipOther() {
    if (!equipOtherWrap) return;
    const other = fullForm.querySelector('input[name="equip"][value="other"]');
    const on = !!(other && other.checked && !other.disabled);
    equipOtherWrap.hidden = !on;
    if (!on && equipOtherInput) equipOtherInput.value = '';
  }
  fullForm.querySelectorAll('input[name="equip"]').forEach(c =>
    c.addEventListener('change', syncEquipOther));

  wireExclusiveCheckbox('cond', 'none');
  wireExclusiveCheckbox('equip', 'none');
  syncEquipOther();

  // ────────────────────────────────────────────────
  // 廚衛自動鎖定（v3：屋齡 < 15 強制 N；新成屋一律 N）
  // ────────────────────────────────────────────────
  // 鎖定期間先把使用者原本的答案收起來，解鎖時原樣還他。
  // 沒有這段的話：使用者先點新成屋（系統強制「否」）、再改回老屋，
  // 廚房會被悄悄留成「否」，少算 27–45 萬，而且不會出現在未填清單裡。
  let kitchenForcedByLock = false;
  let kitchenPreLockValue = '';
  function autoLockKitchenByAge() {
    const age = parseInt(fullForm.age.value, 10);
    const caseType = deriveCaseType(
      fullForm.querySelector('input[name="houseForm"]:checked')?.value || 'apartment', age);
    const kitchenYes = fullForm.querySelector('input[name="kitchen"][value="yes"]');
    const kitchenNo  = fullForm.querySelector('input[name="kitchen"][value="no"]');
    if (!kitchenYes || !kitchenNo) return;
    const forceN = caseType === 'new_house' || (Number.isFinite(age) && age < 15);
    if (forceN) {
      if (!kitchenForcedByLock) {
        kitchenPreLockValue = rawValue('kitchen'); // '' ＝ 使用者尚未作答
        kitchenForcedByLock = true;
      }
      kitchenNo.checked = true;
      kitchenYes.disabled = true;
    } else {
      kitchenYes.disabled = false;
      if (kitchenForcedByLock) {
        kitchenYes.checked = kitchenPreLockValue === 'yes';
        kitchenNo.checked  = kitchenPreLockValue === 'no';
        kitchenForcedByLock = false;
        kitchenPreLockValue = '';
      }
    }
  }
  fullForm.querySelectorAll('input[name="houseForm"]').forEach(r =>
    r.addEventListener('change', autoLockKitchenByAge));
  fullForm.querySelectorAll('input[name="houseForm"], input[name="designType"]').forEach(r =>
    r.addEventListener('change', updateScopeVisibility));
  updateScopeVisibility();   // 開頁時先算一次（兩題都還沒選＝不是專人評估，正常顯示）
  fullForm.age.addEventListener('change', autoLockKitchenByAge);

  // ────────────────────────────────────────────────
  // 收集表單資料 → estimate inputs
  // ────────────────────────────────────────────────
  // collectQuickInputs 已移除（quick form 改為 landing.html）

  function collectFullInputs() {
    const f = fullForm;
    const conditions = Array.from(f.querySelectorAll('input[name="cond"]:checked')).map(c => c.value);
    const largeEquipment = Array.from(f.querySelectorAll('input[name="equip"]:checked')).map(c => c.value);
    const age = parseInt(f.age.value, 10);
    const houseForm = f.querySelector('input[name="houseForm"]:checked')?.value || 'apartment';
    const designType = f.querySelector('input[name="designType"]:checked')?.value || '';
    const consult   = GLNEstimate.needsConsult(houseForm, designType);
    // 專人評估的案子不估價：施作範圍那題已隱藏，案型也不該捏一個住宅的出來。
    // 兩者都送空字串，Sheet 與 Notion 就會留白而不是顯示客戶沒選過的值。
    const scope     = consult ? '' : (f.querySelector('input[name="scope"]:checked')?.value || 'full');
    const caseType  = consult ? '' : deriveCaseType(houseForm, age);

    const val = (name) => (f.elements[name] ? f.elements[name].value : '');

    // ─── 未填題目盤點 ───
    // 只要 OPTIONAL_TRACKED 的題目留白就記一筆；填 0 不算未填（numOrNull / isAnswered 都用
    // trim() === '' 判空，不用 falsy）。這份清單同時餵給：結果頁備註區、信心度 missing_answers。
    const bathFree = Number.isFinite(age) && PARAMS && age < PARAMS.bathroom_addon.age_threshold; // 跟 calcBathroom 同一條線
    const missingAnswers = OPTIONAL_TRACKED
      .filter(d => d.trackMissing !== false && !isAnswered(d.name))
      .map(d => ({
        step: d.step,
        section: STEP_TITLES[d.step] || '',
        label: d.label,
        defaultLabel: bathFree && FIT_FREE_LABEL[d.name] || d.defaultLabel
      }));

    // 選填欄位取值：null（＝留白）才走預設值，0 一律尊重使用者填的 0
    const roomsVal   = numOrNull('rooms');
    const bathRenoV  = numOrNull('bathRenovate');
    const bathNewV   = numOrNull('bathNew');
    const regWinV    = numOrNull('regularWindows');
    const balWinV    = numOrNull('balconyWindows');
    const kitchenRaw = rawValue('kitchen');

    return {
      caseType,
      houseForm,
      scope,
      age,
      ping: parseFloat(f.ping.value),
      county: f.county.value,
      conditions,
      style: f.querySelector('input[name="styleLevel"]:checked')?.value || 'local',
      rooms: roomsVal == null ? 3 : roomsVal,
      floors: numOrNull('floors') == null ? 2 : numOrNull('floors'),
      balconies: parseInt(val('balconies'), 10) || 0,
      // 未選＝未回答，預設「是（翻新）」，與改版前的預設勾選一致
      hasKitchen: kitchenRaw === '' ? !bathFree : kitchenRaw === 'yes',
      bathroomsRenovate: bathRenoV == null ? (bathFree ? 0 : 2) : bathRenoV,
      bathroomsNew: bathNewV == null ? 0 : bathNewV,
      regularWindows: regWinV == null ? 0 : regWinV,
      balconyWindows: balWinV == null ? 0 : balWinV,
      largeEquipment,
      smartHome: f.querySelector('input[name="smartHome"]:checked')?.value || 'none',
      missingAnswers,
      meta: {
        equipOther: val('equipOther'),
        name: f.name.value,
        phone: tidy(f.phone.value),
        email: tidy(f.email.value),
        lineId: val('lineId'),
        source: f.source.value,
        contactPref: f.contactPref.value,
        referral: f.referral.value,
        address: f.address.value,
        lastReno: f.lastReno.value,
        styleElements: val('styleElements'),
        styleAvoid: f.styleAvoid.value,
        budgetExpected: f.budgetExpected.value,
        budgetFlex: f.budgetFlex.value,
        startMonth: f.startMonth.value,
        moveInMonth: f.moveInMonth.value,
        designType: designType,
        designNeeds: f.designNeeds.value,
        floor: val('floor'),
        elevator: val('elevator'),
        layoutNow: val('layoutNow'),
        pressure: val('pressure'),
        kitchenFreq: val('kitchenFreq'),
        specialNeed: val('specialNeed'),
        members: f.members.value,
        storage: f.storage.value,
        serviceScope: f.serviceScope.value,
        siteVisit: f.querySelector('input[name="siteVisit"]:checked')?.value,
        notes: f.notes.value,
        photoCounts: {} // 表單不收照片，客人加 LINE 後傳（Carol 12/29）。欄位留著，後端的「照片數」會是 0
      }
    };
  }

  // ────────────────────────────────────────────────
  // 顯示結果 Modal — 預算分配建議報告
  // ────────────────────────────────────────────────
  const modal = document.getElementById('result-modal');
  const resultBody = document.getElementById('result-body');
  document.getElementById('modal-close').addEventListener('click', () => modal.hidden = true);
  modal.addEventListener('click', (e) => { if (e.target === modal) modal.hidden = true; });

  // ────────────────────────────────────────────────
  // Gated 資源卡：點擊 → 滾到表單區 + 顯示 toast 提示
  // ────────────────────────────────────────────────
  document.querySelectorAll('.resource-card-gated').forEach((card) => {
    card.addEventListener('click', (e) => {
      e.preventDefault();
      // 滾到表單區
      const target = document.getElementById('mode-full');
      if (target) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
      // 顯示提示
      showGatedToast();
    });
  });

  function showGatedToast() {
    let toast = document.getElementById('gated-toast');
    if (!toast) {
      toast = document.createElement('div');
      toast.id = 'gated-toast';
      toast.className = 'gated-toast';
      toast.innerHTML = '🔒 完成下方預算分配填寫，<br>即可解鎖兩份精選資源。';
      document.body.appendChild(toast);
    }
    toast.classList.remove('hide');
    void toast.offsetWidth; // restart animation
    toast.classList.add('show');
    clearTimeout(toast._timer);
    toast._timer = setTimeout(() => {
      toast.classList.remove('show');
      toast.classList.add('hide');
    }, 3500);
  }

  function fmt(n) { return Number(n).toLocaleString('zh-TW'); }

  // 使用者自由輸入的文字會進 innerHTML，一律先跳脫
  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, c => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[c]));
  }

  // 7 大類 metadata（廚房+衛浴已合併為廚衛設備）
  const CAT_META = {
    '基礎工程': { icon: '🧱', desc: '拆除／泥作／水電／防水／磁磚／鋁窗', diff: '屋齡愈大、漏水壁癌、管線重拉差異最大' },
    '裝修工程': { icon: '🪵', desc: '木作／油漆／系統櫃／石材／木地板', diff: '風格層級差異最大' },
    '冷氣':     { icon: '❄️',  desc: '依房間數估台數', diff: '幾乎不浮動，依房數固定' },
    '大型設備': { icon: '⚙️',  desc: '全熱／淨水／軟水／除濕／熱泵／太陽能', diff: '勾選與否差異最大；透天又比大樓高' },
    '智能家電': { icon: '🏠', desc: '照明／窗簾／空調／影音／中控／安防', diff: '從基礎到全屋中控差異很大' },
    '廚衛設備': { icon: '🚿', desc: '廚房 + 衛浴設備', diff: '進口和國產價差非常大，磁磚等材料和設備的選擇也會影響價格' },
    '窗戶':     { icon: '🪟', desc: '鋁窗汰換（一般窗 + 落地窗）', diff: '看扇數；老屋常需全換' }
  };

  // 把後端回傳的 8 類合併為 7 類（廚房+衛浴）
  function mergeKitchenBath(cat) {
    const merged = {};
    for (const [k, v] of Object.entries(cat || {})) {
      if (k === '廚房設備' || k === '衛浴設備') {
        merged['廚衛設備'] = (merged['廚衛設備'] || 0) + v;
      } else {
        merged[k] = v;
      }
    }
    return merged;
  }

  // ────────────────────────────────────────────────
  // 把線索送到 GAS（fire-and-forget；失敗也不擋使用者）
  // ────────────────────────────────────────────────
  function sendLead(inputs, result) {
    if (!LEAD_ENDPOINT) {
      console.warn('[GLN] LEAD_ENDPOINT 未設定，跳過資料回傳。');
      return Promise.resolve({ skipped: true });
    }
    // ─── GAS 相容：不新增欄位 ───
    // google-apps-script.gs 的 HEADERS 是固定 46 欄，加欄位需要 Carol 重新部署 Apps Script，
    // 所以這裡把新資料併進「既有欄位」：
    //   ① equipOther 文字 → 併入 largeEquipment 陣列（GAS 端 join('、') 會落在原本那一格）
    //   ② 樓層、電梯、現況格局、時間壓力、廚房使用頻率、特殊需求 → 併入 meta.notes
    //   ③ 未填題清單     → 併入 meta.notes，一定要放最後（GAS 用「［未填題目」切段）
    // 三者都只影響送出的 payload，不動用來計算的 inputs。
    const meta = inputs.meta || {};
    const largeEquipmentOut = (inputs.largeEquipment || []).slice();
    // GAS 端用 join('、') 寫成一格，所以「、」和「,」必須先換掉，
    // 否則客戶打「中央除塵、暖風機、地暖」會在 Sheet 變成 3 個獨立設備。
    const equipOtherClean = String(meta.equipOther || '')
      .replace(/[、,\n\r]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 60);
    if (equipOtherClean) {
      largeEquipmentOut.push(`其他：${equipOtherClean}`);
    }
    const missingList = inputs.missingAnswers || [];
    const missingNote = missingList.length
      ? `［未填題目（已用預設值估算）］${missingList.map(m => `${m.section} → ${m.label}：以${/^[0-9]/.test(m.defaultLabel) ? ' ' + m.defaultLabel + ' ' : '「' + m.defaultLabel + '」'}估算`).join('；')}`
      : '';
    const extraNote = [
      ['樓層 / 總樓層', meta.floor], ['電梯', meta.elevator], ['現況廳/衛/廚', meta.layoutNow],
      ['時間壓力', meta.pressure], ['廚房使用頻率', meta.kitchenFreq], ['特殊需求', meta.specialNeed]
    ].filter(([, v]) => v && String(v).trim()).map(([k, v]) => `【${k}】${String(v).trim()}`).join('\n');
    const notesOut = [meta.notes, extraNote, missingNote].filter(s => s && String(s).trim()).join('\n');

    const payload = {
      submittedAt: new Date().toISOString(),
      source: 'gln-quote-web',
      version: 'v3.4',
      inputs: {
        ...inputs,
        largeEquipment: largeEquipmentOut,
        meta: { ...meta, notes: notesOut }
      },
      // 專人評估的案子沒有金額（result 傳 null）。這裡一律填 null 不填 0，
      // 免得 Sheet 上看起來像「估了 0 元」。客戶其他答案照樣完整送出，名單不能流失。
      result: {
        clientRange: result ? result.clientRange : [null, null],
        total: result ? result.total : null,
        unitPrice: result ? result.unitPrice : null,
        confidence: result ? (result.confidence && result.confidence.label) : '需專人評估',
        confidenceScore: result ? (result.confidence && result.confidence.score) : null,
        categoryBreakdown: result ? result.categoryBreakdown : null
      }
    };
    // 用 text/plain 避開 GAS CORS preflight
    return fetch(LEAD_ENDPOINT, {
      method: 'POST',
      mode: 'no-cors',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(payload)
    }).then(() => ({ ok: true }))
      .catch(err => { console.error('[GLN] sendLead 失敗：', err); return { ok: false, err }; });
  }

  // ────────────────────────────────────────────────
  // 專人評估版結果頁（不給金額）
  // 客戶第 9 區已經填過姓名／電話／Email，資料也已送出，
  // 所以這裡是「已收到、會聯絡你」，不是再要一次聯絡方式。
  // ────────────────────────────────────────────────
  function showConsultResult(inputs) {
    const meta = inputs.meta || {};
    resultBody.innerHTML = `
      <p class="result-eyebrow">Personal Assessment</p>
      <h2 class="result-range consult-title">這類案子需要專人評估</h2>
      <p class="result-confidence">${escapeHtml(meta.designType || '')}</p>

      <div class="result-callout callout-consult">
        <p class="callout-lead">您選的案子類型（例如土地、自地自建、旅宿或商用空間）牽涉建築、結構或營業法規，<strong>工程範疇與住宅差異太大</strong>，用住宅的每坪基準價推算會給您一個誤導的數字。</p>
        <p class="callout-lead">與其給您一個不準的區間，我們寧可請設計師先了解您的基地與需求，再給實際可用的評估。</p>
      </div>

      <div class="result-section">
        <h4>我們已收到您的資料</h4>
        <div class="result-row"><span class="label">稱呼</span><span class="value">${escapeHtml(meta.name || '')}</span></div>
        <div class="result-row"><span class="label">聯絡電話</span><span class="value">${escapeHtml(meta.phone || '')}</span></div>
        <div class="result-row"><span class="label">設計需求</span><span class="value">${escapeHtml(meta.designType || '')}</span></div>
        <div class="result-row"><span class="label">房屋型態 / 屋齡</span><span class="value">${escapeHtml(HOUSE_FORM_LABELS[inputs.houseForm] || inputs.houseForm || '')}　·　${inputs.age} 年</span></div>
        <div class="result-row"><span class="label">所在區域 / 坪數</span><span class="value">${escapeHtml(inputs.county || '')}　·　${inputs.ping} 坪</span></div>
      </div>

      <div class="result-line-cta">
        <p class="result-line-eyebrow">🎁 LINE 好友限定</p>
        <p class="result-line-title">加 LINE 可以更快接上設計師</p>
        <p class="result-line-sub">專人會在<span class="nowrap">兩個工作日內</span>聯絡您。想更快談到，也可以直接加我們的官方 LINE：</p>
        <a href="https://lin.ee/YXt0syEs" target="_blank" rel="noopener" class="btn btn-line btn-line-lg">預約專人諮詢 →</a>
        <div class="line-photo">
          <p><b>照片要先加 LINE 才能傳。</b><br>傳基地或現況照片、圖面都可以，附上您填表的姓名。</p>
          <a href="https://lin.ee/YXt0syEs" target="_blank" rel="noopener" class="btn btn-line-outline">加 LINE 傳照片</a>
        </div>
        <p class="result-line-meta">官方 LINE ID：@glninterior　·　0910-859-525</p>
      </div>

      <div class="result-cta">
        <button class="btn btn-primary" onclick="window.print()">🖨️ 儲存成 PDF</button>
        <button class="btn btn-outline" onclick="document.getElementById('result-modal').hidden = true">關閉視窗</button>
        <p class="print-hint">按下後在列印視窗把「目的地」選成「另存為 PDF」，就能存下這份報告帶走。</p>
      </div>

      <p class="result-disclaimer">
        ⚠️ 這類案子的費用差異極大，須經現場勘查與需求釐清後才能提供報價。<br>
        本頁不提供預估區間，是為了避免給您一個不準確的參考值。
      </p>
    `;
    modal.hidden = false;
    modal.scrollTop = 0;
  }

  // params.json 的 strategy 是內部註記，不印給客人。變數多的兩級才多一句提醒
  const TIER_NOTES = { '中低': '建議先安排丈量', '低': '變數比較多，先當參考' };

  const SCOPE_LABELS = { full: '全屋', partial: '局部（主體 −20%）' };
  const HOUSE_FORM_LABELS = {
    apartment: '大樓',
    apartment_walkup: '公寓（無電梯）',
    townhouse: '透天',
    land: '土地',
    other: '其他'
  };

  // 列印或存 PDF 前把收合的內容都打開，印完還原
  let folded = [];
  const unfold = () => { const c = resultBody.querySelectorAll('details:not([open])'); if (c.length) { folded = [...c]; folded.forEach(d => { d.open = true; }); } };
  window.addEventListener('beforeprint', unfold);
  window.addEventListener('afterprint', () => { folded.forEach(d => { d.open = false; }); folded = []; });

  function showResult(inputs, result, isQuick) {
    const meta = inputs.meta || {};
    const OPEN = window.innerWidth >= 768 ? ' open' : ''; // 手機先收合，電腦和列印時展開
    const conf = result.confidence;
    const b = result.breakdown;
    const caseLabel = (PARAMS.case_type.options.find(o => o.key === inputs.caseType) || {}).label || inputs.caseType;
    const styleLabel = (PARAMS.style_factor.options.find(o => o.key === inputs.style) || {}).label || inputs.style;

    // 屋況加成顯示
    const conditionLabels = (PARAMS.condition_adjustment.options || [])
      .filter(o => inputs.conditions.includes(o.key))
      .map(o => o.label)
      .join('、') || '（無）';

    // 丈量提案費用（依坪數 + 透天）
    const isTownhouse = inputs.caseType === 'townhouse_mid' || inputs.caseType === 'townhouse_old';
    // 照品牌手冊（Carol 2026-12-29）：45 坪以下 1 萬；超過 45 坪或透天 2 萬；100 坪以上 5 萬
    const measureFeeLabel = inputs.ping >= 100 ? '50,000 元' : (inputs.ping > 45 || isTownhouse) ? '20,000 元' : '10,000 元';

    // ─── 價格未定設備註記（充電樁 / Powerwall、其他）───
    // 這些項目金額計 0、不進區間，只在「大型設備」區塊列一行說明，避免亂報。
    const equipNotes = result.largeEquipmentNotes || [];
    const equipNoteHtml = equipNotes.map(n => {
      const extra = (n.key === 'other' && meta.equipOther && meta.equipOther.trim())
        ? `（${escapeHtml(meta.equipOther.trim())}）` : '';
      return `<p class="cat-note">📌 <b>${n.label}${extra}</b>：${n.note}。</p>`;
    }).join('');

    // ─── 7 大類視覺化分區（廚衛已合併）───
    const cat = mergeKitchenBath(result.categoryBreakdown);
    const catEntries = Object.entries(cat).filter(([k, v]) => v > 0);
    const catTotal = catEntries.reduce((s, [, v]) => s + v, 0) || 1;
    const maxCat = Math.max(...catEntries.map(([, v]) => v), 1);
    const catVizHtml = catEntries.map(([k, v]) => {
      const m = CAT_META[k] || { icon: '·', desc: '', diff: '' };
      const widthPct = Math.max(2, Math.round(v / maxCat * 100));
      const pct = Math.round(v / catTotal * 100);
      const note = (k === '大型設備') ? equipNoteHtml : '';
      return `
        <div class="cat-bar">
          <div class="cat-bar-head">
            <span class="cat-icon">${m.icon}</span>
            <span class="cat-name">${k}</span>
            <span class="cat-amount">NT$ ${fmt(v)} 萬　<small class="cat-pct">(${pct}%)</small></span>
          </div>
          <div class="cat-bar-track"><div class="cat-bar-fill" style="width:${widthPct}%"></div></div>
          <p class="cat-desc">${m.desc}</p>
          ${note}
        </div>`;
    }).join('');

    // 若「大型設備」金額為 0（只勾了價格未定項目），上面那根長條不會出現，
    // 註記就會跟著消失 → 另外補一個純註記卡，確保使用者一定看得到。
    const hasEquipBar = catEntries.some(([k]) => k === '大型設備');
    const equipNoteStandalone = (!hasEquipBar && equipNoteHtml) ? `
      <div class="cat-bar cat-bar-noteonly">
        <div class="cat-bar-head">
          <span class="cat-icon">⚙️</span>
          <span class="cat-name">大型設備</span>
          <span class="cat-amount cat-amount-tbd">依預算評估</span>
        </div>
        ${equipNoteHtml}
      </div>` : '';

    // ─── 未填題目備註（已用預設值估算）───
    const missingList = inputs.missingAnswers || [];
    let missingBlock = '';
    if (missingList.length) {
      const rows = missingList.map(x => {
        const d = /^[0-9]/.test(x.defaultLabel)
          ? `以 <span class="nowrap">${x.defaultLabel}</span>估算`
          : `以「${x.defaultLabel}」估算`;
        return `<li>${x.label}：${d}</li>`;
      }).join('');
      missingBlock = `
        <div class="result-callout callout-missing">
          <h3>有 ${missingList.length} 項沒填，先用預設值估算</h3>
          <p class="callout-lead">因此金額範圍會比較寬，上面的信心度不受影響。補填後會更準，實際金額以現勘為準。</p>
          <details class="fold-in"${OPEN}><summary>看是哪 ${missingList.length} 項</summary><ul class="missing-list">${rows}</ul></details>
        </div>
      `;
    }

    // ─── 30 年+ 屋齡基本三項建議（除非近 10 年內已更新）───
    let oldHouseBlock = '';
    const lastReno = parseInt(meta.lastReno, 10);
    const recentlyRenovated = Number.isFinite(lastReno) && lastReno > 0 && lastReno <= 10;
    if (inputs.age >= 30 && !recentlyRenovated) {
      oldHouseBlock = `
        <div class="result-callout callout-recommend">
          <div class="callout-head">
            <span class="callout-icon">🛠️</span>
            <h3>30 年以上的房子，這三項要一起做</h3>
          </div>
          <p class="callout-lead">屋齡 <b>${inputs.age} 年</b>，建議衛浴打除、全屋防水、管線全換都要做，這次的金額也照這三項來估。</p>
          <p class="callout-foot">近年更新過的話，請寫在「其他補充」，現場丈量時設計師會確認哪些可以保留，再調整金額。</p>
        </div>
      `;
    }

    if (inputs.age >= 30 && recentlyRenovated) {
      oldHouseBlock = `
        <div class="result-callout callout-recommend">
          <div class="callout-head">
            <span class="callout-icon">🛠️</span>
            <h3>您 ${lastReno} 年前裝修過</h3>
          </div>
          <p class="callout-lead">這次的金額還是照整間重做來估，沒有先扣掉已經更新的部分。現場丈量時，設計師會確認防水、管線和衛浴哪些可以保留，再調整金額。</p>
        </div>
      `;
    }

    // ─── 屋齡未滿 15 年：廚衛沿用現有。客人有填要做廁所時，要講清楚沒算進去 ───
    // 未滿 15 年不計廚房和廁所：有填要做就提醒還沒算，沒填也在金額下面寫一行
    let bathBlock = '', scopeLine = '';
    if (inputs.age < PARAMS.bathroom_addon.age_threshold) {
      const bath = [inputs.bathroomsRenovate > 0 && `翻新 ${inputs.bathroomsRenovate} 間廁所`, inputs.bathroomsNew > 0 && `新增 ${inputs.bathroomsNew} 間廁所`].filter(Boolean);
      const want = bath.concat(inputs.hasKitchen ? '翻新廚房' : []);
      if (!want.length) scopeLine = '<p class="result-scope">屋齡未滿 15 年，這個金額沿用現有的廚房和廁所，不含翻新費用。</p>';
      else bathBlock = `
        <div class="result-callout callout-missing">
          <h3>${[inputs.hasKitchen && '廚房', bath.length && '廁所'].filter(Boolean).join('和')}的費用還沒算進來</h3>
          <p class="callout-lead">您填了${want.join('、')}。屋齡未滿 15 年，這次先以沿用現有廚衛估算，金額不含這部分，現場丈量後再另外報給您。</p>
        </div>
      `;
    }

    // ─── 預算超出怎麼辦（柔性版，不揭內部倍數）───
    let budgetBlock = '';
    const budgetCap = parseInt(meta.budgetExpected, 10);
    if (budgetCap && budgetCap > 0 && budgetCap < result.clientRange[0]) {
      budgetBlock = `
        <div class="result-callout callout-warn">
          <div class="callout-head">
            <span class="callout-icon">⚠️</span>
            <h3>預算超出該怎麼辦？</h3>
          </div>
          <p class="callout-lead">您期待的工程預算 <b>${fmt(budgetCap)} 萬</b>，預算分配建議下限 <b>${fmt(result.clientRange[0])} 萬</b>。先別緊張，這部分可以一起討論。</p>
          <p class="callout-foot">💡 設計階段我們會做預算的討論控管，也會協助設計及工程優化符合需求，更會引導及給予專業的評估建議。</p>
        </div>
      `;
    }

    // ─── GLV 推薦（新成屋總價 < GLN 接案門檻 150 萬）───
    let glvBlock = '';
    const GLN_MIN_PROJECT = 150;
    if (inputs.caseType === 'new_house' && result.total < GLN_MIN_PROJECT) {
      glvBlock = `
        <div class="result-callout callout-glv">
          <div class="callout-head">
            <span class="callout-icon">💡</span>
            <h3>考慮我們的姐妹品牌 GLV</h3>
          </div>
          <p class="callout-lead">您的預估總價 <b>${fmt(result.total)} 萬</b>，低於 GLN 設計工程最低接案門檻 <b><span class="nowrap">${GLN_MIN_PROJECT} 萬</span></b>。</p>
          <p class="callout-lead"><strong>GLV</strong> 是 GLN 旗下的全屋訂製系統櫃品牌——無最低坪數限制、無 <span class="nowrap">150 萬</span>門檻，保留好感的工法與品質：</p>
          <ul class="value-list">
            <li>✅ 全屋訂製方案 <span class="nowrap">NT$ 50 萬</span> 起</li>
            <li>✅ 歐美精緻系統櫃 <span class="nowrap">NT$ 30 萬</span> 起</li>
            <li>✅ 全程 GLN 同一團隊監工，品質一致</li>
          </ul>
          <p class="callout-foot">💡 私訊我們的客服「想了解 GLV 系統櫃方案」，我們會安排 GLV 設計師專人接洽。</p>
        </div>
      `;
    }

    // ─── 信心度 reasons ───
    const reasonHtml = (conf.reasons || []).map(r => {
      // 未填題數不影響等級，只拉寬區間 → 顯示「區間 ±N%」而不是分數，避免看起來像被扣分
      if (r.widenPct) {
        return `<li class="reason bad"><span class="reason-factor">${r.factor}</span><span class="reason-detail">${r.detail}</span><span class="reason-score nowrap">區間 ±${r.widenPct}%</span></li>`;
      }
      const sign = r.score > 0 ? '+' : '';
      const cls = r.score > 0 ? 'good' : (r.score < 0 ? 'bad' : '');
      return `<li class="reason ${cls}"><span class="reason-factor">${r.factor}</span><span class="reason-detail">${r.detail}</span><span class="reason-score">${sign}${r.score}</span></li>`;
    }).join('');

    // ─── 為什麼會有價差（教育區）───
    const visibleCats = catEntries.map(([k]) => k);
    const diffRows = visibleCats.map(k => {
      const m = CAT_META[k];
      return m ? `<li><b>${m.icon} ${k}</b>　${m.diff}</li>` : '';
    }).join('');

    const fold = (title, note, html) => `
      <details class="result-section fold"${OPEN}>
        <summary><h4>${title}</h4>${note ? `<span class="fold-note">${note}</span>` : ''}</summary>
        ${html}
      </details>`;
    const tierName = conf.label.replace(/^\S+\s*/, '');

    resultBody.innerHTML = `
      <!-- ① 金額 -->
      <p class="result-eyebrow">Your Estimated Range</p>
      <h2 class="result-range">NT$ ${fmt(result.clientRange[0])} – ${fmt(result.clientRange[1])} 萬</h2>
      <p class="result-confidence">估算信心度 ${conf.label}${TIER_NOTES[tierName] ? '　·　' + TIER_NOTES[tierName] : ''}</p>
      ${scopeLine}

      ${missingBlock}
      ${bathBlock}
      ${oldHouseBlock}
      ${budgetBlock}
      ${glvBlock}

      <!-- ② 分類金額 -->
      <div class="result-section">
        <h4>預算分配</h4>
        <div class="cat-bars">${catVizHtml}${equipNoteStandalone}</div>
      </div>

      <!-- ③ 預約 -->
      <div class="result-line-cta">
        <p class="result-line-title">預約專人諮詢</p>
        <p class="result-line-sub">專人會在<span class="nowrap">兩個工作日內</span>回覆您，線上評估 <span class="nowrap">30 分鐘</span>免費。${meta.lineId
          ? `已收到您的 LINE ID <strong>${escapeHtml(meta.lineId)}</strong>，會`
          : '加 LINE 並留言「預算分配表」，'}一併送上依您案型整理的<strong>必檢測工程清單</strong>。</p>
        <a href="https://lin.ee/YXt0syEs" target="_blank" rel="noopener" class="btn btn-line btn-line-lg">預約專人諮詢 →</a>
        <div class="line-photo">
          <p><b>照片要先加 LINE 才能傳。</b><br>傳漏水、壁癌、廚房、廁所和喜歡的風格圖，附上您填表的姓名。</p>
          <a href="https://lin.ee/YXt0syEs" target="_blank" rel="noopener" class="btn btn-line-outline">加 LINE 傳照片</a>
        </div>
        <p class="result-line-meta">官方 LINE ID：@glninterior　·　0910-859-525</p>
      </div>

      <!-- ④ 其餘內容：手機收合，點開看 -->
      ${fold('費用組成', `預估總價 ${fmt(result.total)} 萬`, `
        <div class="result-row"><span class="label">每坪單價${inputs.scope === 'partial' ? '<span class="row-note">已含局部折扣</span>' : ''}</span><span class="value">${result.unitPriceEffective} 萬</span></div>
        <div class="result-row"><span class="label">工程小計</span><span class="value">${fmt(result.engineeringSubtotal)}</span></div>
        <div class="result-row"><span class="label">設計費</span><span class="value">${result.designFee}（${b.designFeePerPing}/坪 × ${b.designPing} 坪）</span></div>
        <div class="result-row"><span class="label">監工費（10%）</span><span class="value">${result.supervisionFee}</span></div>
        <div class="result-row"><span class="label">稅金（5%）</span><span class="value">${result.tax}</span></div>
        <div class="result-row total"><span class="label">預估總價</span><span class="value">NT$ ${fmt(result.total)} 萬</span></div>`)}

      ${fold('下一步：丈量提案', measureFeeLabel, `
        <ul class="value-list">
          <li>✅ 設計師及總監現場丈量 <span class="nowrap">2–4 小時</span>，確認屋況及需求</li>
          <li>✅ 量身製作 2–4 週的提案（預算／風格／平面規劃）</li>
          <li>✅ 提案會議：討論平面格局、設計方向和預算<br><small>＊報告僅供現場討論使用</small></li>
          <li>✅ <b>簽設計約後丈量費全額折抵設計費</b></li>
        </ul>
        <p class="callout-foot">收費是為了<b>確保雙方有誠意合作</b>，並保障已簽約客戶的服務品質（設計師 90% 工時須留給簽約客戶）。</p>`)}

      ${fold('您的房屋摘要', `${inputs.ping} 坪　·　${inputs.age} 年`, `
        <div class="result-row"><span class="label">案型<span class="row-note">依屋齡與房屋型態判定</span></span><span class="value">${caseLabel}</span></div>
        <div class="result-row"><span class="label">房屋型態 / 施作範圍</span><span class="value">${HOUSE_FORM_LABELS[inputs.houseForm] || inputs.houseForm || ''}　·　${SCOPE_LABELS[inputs.scope] || inputs.scope || ''}</span></div>
        <div class="result-row"><span class="label">屋齡 / 坪數</span><span class="value">${inputs.age} 年　·　${inputs.ping} 坪</span></div>
        <div class="result-row"><span class="label">所在區域</span><span class="value">${inputs.county}</span></div>
        <div class="result-row"><span class="label">屋況</span><span class="value">${conditionLabels}</span></div>
        <div class="result-row"><span class="label">設計風格</span><span class="value">${styleLabel}</span></div>`)}

      ${fold('為什麼是這個信心度', tierName, `
        <p class="result-conf-meta">金額範圍 ${conf.lowerPct}% / +${conf.upperPct}%　·　信心分 ${conf.score >= 0 ? '+' : ''}${conf.score}</p>
        <ul class="reason-list">${reasonHtml}</ul>`)}

      ${fold('為什麼同坪數會有價差', '', `
        <p class="section-sub">同樣 30 坪，可能 200 萬也可能 600 萬。差異主要在這幾個地方：</p>
        <ul class="diff-list">${diffRows}</ul>
        <p class="diff-foot">→ 現場勘查後，我們會依照屋況、環境及需求，給您更準確的預算範圍及提案。<br><b>設計流程後會有詳細報價書。</b></p>`)}

      <!-- ⑤ 解鎖資源 -->
      <div class="result-section result-gifts">
        <h4>為您解鎖兩份資源</h4>
        <a href="https://canva.link/j3xqsy8targlex8" target="_blank" rel="noopener"><b>老屋翻新／自地自建精華版</b><span>必做工程、預算配置、補強或重建</span></a>
        <a href="https://canva.link/jmde00ye6wnhj1y" target="_blank" rel="noopener"><b>2026 老宅延壽補助懶人包</b><span>申請條件、金額、流程與文件</span></a>
      </div>

      <div class="result-cta">
        <button class="btn btn-primary" id="btn-pdf">🖨️ 儲存成 PDF</button>
        <button class="btn btn-outline" onclick="document.getElementById('result-modal').hidden = true">關閉視窗</button>
        <p class="print-hint">在列印視窗把「目的地」選成「另存為 PDF」，收合的內容也會一起存下來。</p>
      </div>

      <!-- ⑥ 免責 -->
      <p class="result-disclaimer">
        ⚠️ 本預算建議為初步參考區間，依您填寫的資料和 GLN 過往案例的每坪基準價推算，實際金額會因屋況、材料和施工難度調整，以現場勘查後的正式報價單為準。<br>
        金額含冷氣和您勾選的設備，不含活動家具、軟裝和其他家電採購（除非另行討論）。
      </p>
    `;
    document.getElementById('btn-pdf').onclick = () => { unfold(); window.print(); };

    modal.hidden = false;
    modal.scrollTop = 0;
  }

  // ────────────────────────────────────────────────
  // 送出 — 完整模式（quick 模式已改為 landing.html）
  // ────────────────────────────────────────────────
  fullForm.addEventListener('submit', (e) => {
    e.preventDefault();
    if (!PARAMS) { alert('參數尚未載入，請稍候。'); return; }

    // 第二道防呆：任何非第 9 區觸發的 submit（Enter、手機鍵盤 Go、程式誤觸）
    // 都不當成「送出」，改成前進一區，避免客戶被彈過中間區塊。
    if (currentStep !== 9) {
      if (validateStep(currentStep) && currentStep < totalSteps) showStep(currentStep + 1);
      return;
    }

    // 全表掃描必填（含前面區塊）。缺什麼就跳回那一區、捲到那一題、講清楚哪一區哪一段，
    // 不再只丟一句「表單資料不完整」。
    const problem = firstProblemAll();
    if (problem) {
      if (problem.desc.step !== currentStep) showStep(problem.desc.step, true);
      // 直接同步呼叫：showStep 只是切 class，版面立即可量。
      // 不用 requestAnimationFrame——分頁在背景時 rAF 會被凍結，提示就永遠不會出現。
      showFieldError(problem);
      return;
    }

    const inputs = collectFullInputs();

    // 土地／其他型態、自地自建／旅宿／商用：沒有估價模型，硬套住宅係數會報出
    // 誤導客戶的數字。改走「專人評估」——不給金額，但答案照樣完整送出。
    if (GLNEstimate.needsConsult(inputs.houseForm, inputs.meta.designType)) {
      showConsultResult(inputs);
      sendLead(inputs, null);
      console.log('[GLN] 專人評估留資：', { inputs });
      return;
    }

    try {
      const result = GLNEstimate.estimate(PARAMS, inputs);
      showResult(inputs, result, false);
      sendLead(inputs, result); // 不擋畫面
      console.log('[GLN] 完整預算分配：', { inputs, result });
    } catch (err) {
      console.error(err);
      alert('預算分配計算失敗：' + err.message);
    }
  });

})();
