/**
 * GLN 預算分配表 — 線索接收 Web App
 * --------------------------------------------------------
 * 部署方式：
 *   1. 開新 Google Sheet，命名「GLN_預算分配表_線索」
 *   2. 工具 → 指令碼編輯器，貼入本檔全部程式碼
 *   3. 上方腳本屬性將 SHEET_ID 換成你的 Sheet ID（URL 中 /d/ 後面那段）
 *   4. 部署 → 新增部署作業 → 類型「網頁應用程式」
 *      - 執行身分：我（carol@goodlivingnotes.com）
 *      - 存取權：任何人（不需登入）
 *   5. 複製產生的 Web App URL → 貼到 web/config.json 的 leadEndpoint
 *   6. 第一次提交時會自動建表頭，後續每筆 append 一列
 *
 * 月報自動化：
 *   執行 setupMonthlyTrigger() 一次，之後每月 1 日早上 9 點
 *   自動產生上月統計 → 寫入「月報統計」分頁 + Email Carol
 */

// ===== 設定區（請依實際情況修改） =====
const SHEET_ID           = '1KA6ykh3QmmGggudtqkcZ1mN6mrb1q8rEU5N6euIltTw';
const SHEET_NAME         = '線索';          // 主站完整表單
const LANDING_SHEET_NAME = '落地頁診斷';   // 落地頁簡短診斷
const STATS_SHEET_NAME   = '月報統計';     // 每月自動寫入
const NOTIFY_EMAIL       = 'carol@goodlivingnotes.com';
// 送出當下那封「[GLN 新線索]」通知信。2026-08-31 查出這條路徑會間歇性靜默遺失
// （10 次只到 3 次，原因未明），而且與同步寄出的完整報告重複，故關閉。
// 想恢復即時通知就改回 true——但要知道它不可靠。
const NOTIFY_ON_SUBMIT   = false;
// ====================================

// 主站完整表單表頭
// ⚠️ 新欄位一律加在陣列最尾端（「完整 JSON」之後），勿插中間以免錯位既有資料。
//    2026-08-31 修正：舊註解寫「加在完整 JSON 之前」是錯的——ensureHeaders()
//    發現表頭不同會整列覆寫，但既有資料列不會跟著搬，插在中間會讓舊資料整排錯開。
const HEADERS = [
  '時間戳記', 'Email', '姓名', '電話', '案型', '屋齡', '坪數', '縣市',
  '預估區間下限(萬)', '預估區間上限(萬)', '預估總價(萬)', '每坪單價(萬)',
  '信心度', '信心分數', '期待預算(萬)', '預算彈性', '開工月', '入住時間',
  '屋況加成', '風格層級', '房數', '樓層數', '陽台數',
  '翻新衛浴', '新增衛浴', '是否含廚房', '一般窗', '落地窗',
  '大型設備', '智能家電', '上次裝修',
  '喜歡/必要的元素', '想避開', '設計需求', '居住成員', '收納需求', '服務範圍',
  '希望現勘', '其他備註', '認識管道', '聯絡偏好', '推薦碼',
  '地址', '照片數', 'LINE ID', '設計需求類型', '完整 JSON',
  // ⚠️ 新欄位一律加在這裡（最尾端），不要插進上面既有的順序裡。
  // ensureHeaders() 發現表頭不同就整列覆寫，但既有資料列不會跟著搬，
  // 插在中間會讓所有舊資料整排錯開一格。加在尾端則舊列只是留白。
  '房屋型態', '施作範圍'
];

// 房屋型態（主站完整表單用）
// 🔴 與 FORM_LABELS（落地頁）**同名不同義**，不可互換：
//    落地頁 houseForm='apartment' ＝ 公寓（5 層以下、無電梯）
//    主表單 houseForm='apartment' ＝ 大樓（有電梯），無電梯的是 'apartment_walkup'
//    兩者各自綁死在 handleLandingLead / buildRow，別把任一張表拿去對另一邊的值。
const HOUSE_FORM_LABELS_ZH = {
  apartment:        '大樓',
  apartment_walkup: '公寓（無電梯）',
  townhouse:        '透天',
  land:             '土地',
  other:            '其他'
};

// 施作範圍：會實際改變金額（局部只折主體 −20%），所以要看得見
const SCOPE_LABELS_ZH = { full: '全屋', partial: '局部' };
// ⚠️ 下面 buildCustomerNote_ 用 `rec.workScope.indexOf('局部') === 0` 判斷要不要註記折扣，
//    標籤如果再改字，記得回頭看那一行。

// 案型中文。與 params.json 的 case_type label 同步（2026-08-31 分界由 25 年改成 20 年）。
// 🔴 放在 A 區是刻意的：A 區的 sendNotification 與 B 區的 Notion 同步都要用它。
//    放在 B 區的話，只替換 A 區就會得到一個 ReferenceError（實測過）。
const CASE_TYPE_LABELS = {
  new_house:     '新成屋 / 預售客變',
  midage:        '新古屋（5–20 年，大樓/公寓）',
  old_house:     '中古／老屋（20 年+，大樓/公寓）',
  townhouse_mid: '透天（5–20 年）',
  townhouse_old: '透天老屋（20 年+）'
};

// 落地頁診斷表頭
const LANDING_HEADERS = [
  '時間戳記', '來源', '坪數', '屋齡', '房屋形態', '縣市',
  '最焦慮的事', '預計搬入', '預算帶',
  '粗估區間下限(萬)', '粗估區間上限(萬)'
];

// 中文對照表
const WORRY_LABELS = {
  budget:        '超出預算',
  timeline:      '工程延誤',
  communication: '設計師溝通不良',
  quality:       '基礎工程品質看不出來',
  noresponse:    '出問題找不到人',
  hidden:        '住進去後才發現問題'
};
const MOVEIN_LABELS = {
  '3m':  '3 個月內',
  '6m':  '3–6 個月',
  '12m': '6–12 個月',
  '1y+': '1 年以上'
};
const BUDGET_LABELS = {
  'under100': '100 萬以下',
  '100-200':  '100–200 萬',
  '200-400':  '200–400 萬',
  '400-600':  '400–600 萬',
  '600plus':  '600 萬以上'
};
const FORM_LABELS = {
  'community':        '社區大樓',
  'apartment':        '公寓',
  'elevator-mansion': '電梯華廈',
  'rural':            '平房/三合院',
  'row-townhouse':    '連排透天',
  'detached-villa':   '獨棟透天',
  'commercial':       '商業空間',
  'self-build':       '自地自建'
};

// ────────────────────────────────────────────────
// 路由入口
// ────────────────────────────────────────────────
function doPost(e) {
  try {
    const data = JSON.parse(e.postData.contents);
    if (data.source === 'landing') {
      return handleLandingLead(data);
    }
    // 主站完整表單
    const row = buildRow(data);
    appendToSheet(row, SHEET_NAME, HEADERS, '#7C837B');
    if (NOTIFY_EMAIL && NOTIFY_ON_SUBMIT) sendNotification(data);
    return jsonResp({ ok: true });
  } catch (err) {
    console.error(err);
    return jsonResp({ ok: false, error: String(err) });
  }
}

function doGet() {
  return ContentService
    .createTextOutput('GLN Lead Endpoint OK. 用 POST 送資料。')
    .setMimeType(ContentService.MimeType.TEXT);
}

function jsonResp(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

// ────────────────────────────────────────────────
// 落地頁診斷接收
// ────────────────────────────────────────────────
function handleLandingLead(data) {
  const row = [
    data.submittedAt || new Date().toISOString(),
    'landing',
    data.ping  || '',
    data.age   || '',
    FORM_LABELS[data.houseForm]  || data.houseForm  || '',
    data.county || '',
    WORRY_LABELS[data.worry]     || data.worry      || '',
    MOVEIN_LABELS[data.moveIn]   || data.moveIn     || '',
    BUDGET_LABELS[data.budget]   || data.budget     || '',
    data.quoteLow  !== null ? data.quoteLow  : '',
    data.quoteHigh !== null ? data.quoteHigh : ''
  ];
  appendToSheet(row, LANDING_SHEET_NAME, LANDING_HEADERS, '#A87D5A');
  return jsonResp({ ok: true });
}

// ────────────────────────────────────────────────
// 主站完整表單處理
// ────────────────────────────────────────────────
// ─────────────────────────────────────────────────────────
// 數字欄位寫入 Sheet 用。
// 舊寫法 inp.age || '' 會把數字 0 當成「沒填」寫成空白，
// 導致預售屋客戶填「屋齡 0」時 Sheet 上那格是空的（2026-08-30 修）。
// 只有真的 null / undefined / 空字串才回空白，0 原樣寫入。
// ─────────────────────────────────────────────────────────
function numCell(v) {
  return (v === null || v === undefined || v === '') ? '' : v;
}

function buildRow(data) {
  const inp  = data.inputs || {};
  const meta = inp.meta   || {};
  const res  = data.result || {};
  const range = res.clientRange || [null, null];
  const photoCount = Object.values(meta.photoCounts || {}).reduce((a, b) => a + b, 0);

  return [
    data.submittedAt || new Date().toISOString(),
    meta.email || '', meta.name || '', meta.phone || '',
    inp.caseType || '', numCell(inp.age), numCell(inp.ping), inp.county || '',
    range[0] || '', range[1] || '', res.total || '', res.unitPrice || '',
    res.confidence || '', numCell(res.confidenceScore),
    meta.budgetExpected || '', meta.budgetFlex || '',
    meta.startMonth || '', meta.moveInMonth || '',
    (inp.conditions || []).join('、'), inp.style || '',
    numCell(inp.rooms), numCell(inp.floors), inp.balconies || 0,
    inp.bathroomsRenovate || 0, inp.bathroomsNew || 0,
    inp.hasKitchen ? 'Y' : 'N',
    inp.regularWindows || 0, inp.balconyWindows || 0,
    (inp.largeEquipment || []).join('、'), inp.smartHome || '',
    meta.lastReno || '',
    meta.styleElements || '', meta.styleAvoid || '',
    meta.designNeeds || '', meta.members || '', meta.storage || '', meta.serviceScope || '',
    meta.siteVisit || '', meta.notes || '',
    meta.source || '', meta.contactPref || '', meta.referral || '',
    meta.address || '', photoCount, meta.lineId || '',
    meta.designType || '',
    JSON.stringify(data),
    HOUSE_FORM_LABELS_ZH[inp.houseForm] || inp.houseForm || '',
    SCOPE_LABELS_ZH[inp.scope] || inp.scope || ''
  ];
}

// ────────────────────────────────────────────────
// Sheet 寫入（共用）
// ────────────────────────────────────────────────
function appendToSheet(row, sheetName, headers, headerColor) {
  const ss = SpreadsheetApp.openById(SHEET_ID);
  let sheet = ss.getSheetByName(sheetName);
  if (!sheet) sheet = ss.insertSheet(sheetName);
  ensureHeaders(sheet, headers, headerColor || '#7C837B');
  sheet.appendRow(row);
}

function ensureHeaders(sheet, headers, headerColor) {
  const applyStyle = () => {
    sheet.getRange(1, 1, 1, headers.length)
      .setFontWeight('bold')
      .setBackground(headerColor)
      .setFontColor('#FFFFFF');
    sheet.setFrozenRows(1);
  };
  if (sheet.getLastRow() === 0) {
    sheet.appendRow(headers);
    applyStyle();
    return;
  }
  const current = sheet.getRange(1, 1, 1, Math.max(sheet.getLastColumn(), headers.length)).getValues()[0];
  if (!headers.every((h, i) => h === current[i])) {
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
    applyStyle();
  }
}

// ────────────────────────────────────────────────
// 通知信（主站完整表單用）
// ────────────────────────────────────────────────
function sendNotification(data) {
  const inp  = data.inputs || {};
  const meta = inp.meta   || {};
  const res  = data.result || {};
  const range = res.clientRange || [null, null];

  // 專人評估的線索（土地／自地自建／旅宿／商用）刻意不估價，result 各欄是 null。
  // 沒有這一段的話，主旨會變成「NT$ null-null 萬」、內文一整排 null——
  // 而這些正好是單價最高、最不該被忽略的線索。
  const noPrice = (res.total === null || res.total === undefined || res.total === '');
  const money = (v, unit) => (v === null || v === undefined || v === '') ? '—' : (v + (unit || ''));
  const rangeText = noPrice ? '（不估價，需專人評估）' : `NT$ ${range[0]} – ${range[1]} 萬`;

  const subject = noPrice
    ? `[GLN 新線索・需專人評估] ${meta.name || '匿名'}・${inp.county || ''}・${numCell(inp.ping) || '?'} 坪・${HOUSE_FORM_LABELS_ZH[inp.houseForm] || ''}${meta.designType ? '／' + meta.designType : ''}`
    : `[GLN 新線索] ${meta.name || '匿名'}・${inp.county || ''}・${inp.ping || '?'} 坪・NT$ ${range[0]}-${range[1]} 萬`;
  const body = [
    `📋 新預算分配表線索進來了`,
    ``,
    `姓名：${meta.name || ''}`,
    `Email：${meta.email || ''}`,
    `電話：${meta.phone || ''}`,
    `LINE ID：${meta.lineId || '（未填，後續主動引導加好友）'}`,
    `偏好聯絡：${meta.contactPref || ''}`,
    ``,
    `房屋型態：${HOUSE_FORM_LABELS_ZH[inp.houseForm] || inp.houseForm || ''}`,
    `施作範圍：${SCOPE_LABELS_ZH[inp.scope] || inp.scope || ''}`,
    `設計需求：${meta.designType || ''}`,
    `案型：${CASE_TYPE_LABELS[inp.caseType] || inp.caseType || '（不適用，需專人評估）'}（屋齡 ${numCell(inp.age)} 年）`,
    `坪數：${numCell(inp.ping)}`,
    `縣市：${inp.county || ''}`,
    `地址：${meta.address || ''}`,
    ``,
    noPrice
      ? `⭐ 這類案子（土地／自地自建／旅宿／商用）沒有估價模型，系統刻意不報價。\n   請設計師先了解基地與需求，勿套住宅單價。`
      : `估價區間：${rangeText}`,
    noPrice ? null : `預估總價：NT$ ${money(res.total)} 萬`,
    noPrice ? null : `每坪單價：${money(res.unitPrice)} 萬`,
    noPrice ? null : `信心度：${res.confidence}（分數 ${numCell(res.confidenceScore)}）`,
    ``,
    `客戶期待預算：${meta.budgetExpected || '未填'} 萬`,
    `入住時間：${meta.moveInMonth || '未填'}`,
    `需求描述：${meta.designNeeds || '未填'}`,
    ``,
    `→ Sheet 內全部欄位請查：https://docs.google.com/spreadsheets/d/${SHEET_ID}/edit`
  ].filter(function (l) { return l !== null; }).join('\n');

  MailApp.sendEmail({ to: NOTIFY_EMAIL, subject, body });
}

// ────────────────────────────────────────────────
// 月報統計（每月 1 日 09:00 自動執行）
// ────────────────────────────────────────────────

/**
 * 執行一次 setupMonthlyTrigger() 即可設定每月自動觸發。
 * 之後每月 1 日早上 9 點自動跑 generateMonthlyStats()。
 */
function setupMonthlyTrigger() {
  ScriptApp.getProjectTriggers().forEach(t => {
    if (t.getHandlerFunction() === 'generateMonthlyStats') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('generateMonthlyStats')
    .timeBased()
    .onMonthDay(1)
    .atHour(9)
    .create();
  Logger.log('月報觸發器已建立：每月 1 日 09:00 執行 generateMonthlyStats()');
}

/**
 * 統計上個月的落地頁診斷資料，寫入「月報統計」分頁 + Email Carol。
 * 可手動執行測試。
 */
function generateMonthlyStats() {
  const ss = SpreadsheetApp.openById(SHEET_ID);
  const landingSheet = ss.getSheetByName(LANDING_SHEET_NAME);
  if (!landingSheet || landingSheet.getLastRow() < 2) {
    Logger.log('落地頁診斷 sheet 無資料，略過月報');
    return;
  }

  // 計算上個月的起訖
  const now = new Date();
  const firstOfThisMonth = new Date(now.getFullYear(), now.getMonth(), 1);
  const firstOfLastMonth = new Date(now.getFullYear(), now.getMonth() - 1, 1);
  const monthLabel = Utilities.formatDate(firstOfLastMonth, 'Asia/Taipei', 'yyyy-MM');

  // 讀取落地頁診斷資料（跳過表頭）
  const allData = landingSheet.getRange(
    2, 1, landingSheet.getLastRow() - 1, LANDING_HEADERS.length
  ).getValues();

  // 篩選上個月資料
  const lastMonthRows = allData.filter(row => {
    const ts = new Date(row[0]);
    return ts >= firstOfLastMonth && ts < firstOfThisMonth;
  });

  const total = lastMonthRows.length;
  if (total === 0) {
    Logger.log(`${monthLabel} 無落地頁資料，略過月報`);
    return;
  }

  // 聚合函式
  function countBy(rows, colIndex) {
    const map = {};
    rows.forEach(r => {
      const v = String(r[colIndex] || '未填');
      map[v] = (map[v] || 0) + 1;
    });
    return Object.entries(map).sort((a, b) => b[1] - a[1]);
  }
  function rankText(entries, total) {
    return entries.map(([k, v]) => `  ${k}：${v} 筆（${Math.round(v / total * 100)}%）`).join('\n');
  }

  // 各維度統計（欄位索引依 LANDING_HEADERS）
  // 0:時間戳記 1:來源 2:坪數 3:屋齡 4:房屋形態 5:縣市
  // 6:最焦慮的事 7:預計搬入 8:預算帶 9:下限 10:上限
  const worryRank  = countBy(lastMonthRows, 6);
  const formRank   = countBy(lastMonthRows, 4);
  const countyRank = countBy(lastMonthRows, 5);
  const moveInRank = countBy(lastMonthRows, 7);
  const budgetRank = countBy(lastMonthRows, 8);

  // 平均坪數
  const pings  = lastMonthRows.map(r => parseFloat(r[2])).filter(n => !isNaN(n));
  const avgPing = pings.length ? (pings.reduce((a, b) => a + b, 0) / pings.length).toFixed(1) : '-';

  // 寫入月報統計 sheet
  const statsSheet = ss.getSheetByName(STATS_SHEET_NAME) || ss.insertSheet(STATS_SHEET_NAME);
  const statsHeaders = [
    '月份', '總筆數', '平均坪數',
    '#1 焦慮', '#2 焦慮', '#3 焦慮',
    '焦慮完整分布', '房屋形態分布', '縣市分布', '搬入急迫度', '預算帶分布'
  ];
  ensureHeaders(statsSheet, statsHeaders, '#5F6560');

  const top3worry = worryRank.slice(0, 3).map(([k]) => k);
  statsSheet.appendRow([
    monthLabel, total, avgPing,
    top3worry[0] || '', top3worry[1] || '', top3worry[2] || '',
    worryRank.map(([k, v])  => `${k}:${v}`).join(' / '),
    formRank.map(([k, v])   => `${k}:${v}`).join(' / '),
    countyRank.map(([k, v]) => `${k}:${v}`).join(' / '),
    moveInRank.map(([k, v]) => `${k}:${v}`).join(' / '),
    budgetRank.map(([k, v]) => `${k}:${v}`).join(' / ')
  ]);

  // Email Carol
  if (NOTIFY_EMAIL) {
    const top1worry = worryRank[0]
      ? `${worryRank[0][0]}（${Math.round(worryRank[0][1] / total * 100)}%）`
      : '-';
    const subject = `[GLN 落地頁月報] ${monthLabel}｜共 ${total} 筆｜最焦慮：${top1worry}`;
    const body = [
      `📊 GLN 落地頁診斷月報 — ${monthLabel}`,
      ``,
      `總收到筆數：${total} 筆`,
      `平均坪數：${avgPing} 坪`,
      ``,
      `🔥 焦慮排行（行銷題材）`,
      rankText(worryRank, total),
      ``,
      `🏠 房屋形態分布`,
      rankText(formRank, total),
      ``,
      `📍 縣市分布`,
      rankText(countyRank, total),
      ``,
      `⏰ 搬入急迫度`,
      rankText(moveInRank, total),
      ``,
      `💰 預算帶分布`,
      rankText(budgetRank, total),
      ``,
      `→ 完整資料：https://docs.google.com/spreadsheets/d/${SHEET_ID}/edit`
    ].join('\n');

    MailApp.sendEmail({ to: NOTIFY_EMAIL, subject, body });
    Logger.log(`月報 Email 已寄出：${subject}`);
  }
}

// ────────────────────────────────────────────────
// 一鍵建立／重建「摘要」分頁（含 3 個自動分級欄位）
// 使用方式：在 Apps Script 編輯器選此函式 → 按「執行」→ 授權 → 完成
// ────────────────────────────────────────────────
function setupSummarySheet() {
  const ss = SpreadsheetApp.openById(SHEET_ID);
  let sheet = ss.getSheetByName('摘要');
  if (!sheet) {
    sheet = ss.insertSheet('摘要', 0);
  } else {
    sheet.clear();
    sheet.clearConditionalFormatRules();
  }

  // ① 基礎資料 QUERY（A1，拉 15 欄含分級用的隱性欄位）
  const queryFormula = '=QUERY({\'線索\'!A:AS}, "SELECT Col1, Col3, Col4, Col45, Col5, Col43, Col34, Col6, Col7, Col11, Col15, Col9, Col18, Col19, Col39 WHERE Col1 IS NOT NULL ORDER BY Col1 DESC LABEL Col1 \'時間\', Col3 \'姓名\', Col4 \'電話\', Col45 \'LINE ID\', Col5 \'案型\', Col43 \'建案/地址\', Col34 \'設計需求\', Col6 \'屋齡\', Col7 \'坪數\', Col11 \'預估總價(萬)\', Col15 \'期待預算(萬)\', Col9 \'估價下限(萬)\', Col18 \'入住月\', Col19 \'屋況加成\', Col39 \'備註\'", 1)';
  sheet.getRange('A1').setFormula(queryFormula);

  // ② 紅旗計數（P1）— 結構/管線、期待 vs 風險、期程壓縮 三項可自動判斷
  const flagFormula = '={"🚩 紅旗"; ARRAYFORMULA(IF(A2:A="", "", IF(REGEXMATCH(N2:N&"", "full_demolish|structural"), 1, 0) + IF((K2:K>0)*(L2:L>0)*(K2:K<L2:L*0.8), 1, 0) + IF((M2:M<>"")*(IFERROR(DATEVALUE(M2:M&"-01"), 0)-TODAY()<180)*(IFERROR(DATEVALUE(M2:M&"-01"), 0)-TODAY()>0), 1, 0)))}';
  sheet.getRange('P1').setFormula(flagFormula);

  // ③ 分級（Q1）— 依 2026 目標客戶分級表
  // ⚠️ J（預估總價）留白＝專人評估線索（土地／自地自建／旅宿／商用），不是便宜案子。
  //    Sheets 會把空白當 0，沒有第一道 J2:J="" 的話會被判成「D 轉 GLV → 婉拒」，
  //    等於系統自動婉拒單價最高的那幾類。2026-08-31 補。
  const gradeFormula = '={"🎯 分級"; ARRAYFORMULA(IF(A2:A="", "", IF(J2:J="", "S 專人評估", IF(J2:J>=1000, "🚨 必轉 Carol", IF(((E2:E="new_house")*(J2:J<100))+(((E2:E<>"new_house")*(E2:E<>""))*(J2:J<150))>=1, "D 轉 GLV", IF(J2:J<400, "C 訓練組", IF(P2:P>=2, "B 必轉設計總監", IF(J2:J>=700, "A+ 頂級", "A 主力"))))))))}';
  sheet.getRange('Q1').setFormula(gradeFormula);

  // ④ 建議行動（R1）
  const actionFormula = '={"🚦 建議行動"; ARRAYFORMULA(IF(A2:A="", "", IF(Q2:Q="S 專人評估", "設計師 24h 內接洽，先了解基地與需求，勿套住宅單價", IF(Q2:Q="🚨 必轉 Carol", "Carol／Hank 24h 內親自聯絡", IF(Q2:Q="B 必轉設計總監", "設計總監 + Carol 預先過案", IF(Q2:Q="A+ 頂級", "主力設計師 24h 內接洽 + 預約丈量", IF(Q2:Q="A 主力", "主力設計師 48h 內接洽", IF(Q2:Q="C 訓練組", "訓練組設計師 72h 內接洽", IF(Q2:Q="D 轉 GLV", "婉拒並推 GLV 系統櫃方案", "—")))))))))}';
  sheet.getRange('R1').setFormula(actionFormula);

  // 標題列樣式
  sheet.setFrozenRows(1);
  sheet.getRange('A1:R1').setFontWeight('bold').setBackground('#7C837B').setFontColor('#FFFFFF');

  // 條件式格式（依分級整列染色）
  const formatRange = sheet.getRange('A2:R1000');
  const rules = [
    SpreadsheetApp.newConditionalFormatRule().whenFormulaSatisfied('=$Q2="🚨 必轉 Carol"').setBackground('#FFCDD2').setRanges([formatRange]).build(),
    SpreadsheetApp.newConditionalFormatRule().whenFormulaSatisfied('=$Q2="B 必轉設計總監"').setBackground('#FFE0B2').setRanges([formatRange]).build(),
    SpreadsheetApp.newConditionalFormatRule().whenFormulaSatisfied('=$Q2="A+ 頂級"').setBackground('#C8E6C9').setRanges([formatRange]).build(),
    SpreadsheetApp.newConditionalFormatRule().whenFormulaSatisfied('=$Q2="A 主力"').setBackground('#E8F5E9').setRanges([formatRange]).build(),
    SpreadsheetApp.newConditionalFormatRule().whenFormulaSatisfied('=$Q2="C 訓練組"').setBackground('#E3F2FD').setRanges([formatRange]).build(),
    SpreadsheetApp.newConditionalFormatRule().whenFormulaSatisfied('=$Q2="D 轉 GLV"').setBackground('#F5F5F5').setRanges([formatRange]).build()
  ];
  sheet.setConditionalFormatRules(rules);

  // 自動調整欄寬
  sheet.autoResizeColumns(1, 18);

  Logger.log('✅ 摘要分頁建立完成');
}

/** ==========================================================================
 *  線索 → Notion「客戶卡 + 問卷紀錄」每日同步（v3  2026-08-30）
 *
 *  貼法：把 v2 那整段（從「線索分頁 → Notion…v2 修正版」註解開頭到檔案結尾）
 *        全部刪掉，再貼這一份。
 *
 *  v3 相對 v2 的改變：
 *  - 除了客戶卡，另外建一筆「問卷調查」紀錄，細節放進各自的專屬欄位
 *    （不再全部擠在客戶卡的備註）
 *  - 兩者用 relation 連起來。已實測 relation 是雙向的：
 *    寫問卷的「客戶」欄，客戶卡的「問卷調查」欄會自動出現，不需額外處理
 *  - multi_select 一律走白名單守門。寫進不存在的值 Notion 不會報錯，
 *    會安靜長出一個假選項污染整個資料庫，所以寧可留空也不亂寫
 *  - 問卷建立失敗不自動補建：寫進通知信請人工處理。
 *    （自動補建會因為問卷本身沒有判重鍵而每天重複長出問卷）
 *
 *  ⚠️ 待補：案型 → 「您的設計需求」的對應表目前是空的，
 *     等預算分配表那邊的案型定案後填 CASE_TYPE_TO_DESIGN_NEED 即可。
 *     在那之前「您的設計需求」留空，案型中文照樣寫進「請描述您的設計需求」，
 *     資訊不會遺失。
 * ========================================================================== */

const NOTION_DATA_SOURCE_ID   = '303cf82e-3560-8310-8913-8759bc1b489a'; // 客戶資料庫
const SURVEY_DATA_SOURCE_ID   = 'aaecf82e-3560-8212-b611-074b5f3f2a2d'; // 問卷調查資料庫
const NOTION_API_VERSION      = '2025-09-03';
const NEXT_LEAD_CODE_START    = 1347;
const NOTION_SYNC_TZ          = 'Asia/Taipei';
const NOTION_SLEEP_MS         = 400;
// 每輪最多處理幾筆。Apps Script 單次執行上限 6 分鐘，每筆最壞要等 20 秒
// （waitForAutomationCustomer_ 等 Notion 自動化建卡）＋ 建問卷/補編號的往返，
// 一次十幾筆就會逼近上限；逾時會靜默中止，只是下一輪會補做。
// 觸發器已改成每小時，所以分批完全不影響時效。
// 🔑 超過的筆數一定要寫進通知信與 Logger——不寫就變成「安靜的漏單」。
const NOTION_MAX_PER_RUN      = 8;
const NOTION_MAX_RETRY_429    = 4;

// 內部測試 / 同事帳號
const STAFF_EMAILS       = ['carol@goodlivingnotes.com', 'carol1986614@gmail.com', 'ivychiang@goodlivingnotes.com'];
const STAFF_EMAIL_DOMAIN = '@goodlivingnotes.com';
const BLOCK_STAFF_DOMAIN = true;
const TEST_PHONES        = ['0918860614', '0'];
const TEST_NAME_PATTERN  = /test|測試/i;

// 客戶編號：3～4 位數且後面不接數字
const LEAD_CODE_RE  = /^(\d{3,4})(?!\d)/;
const LEAD_CODE_MIN = 100;
const LEAD_CODE_MAX = 9999;

/* ---------------------------------------------------------------
 *  Notion multi_select 白名單（必須與資料庫實際選項一字不差）
 *  破折號是 en dash（–, U+2013），不是半形 hyphen
 * ------------------------------------------------------------- */
const OPT_AGE = ['0年（新成屋）', '5年以下', '6–15年', '16–29年', '30–45年', '45年以上', '自地自建'];
const OPT_BUDGET = ['50–100萬', '100–150萬', '150–250萬', '250–300萬', '300–400萬',
                    '400–500萬', '500–600萬', '600–700萬', '700萬以上'];
/* 「您的設計需求」白名單
 *
 * 2026-08-31：網站表單把第 3、4 項改名成「新古屋」「中古、老屋翻新」，
 * 但 Notion 問卷資料庫的 multi_select 目前只有舊的 7 個選項（實查確認）。
 * 不把新名字加進白名單，這兩類（最常見的住宅案）會被擋掉、Notion 欄位留空。
 *
 * ⚠️ Notion API 寫入不存在的 multi_select 值會「自動建立選項」。
 *    所以第一筆新古屋／中古、老屋翻新的線索同步上去時，
 *    會在問卷資料庫多出這兩個選項。這是刻意的，不是失控。
 * ⚠️ 舊的「老屋翻新改造」保留：Sheet 既有資料列還是那個字串，拿掉會讓補跑舊資料時掉值。
 *    也**不要**去 Notion 把它改名成新的——改名＝刪掉再建，既有紀錄的值會直接消失。
 */
const OPT_DESIGN_NEED = ['客變(預售屋客變)', '新成屋規劃',
                         '新古屋', '中古、老屋翻新',
                         '老屋翻新改造',
                         '自地自建',
                         '旅宿空間(ex: 民宿、旅館 ...)', '商用空間(ex: 餐廳、髮廊 ...)', '其他'];
const OPT_SERVICE = ['房產評估', '設計規劃', '工程施工', '軟裝服務', '全屋設備採購', '其他'];
const OPT_CHANNEL = ['Facebook', 'Instragram', 'Threads', 'Youtube', '官網', 'Google搜尋', '親友推薦', '其他：'];
// 注意 Instragram 是資料庫裡的原始拼字（少一個 a），不可自行更正
// 注意「其他：」帶全形冒號

/* ---------------------------------------------------------------
 *  代碼 → 中文對照
 * ------------------------------------------------------------- */

/* 「您的設計需求」的來源（2026-08-30 Carol 拍板：並存，不取代案型）
 *
 *  正式來源＝網站新增的一題「設計需求」，直接送問卷那 7 個中文選項，
 *  由 GAS buildRow 寫進「線索」分頁的新欄位「設計需求類型」（放在「完整 JSON」之前）。
 *  本程式讀到該欄就原樣寫入，不做任何猜測對應。
 *
 *  網站那題還沒上線之前，該欄不存在 → 這裡的備援對應表生效。
 *  目前刻意留空＝「您的設計需求」留空，案型中文照樣寫進
 *  「請描述您的設計需求」第一行，資訊不會遺失也不會亂猜。
 *  （案型帶的是屋齡與大樓/透天，跟這 7 個選項不同維度，硬對會失真）
 */
const CASE_TYPE_TO_DESIGN_NEED = {
  // 若要在網站改好前先粗略分類，取消下面註解即可：
  // new_house:     '新成屋規劃',
  // old_house:     '老屋翻新改造',
  // townhouse_old: '老屋翻新改造',
};

const SERVICE_MAP = {
  '設計+施工統包': ['設計規劃', '工程施工'],
  '只要設計':      ['設計規劃'],
  '只要施工':      ['工程施工'],
  '顧問諮詢':      ['其他']
};

const CHANNEL_MAP = {
  'ig': 'Instragram', 'instagram': 'Instragram', 'instragram': 'Instragram',
  'fb': 'Facebook', 'facebook': 'Facebook',
  'threads': 'Threads',
  'yt': 'Youtube', 'youtube': 'Youtube',
  '官網': '官網', '網站': '官網',
  'google': 'Google搜尋', 'google搜尋': 'Google搜尋', '搜尋': 'Google搜尋',
  '親友推薦': '親友推薦', '朋友介紹': '親友推薦', '親友介紹': '親友推薦'
};

// 以下四組全部照抄自 repo 的 params.json（2026-08-30 核對），不可自行增減
const CONDITION_LABELS = {
  leak: '漏水修繕', partial_demolish: '打部分隔間', full_demolish: '全室打除',
  structural: '結構補強', none: '無特殊狀況'
};
const STYLE_LABELS = { simple: '簡約有線條', local: '局部設計感', refined: '強調精緻細節' };
const SMART_LABELS = { none: '不需要', basic: '入門基礎', mid: '中階需求', high: '高階需求' };
const EQUIP_LABELS = {
  hrv: '全熱交換器', water_filter: '全屋淨水', water_softener: '全屋軟水',
  dehumidifier: '全棟除濕', heat_pump: '熱泵熱水器',
  electric_heater_upgrade: '電熱水器升級', solar: '太陽能系統',
  ev_powerwall: '充電樁或 Tesla Powerwall（依預算）', other: '其他', none: '無需求'
};

// Sheet 表頭別名（依表頭動態對應，不寫死欄位編號）
const LEAD_COL_ALIASES = {
  ts:       ['時間戳記'],
  email:    ['Email', 'E-mail', '電子郵件', '信箱'],
  name:     ['姓名'],
  phone:    ['電話', '聯絡電話', '手機'],
  caseType: ['案型'],
  age:      ['屋齡'],
  ping:     ['坪數'],
  city:     ['縣市'],
  low:      ['預估區間下限(萬)'],
  high:     ['預估區間上限(萬)'],
  mid:      ['預估總價(萬)'],
  unit:     ['每坪單價(萬)'],
  conf:     ['信心度'],
  budget:   ['期待預算(萬)'],
  flex:     ['預算彈性'],
  start:    ['開工月'],
  moveIn:   ['入住時間'],
  cond:     ['屋況加成'],
  style:    ['風格層級'],
  rooms:    ['房數'],
  floors:   ['樓層數'],
  balcony:  ['陽台數'],
  bathReno: ['翻新衛浴'],
  bathNew:  ['新增衛浴'],
  kitchen:  ['是否含廚房'],
  win:      ['一般窗'],
  winBig:   ['落地窗'],
  equip:    ['大型設備'],
  smart:    ['智能家電'],
  lastReno: ['上次裝修'],
  like:     ['喜歡/必要的元素'],
  avoid:    ['想避開'],
  design:   ['設計需求'],
  // 網站新增那題的欄位。現在還不存在，加上去之後本程式會自動開始使用。
  designType: ['設計需求類型', '設計需求分類', '設計需求選項'],
  members:  ['居住成員'],
  storage:  ['收納需求'],
  scope:    ['服務範圍'],
  visit:    ['希望現勘'],
  memo:     ['其他備註'],
  channel:  ['認識管道'],
  pref:     ['聯絡偏好'],
  referral: ['推薦碼'],
  addr:     ['地址', '聯絡地址'],
  photos:   ['照片數'],
  line:     ['LINE ID', 'Line ID', 'LINE_ID', 'LineID'],
  // 2026-08-31 新增的兩欄。⚠️「施作範圍」與既有的「服務範圍」（scope）是**不同概念**：
  //    施作範圍＝全室／局部（會改金額）；服務範圍＝設計/施工/軟裝（決定「您需要的服務」）。
  //    colIdx_ 是精確字串比對，兩者不會互撞，但別把 key 取一樣。
  houseForm:  ['房屋型態'],
  workScope:  ['施作範圍'],
  raw:      ['完整 JSON', '完整JSON']
};

/* ---------------------------------------------------------------
 *  Notion API 基礎
 * ------------------------------------------------------------- */

function getNotionToken_() {
  const token = PropertiesService.getScriptProperties().getProperty('NOTION_TOKEN');
  if (!token) throw new Error('缺少 NOTION_TOKEN');
  return token;
}

function notionRequest_(method, path, payload) {
  const options = {
    method: String(method).toLowerCase(),
    contentType: 'application/json',
    headers: {
      'Authorization': 'Bearer ' + getNotionToken_(),
      'Notion-Version': NOTION_API_VERSION
    },
    muteHttpExceptions: true
  };
  if (payload) options.payload = JSON.stringify(payload);

  const resp = UrlFetchApp.fetch('https://api.notion.com/v1' + path, options);
  const code = resp.getResponseCode();
  const text = resp.getContentText();

  let body;
  try {
    body = JSON.parse(text);
  } catch (e) {
    throw new Error('Notion 回應非 JSON（HTTP ' + code + '）：' + text.slice(0, 200));
  }
  if (code >= 300) throw new Error('Notion API 錯誤 ' + code + '：' + JSON.stringify(body));
  return body;
}

function fetchExistingCustomers_() {
  let results = [], cursor = null;
  do {
    const payload = { page_size: 100 };
    if (cursor) payload.start_cursor = cursor;
    const resp = notionRequest_('POST', '/data_sources/' + NOTION_DATA_SOURCE_ID + '/query', payload);
    results = results.concat(resp.results);
    cursor = resp.has_more ? resp.next_cursor : null;
    if (cursor) Utilities.sleep(200);
  } while (cursor);
  return results;
}

/* ---------------------------------------------------------------
 *  Notion 既有資料讀取
 * ------------------------------------------------------------- */

function getTitleText_(page) {
  const p = page && page.properties ? page.properties['名稱'] : null;
  return (p && p.title && p.title.length) ? p.title.map(t => t.plain_text).join('').trim() : '';
}
function getNoteText_(page) {
  const p = page && page.properties ? page.properties['備註'] : null;
  return (p && p.rich_text && p.rich_text.length) ? p.rich_text.map(t => t.plain_text).join('') : '';
}
function getLeadId_(page) {
  const m = getNoteText_(page).match(/LEADID:([0-9A-Za-z]+)/);
  return m ? m[1] : '';
}
function getPhoneKey_(page) {
  const p = page && page.properties ? page.properties['聯絡電話'] : null;
  return p && p.phone_number ? phoneKey_(p.phone_number) : '';
}
function getEmail_(page) {
  const p = page && page.properties ? page.properties['電子信箱'] : null;
  return p && p.email ? String(p.email).trim().toLowerCase() : '';
}

/* ---------------------------------------------------------------
 *  電話正規化（寫入與比對共用同一套）
 * ------------------------------------------------------------- */

function normPhone_(v) {
  let d = (v === null || v === undefined) ? '' : String(v).replace(/\D/g, '');
  if (!d) return '';
  if (d.indexOf('886') === 0 && d.length >= 11) d = d.slice(3);
  if (d.charAt(0) !== '0') {
    if (/^9\d{8}$/.test(d)) d = '0' + d;
    else if (/^[2-8]\d{7,8}$/.test(d)) d = '0' + d;
  }
  return d;
}
function phoneKey_(v) {
  const d = normPhone_(v);
  if (!d) return '';
  return d.length >= 9 ? d.slice(-9) : d;
}

/* ---------------------------------------------------------------
 *  編號配發
 * ------------------------------------------------------------- */

function parseLeadCode_(title) {
  const m = String(title || '').trim().match(LEAD_CODE_RE);
  if (!m) return 0;
  const n = parseInt(m[1], 10);
  return (n >= LEAD_CODE_MIN && n <= LEAD_CODE_MAX) ? n : 0;
}
function computeNextCode_(pages) {
  let max = NEXT_LEAD_CODE_START - 1;
  pages.forEach(p => {
    const n = parseLeadCode_(getTitleText_(p));
    if (n) max = Math.max(max, n);
  });
  return max + 1;
}
function usedCodes_(pages) {
  const s = new Set();
  pages.forEach(p => {
    const n = parseLeadCode_(getTitleText_(p));
    if (n) s.add(n);
  });
  return s;
}

/* ---------------------------------------------------------------
 *  Sheet 欄位對應
 * ------------------------------------------------------------- */

function buildColIndex_(sheet) {
  const width = sheet.getLastColumn();
  const header = sheet.getRange(1, 1, 1, width).getValues()[0].map(h => String(h).trim());
  const idx = {};
  header.forEach((h, i) => { if (h && !(h in idx)) idx[h] = i; });
  return { idx: idx, header: header, width: width };
}
function colIdx_(ctx, key) {
  const names = LEAD_COL_ALIASES[key] || [];
  for (let i = 0; i < names.length; i++) {
    if (names[i] in ctx.idx) return ctx.idx[names[i]];
  }
  return -1;
}
function rawCell_(row, ctx, key) {
  const i = colIdx_(ctx, key);
  return i < 0 ? null : row[i];
}
// 不可用 v || ''，數字 0 會被當成空值
function txt_(row, ctx, key) {
  const v = rawCell_(row, ctx, key);
  if (v === null || v === undefined) return '';
  if (typeof v === 'number') return String(v);   // 避免大數字變 1.2E+11
  // Sheet 會把「2027-03」這種年月存成 Date 物件；直接 String() 會吐出
  // 「Mon Mar 01 2027 00:00:00 GMT+0800 (Taiwan Standard Time)」整串寫進 Notion。
  if (v instanceof Date) {
    return isNaN(v.getTime()) ? '' : Utilities.formatDate(v, NOTION_SYNC_TZ, 'yyyy-MM');
  }
  return String(v).trim();
}
function isBlankRow_(row) {
  return row.every(v => v === '' || v === null || v === undefined);
}

/* ---------------------------------------------------------------
 *  時間與驗證
 * ------------------------------------------------------------- */

function tsToDate_(v) {
  if (v instanceof Date) return isNaN(v.getTime()) ? null : v;
  const s = String(v || '').trim();
  if (!s) return null;
  const d = new Date(s);
  return isNaN(d.getTime()) ? null : d;
}
function leadIdOf_(v) {
  const d = tsToDate_(v);
  if (d) return Utilities.formatDate(d, NOTION_SYNC_TZ, 'yyyyMMddHHmmss');
  return String(v || '').replace(/[^0-9A-Za-z]/g, '').slice(0, 20);
}
function contactDateOf_(v) {
  const d = tsToDate_(v);
  return d ? Utilities.formatDate(d, NOTION_SYNC_TZ, 'yyyy-MM-dd') : '';
}
function isValidEmail_(e) {
  return /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(String(e || '').trim());
}

/* ---------------------------------------------------------------
 *  分桶（邊界一律「上界含、下界不含」，唯一例外是各自的最低桶）
 * ------------------------------------------------------------- */

// 0→0年（新成屋）｜1-5→5年以下｜6-15→6–15年｜16-29→16–29年｜30-45→30–45年｜46+→45年以上
function ageBucket_(v) {
  const n = parseInt(v, 10);
  if (isNaN(n) || n < 0 || n > 120) return '';
  if (n === 0)  return '0年（新成屋）';
  if (n <= 5)   return '5年以下';
  if (n <= 15)  return '6–15年';
  if (n <= 29)  return '16–29年';
  if (n <= 45)  return '30–45年';
  return '45年以上';
}

// 50-100→50–100萬｜~150→100–150萬｜…｜>700→700萬以上｜<50→留空（另記備註）
function budgetBucket_(v) {
  const b = parseFloat(v);
  if (isNaN(b) || b <= 0) return '';
  if (b < 50)   return '';          // 低於最低級距，不寫 multi_select
  if (b <= 100) return '50–100萬';
  if (b <= 150) return '100–150萬';
  if (b <= 250) return '150–250萬';
  if (b <= 300) return '250–300萬';
  if (b <= 400) return '300–400萬';
  if (b <= 500) return '400–500萬';
  if (b <= 600) return '500–600萬';
  if (b <= 700) return '600–700萬';
  return '700萬以上';
}

/* ---------------------------------------------------------------
 *  Notion property 建構小工具
 * ------------------------------------------------------------- */

function rt_(text) {
  return [{ text: { content: String(text === null || text === undefined ? '' : text).substring(0, 2000) } }];
}

// multi_select 守門：只有在白名單內的值才寫入。
// 寫進不存在的值 Notion 不會報錯，會安靜長出假選項污染資料庫。
function msProp_(values, whitelist, warnBucket, label) {
  const ok = [], bad = [];
  (values || []).forEach(v => {
    if (!v) return;
    if (whitelist.indexOf(v) !== -1) { if (ok.indexOf(v) === -1) ok.push(v); }
    else bad.push(v);
  });
  if (bad.length && warnBucket) {
    warnBucket.push('「' + label + '」略過不在選項清單中的值：' + bad.join('、'));
  }
  return ok.length ? { multi_select: ok.map(n => ({ name: n })) } : null;
}

function setIf_(properties, key, value) {
  if (value !== null && value !== undefined && value !== '') properties[key] = value;
}

/* ---------------------------------------------------------------
 *  一列 → 一筆資料（客戶卡 + 問卷）
 * ------------------------------------------------------------- */

function mapRowToRecord_(row, ctx) {
  const name = txt_(row, ctx, 'name');
  if (!name) return { ok: false, reason: '沒有姓名' };

  const emailRaw   = txt_(row, ctx, 'email');
  const emailLower = emailRaw.toLowerCase();
  const phoneNorm  = normPhone_(rawCell_(row, ctx, 'phone'));

  // ---- 測試 / 內部資料過濾（每一條都會回報原因，不靜默丟棄）----
  if (TEST_NAME_PATTERN.test(name)) return { ok: false, reason: '姓名含 test/測試' };
  if (STAFF_EMAILS.indexOf(emailLower) !== -1) return { ok: false, reason: '內部測試信箱：' + emailRaw };
  if (BLOCK_STAFF_DOMAIN && emailLower.endsWith(STAFF_EMAIL_DOMAIN)) {
    return { ok: false, reason: '⚠️ 公司信箱送出（可能是同事代填，請人工確認）：' + emailRaw };
  }
  if (TEST_PHONES.indexOf(phoneNorm) !== -1) return { ok: false, reason: '測試電話：' + phoneNorm };

  const flags = [];

  // 電話異常：原值照樣寫進去（Notion 不驗格式），只加註記。不清空、不丟整筆。
  const phoneOut = phoneNorm;
  if (phoneNorm && phoneNorm.length < 8) flags.push('⚠電話待確認');

  let emailOut = '';
  if (emailRaw) {
    if (isValidEmail_(emailRaw)) emailOut = emailLower;
    else flags.push('⚠Email 格式待確認(' + emailRaw + ')');
  }

  const caseTypeRaw = txt_(row, ctx, 'caseType');
  const caseTypeCn  = CASE_TYPE_LABELS[caseTypeRaw] || caseTypeRaw;
  const city        = txt_(row, ctx, 'city');
  const addrRaw     = txt_(row, ctx, 'addr');
  // 地址太短或純數字（實際出現過「2」）視為無效
  const addr = (addrRaw.length >= 2 && !/^\d+$/.test(addrRaw)) ? addrRaw : '';
  const location = (addr && addr.indexOf(city) === 0) ? addr : [city, addr].filter(Boolean).join(' ');

  const budgetRaw = txt_(row, ctx, 'budget');
  const budgetOpt = budgetBucket_(budgetRaw);
  if (budgetRaw && !budgetOpt) flags.push('⚠期待預算 ' + budgetRaw + ' 萬（低於問卷最低級距）');

  const condCn = txt_(row, ctx, 'cond').split('、').filter(Boolean)
                   .map(c => CONDITION_LABELS[c] || c).join('、');
  if (/full_demolish|structural/.test(txt_(row, ctx, 'cond'))) flags.push('⚠大規模工程');

  const visit = txt_(row, ctx, 'visit');
  if (visit === 'yes') flags.push('⭐希望現勘');

  return {
    ok: true,
    rec: {
      name: name,
      email: emailOut,
      phone: phoneOut,
      lineId: txt_(row, ctx, 'line'),
      location: location,
      ping: txt_(row, ctx, 'ping'),
      ageRaw: txt_(row, ctx, 'age'),
      caseTypeRaw: caseTypeRaw,
      caseTypeCn: caseTypeCn,
      budgetRaw: budgetRaw,
      budgetOpt: budgetOpt,
      scope: txt_(row, ctx, 'scope'),
      channel: txt_(row, ctx, 'channel'),
      referral: txt_(row, ctx, 'referral'),
      moveIn: txt_(row, ctx, 'moveIn'),
      startMonth: txt_(row, ctx, 'start'),
      design: txt_(row, ctx, 'design'),
      designType: txt_(row, ctx, 'designType'),   // 網站新增那題；欄位不存在時為空字串
      houseForm: txt_(row, ctx, 'houseForm'),     // 大樓／公寓（無電梯）／透天／土地／其他
      workScope: txt_(row, ctx, 'workScope'),     // 全屋／局部——局部會讓主體 −20%
      avoid: txt_(row, ctx, 'avoid'),
      like: txt_(row, ctx, 'like'),
      members: txt_(row, ctx, 'members'),
      storage: txt_(row, ctx, 'storage'),
      memo: txt_(row, ctx, 'memo'),
      pref: txt_(row, ctx, 'pref'),
      visit: visit,
      estMid: parseFloat(txt_(row, ctx, 'mid')),
      estLow: txt_(row, ctx, 'low'),
      estHigh: txt_(row, ctx, 'high'),
      unit: txt_(row, ctx, 'unit'),
      conf: txt_(row, ctx, 'conf'),
      flex: txt_(row, ctx, 'flex'),
      condCn: condCn,
      styleCn: STYLE_LABELS[txt_(row, ctx, 'style')] || txt_(row, ctx, 'style'),
      rooms: txt_(row, ctx, 'rooms'),
      floors: txt_(row, ctx, 'floors'),
      balcony: txt_(row, ctx, 'balcony'),
      bathReno: txt_(row, ctx, 'bathReno'),
      bathNew: txt_(row, ctx, 'bathNew'),
      kitchen: txt_(row, ctx, 'kitchen'),
      win: txt_(row, ctx, 'win'),
      winBig: txt_(row, ctx, 'winBig'),
      equip: txt_(row, ctx, 'equip').split('、').filter(Boolean)
               .map(function (e) { return EQUIP_LABELS[e] || e; }).join('、'),
      smartCn: SMART_LABELS[txt_(row, ctx, 'smart')] || txt_(row, ctx, 'smart'),
      photos: txt_(row, ctx, 'photos'),
      raw: txt_(row, ctx, 'raw'),   // 完整 JSON，內含 categoryBreakdown
      contactDate: contactDateOf_(rawCell_(row, ctx, 'ts')),
      leadId: leadIdOf_(rawCell_(row, ctx, 'ts')),
      flags: flags
    }
  };
}

/* ---------------------------------------------------------------
 *  建立客戶卡（回傳 page id）
 * ------------------------------------------------------------- */

function buildCustomerNote_(rec) {
  const n = ['線上估價'];
  if (!isNaN(rec.estMid)) n.push('系統預估 ' + rec.estMid + ' 萬' + (rec.conf ? '（' + rec.conf + '）' : ''));
  if (rec.budgetRaw) n.push('期待 ' + rec.budgetRaw + ' 萬' + (rec.flex ? '/' + rec.flex : ''));
  if (rec.pref) n.push('偏好' + rec.pref);
  if (rec.houseForm) n.push(rec.houseForm);
  // 局部的預估已折 20%，不寫出來的話設計師會以為那是全屋的價
  if (rec.workScope && rec.workScope.indexOf('局部') === 0) n.push('局部施作（估價已折 20%）');
  rec.flags.forEach(f => n.push(f));
  let note = n.join('｜');
  // LEADID 必須在截斷之後才接上，否則長備註會把防重複鑰匙切掉
  if (rec.leadId) note = note.substring(0, 1900) + '｜LEADID:' + rec.leadId;
  return note.substring(0, 2000);
}

function createNotionCustomer_(rec, code) {
  const properties = {
    '名稱': { title: [{ text: { content: (code + '-' + rec.name).substring(0, 2000) } }] },
    '狀態': { status: { name: '尚未聯絡' } },
    '備註': { rich_text: [{ text: { content: buildCustomerNote_(rec) } }] }
  };
  setIf_(properties, '電子信箱', rec.email ? { email: rec.email } : null);
  setIf_(properties, '聯絡電話', rec.phone ? { phone_number: rec.phone } : null);
  setIf_(properties, 'Line ID', rec.lineId ? { rich_text: rt_(rec.lineId) } : null);
  setIf_(properties, '聯絡地址(需確認)', rec.location ? { rich_text: rt_(rec.location) } : null);
  setIf_(properties, '接觸日期', rec.contactDate ? { date: { start: rec.contactDate } } : null);

  const resp = notionRequest_('POST', '/pages', {
    icon: { type: 'emoji', emoji: '🌐' },
    parent: { type: 'data_source_id', data_source_id: NOTION_DATA_SOURCE_ID },
    properties: properties
  });
  return resp.id;
}

/* ---------------------------------------------------------------
 *  建立問卷紀錄（細節放各自的專屬欄位）
 * ------------------------------------------------------------- */

function buildSurveyChildren_(rec) {
  const lines = [];
  const est = [];
  if (rec.estLow || rec.estHigh) est.push('系統預估區間 ' + rec.estLow + '–' + rec.estHigh + ' 萬');
  if (!isNaN(rec.estMid)) est.push('中心值 ' + rec.estMid + ' 萬');
  if (rec.unit) est.push('每坪 ' + rec.unit + ' 萬');
  if (rec.conf) est.push('信心度 ' + rec.conf);
  if (est.length) lines.push('【系統估價】' + est.join('｜'));

  const spec = [];
  if (rec.condCn)  spec.push('屋況：' + rec.condCn);
  if (rec.styleCn) spec.push('風格層級：' + rec.styleCn);
  if (rec.rooms)   spec.push('房數：' + rec.rooms);
  if (rec.floors)  spec.push('樓層：' + rec.floors);
  if (rec.balcony) spec.push('陽台：' + rec.balcony);
  if (rec.bathReno) spec.push('翻新衛浴：' + rec.bathReno + ' 間');
  if (rec.bathNew)  spec.push('新增衛浴：' + rec.bathNew + ' 間');
  if (rec.kitchen)  spec.push('含廚房：' + (rec.kitchen === 'Y' ? '是' : '否'));
  if (rec.win)      spec.push('一般窗：' + rec.win + ' 扇');
  if (rec.winBig)   spec.push('落地窗：' + rec.winBig + ' 扇');
  if (rec.equip)    spec.push('大型設備：' + rec.equip);
  if (rec.smartCn)  spec.push('智能家電：' + rec.smartCn);
  if (spec.length) lines.push('【房屋規格】' + spec.join('｜'));

  if (rec.photos && rec.photos !== '0') {
    lines.push('【照片】客戶於表單上傳 ' + rec.photos + ' 張現況照，系統未保存，需向客戶重新索取。');
  }

  return lines.map(t => ({
    object: 'block', type: 'paragraph',
    paragraph: { rich_text: rt_(t) }
  }));
}

function createSurveyRecord_(rec, customerPageId, warnBucket) {
  const properties = {
    '如何稱呼您': { title: [{ text: { content: rec.name.substring(0, 2000) } }] },
    // 標記這筆問卷來自線上估價網站（供人辨識用，不影響自動化）
    '線上估價自動建立': { checkbox: true }
  };
  // customerPageId 傳 null＝不自己指定客戶，交給 Notion 的
  //「新問卷自動成立客戶資料」自動化去建客戶卡並回連。
  if (customerPageId) properties['客戶'] = { relation: [{ id: customerPageId }] };

  setIf_(properties, '聯絡電話', rec.phone ? { rich_text: rt_(rec.phone) } : null);
  setIf_(properties, '電子郵件', rec.email ? { email: rec.email } : null);
  setIf_(properties, 'Line ID', rec.lineId ? { rich_text: rt_(rec.lineId) } : null);
  setIf_(properties, '房屋地點', rec.location ? { rich_text: rt_(rec.location) } : null);
  setIf_(properties, '坪數', rec.ping ? { rich_text: rt_(rec.ping) } : null);
  if (!isNaN(rec.estMid)) properties['系統預估總價(萬)'] = { number: rec.estMid };
  setIf_(properties, '日期', rec.contactDate ? { date: { start: rec.contactDate } } : null);

  // 希望入住時間（附帶開工月）
  const moveIn = [];
  if (rec.moveIn) moveIn.push(rec.moveIn);
  if (rec.startMonth) moveIn.push('（希望開工 ' + rec.startMonth + '）');
  setIf_(properties, '希望入住時間', moveIn.length ? { rich_text: rt_(moveIn.join('')) } : null);

  // 設計需求描述（案型中文放第一行，確保案型資訊不流失）
  const dn = [];
  if (rec.houseForm)  dn.push('【房屋型態】' + rec.houseForm);
  if (rec.workScope)  dn.push('【施作範圍】' + rec.workScope +
                              (rec.workScope.indexOf('局部') === 0 ? '（主體已折 20%）' : ''));
  if (rec.caseTypeCn) dn.push('【案型】' + rec.caseTypeCn);
  if (rec.design)     dn.push('【設計需求】' + rec.design);
  if (rec.avoid)      dn.push('【想避開】' + rec.avoid);
  if (rec.members)    dn.push('【居住成員】' + rec.members);
  if (rec.storage)    dn.push('【收納需求】' + rec.storage);
  setIf_(properties, '請描述您的設計需求', dn.length ? { rich_text: rt_(dn.join('\n')) } : null);

  // 最期待的事
  setIf_(properties, '在這次裝潢中，你最期待改善或實現哪3件事',
         rec.like ? { rich_text: rt_(rec.like) } : null);

  // 其他想了解的問題（切掉系統自動產生的「未填題目」段落）
  const memoClean = rec.memo.split('［未填題目')[0].trim();
  setIf_(properties, '是否有其他想了解的問題', memoClean ? { rich_text: rt_(memoClean) } : null);

  // 屋齡
  const ageOpt = ageBucket_(rec.ageRaw);
  const ageProp = msProp_([ageOpt], OPT_AGE, warnBucket, '屋齡');
  if (ageProp) properties['屋齡'] = ageProp;

  // 工程預算
  const budProp = msProp_([rec.budgetOpt], OPT_BUDGET, warnBucket, '工程預算');
  if (budProp) properties['工程預算(不含家具、家電、軟裝)'] = budProp;

  // 您的設計需求：優先用網站新增那題送來的中文選項，沒有才退回備援對應表。
  // 兩者都沒有就留空（資訊已在「請描述您的設計需求」第一行保底）。
  // 送進來的值若不在白名單內，msProp_ 會擋下並記進通知信，不會污染資料庫選項。
  const dnOpt = rec.designType || CASE_TYPE_TO_DESIGN_NEED[rec.caseTypeRaw];
  const dnProp = msProp_([dnOpt], OPT_DESIGN_NEED, warnBucket, '您的設計需求');
  if (dnProp) properties['您的設計需求'] = dnProp;

  // 您需要的服務
  const svcProp = msProp_(SERVICE_MAP[rec.scope] || [], OPT_SERVICE, warnBucket, '您需要的服務');
  if (svcProp) properties['您需要的服務'] = svcProp;

  // 如何得知我們
  const chKey = rec.channel.trim().toLowerCase();
  const chOpt = rec.channel ? (CHANNEL_MAP[chKey] || '其他：') : '';
  const chProp = msProp_([chOpt], OPT_CHANNEL, warnBucket, '如何得知我們');
  if (chProp) properties['如何得知我們'] = chProp;

  // 補充管道（原字 + 推薦碼）
  const chExtra = [];
  if (chOpt === '其他：' && rec.channel) chExtra.push(rec.channel);
  if (rec.referral) chExtra.push('推薦碼：' + rec.referral);
  setIf_(properties, '請補充你得知我們的管道', chExtra.length ? { rich_text: rt_(chExtra.join('\n')) } : null);

  // 補充服務（顧問諮詢原字 + 希望現勘）
  const svcExtra = [];
  if (rec.scope && !SERVICE_MAP[rec.scope]) svcExtra.push(rec.scope);
  else if (rec.scope === '顧問諮詢') svcExtra.push('顧問諮詢');
  if (rec.visit === 'yes') svcExtra.push('客戶希望安排現勘/線上評估');
  setIf_(properties, '請補充其他服務', svcExtra.length ? { rich_text: rt_(svcExtra.join('\n')) } : null);

  // 「方便聯絡時段」不寫：來源的「聯絡偏好」是聯絡方式（Line/電話）不是時段，
  // 硬塞會讓 Notion 長出假選項。該資訊已寫進客戶卡備註。

  const payload = {
    icon: { type: 'emoji', emoji: '🌐' },
    parent: { type: 'data_source_id', data_source_id: SURVEY_DATA_SOURCE_ID },
    properties: properties
  };
  const children = buildSurveyChildren_(rec);
  if (children.length) payload.children = children;

  return notionRequest_('POST', '/pages', payload).id;
}

/* ---------------------------------------------------------------
 *  等 Notion 自動化把客戶卡建好，再把編號與備註補上去
 *
 *  為什麼要這樣繞：問卷資料庫上有一條既有自動化「新問卷自動成立客戶資料」，
 *  只要問卷多一筆就會自動建一張客戶卡。它擋不掉——relation 沒有「為空」條件，
 *  checkbox 的「設為未勾選」對從未設定過的欄位不成立（2026-08-30 實測，
 *  加了那個條件會連客人自己填表那條路一起弄壞）。
 *  所以改成：讓它建卡，我們只補「編號」與「備註(含 LEADID)」。一個客人一張卡。
 * ------------------------------------------------------------- */

// 讀問卷頁的「客戶」關聯，回傳客戶卡 id（還沒建好就回空字串）
function getSurveyCustomerId_(surveyPageId) {
  const p = notionRequest_('GET', '/pages/' + surveyPageId, null);
  const rel = p && p.properties && p.properties['客戶'] && p.properties['客戶'].relation;
  return (rel && rel.length) ? rel[0].id : '';
}

// 輪詢等待自動化建卡。
// 🔴 別把 sleep 放在查詢之前：那樣連自動化秒回的情況也要無條件先付 4 秒，
//    每筆固定 +4 秒會讓每日同步很快撞到 Apps Script 的 6 分鐘上限（逾時不會寄信）。
//    改成「先查一次，沒有才退避等待」，退避間隔逐步拉長，總等待上限仍約 20 秒。
const AUTOMATION_WAIT_MS = [1500, 2500, 4000, 5000, 7000];
function waitForAutomationCustomer_(surveyPageId) {
  for (let i = 0; i <= AUTOMATION_WAIT_MS.length; i++) {
    try {
      const id = getSurveyCustomerId_(surveyPageId);
      if (id) return id;
    } catch (e) { /* 查詢失敗就下一輪再試 */ }
    if (i < AUTOMATION_WAIT_MS.length) Utilities.sleep(AUTOMATION_WAIT_MS[i]);
  }
  return '';
}

// 把自動化建好的客戶卡補上編號、備註(含 LEADID)、正確的接觸日期與電話
function finalizeCustomerCard_(customerPageId, rec, code) {
  const properties = {
    '名稱': { title: [{ text: { content: (code + '-' + rec.name).substring(0, 2000) } }] },
    '狀態': { status: { name: '尚未聯絡' } },
    '備註': { rich_text: [{ text: { content: buildCustomerNote_(rec) } }] }
  };
  // 自動化拿「觸發時間」當接觸日期＝跑同步的當下；改成線索實際送出的日期
  if (rec.contactDate) properties['接觸日期'] = { date: { start: rec.contactDate } };
  // 自動化照抄問卷的電話文字；這裡確保是補回前導 0 的版本
  if (rec.phone) properties['聯絡電話'] = { phone_number: rec.phone };
  // 下面三欄目前是 Notion 自動化幫忙從問卷抄過來的（2026-08-31 實查 1350 那張卡確認有值）。
  // 但那是「自動化的欄位對應」這個看不見的相依——它一被改動，這三欄會靜靜地消失，
  // 而『電子信箱』還是去重鑰匙之一。同值覆寫沒有副作用，這裡自己補一次比較保險。
  setIf_(properties, '電子信箱', rec.email ? { email: rec.email } : null);
  setIf_(properties, 'Line ID', rec.lineId ? { rich_text: rt_(rec.lineId) } : null);
  setIf_(properties, '聯絡地址(需確認)', rec.location ? { rich_text: rt_(rec.location) } : null);
  return notionRequest_('PATCH', '/pages/' + customerPageId, { properties: properties });
}

// 補救用：自動化沒動靜時，自己建卡並把問卷連回去
function attachCustomerToSurvey_(surveyPageId, customerPageId) {
  return notionRequest_('PATCH', '/pages/' + surveyPageId, {
    properties: { '客戶': { relation: [{ id: customerPageId }] } }
  });
}

// 只有「被限流(429)」才重試；5xx 不重試（可能其實已建好，重試會變兩張）
function withRetry_(fn, label) {
  for (let i = 0; i < NOTION_MAX_RETRY_429; i++) {
    try {
      return fn();
    } catch (e) {
      if (String(e).indexOf('Notion API 錯誤 429') === -1) throw e;
      Utilities.sleep(Math.pow(2, i) * 1000);
    }
  }
  throw new Error('被 Notion 限流，重試 ' + NOTION_MAX_RETRY_429 + ' 次仍失敗：' + label);
}

/* ---------------------------------------------------------------
 *  掃描 Sheet，算出這次會新增哪些
 * ------------------------------------------------------------- */

function buildSyncPlan_() {
  const sheet = SpreadsheetApp.openById(SHEET_ID).getSheetByName(SHEET_NAME);
  if (!sheet) throw new Error('找不到分頁：' + SHEET_NAME);

  const ctx = buildColIndex_(sheet);
  if (colIdx_(ctx, 'name') < 0)  throw new Error('線索分頁表頭找不到「姓名」欄：' + JSON.stringify(ctx.header));
  if (colIdx_(ctx, 'phone') < 0) throw new Error('線索分頁表頭找不到「電話」欄：' + JSON.stringify(ctx.header));

  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return { plan: [], skipped: [], scanned: 0, header: ctx.header };

  const rows = sheet.getRange(2, 1, lastRow - 1, ctx.width).getValues();
  const existing = fetchExistingCustomers_();

  const phones  = new Set(existing.map(getPhoneKey_).filter(Boolean));
  const emails  = new Set(existing.map(getEmail_).filter(Boolean));
  const leadIds = new Set(existing.map(getLeadId_).filter(Boolean));

  const bareTitles = new Set();
  existing.forEach(p => {
    const t = getTitleText_(p);
    if (t && !parseLeadCode_(t)) bareTitles.add(t.replace(/\s+/g, '').toLowerCase());
  });

  const used = usedCodes_(existing);
  let code = computeNextCode_(existing);

  const plan = [], skipped = [];
  let scanned = 0;

  rows.forEach((row, i) => {
    const rowNo = i + 2;
    if (isBlankRow_(row)) return;
    scanned++;

    const r = mapRowToRecord_(row, ctx);
    if (!r.ok) { skipped.push('第 ' + rowNo + ' 列（' + (txt_(row, ctx, 'name') || '無姓名') + '）：' + r.reason); return; }

    const rec = r.rec;
    const pk = phoneKey_(rec.phone), ek = rec.email, lk = rec.leadId;

    if (lk && leadIds.has(lk)) return;                       // 之前已同步過
    if (pk && phones.has(pk)) return;                        // 電話已存在
    if (ek && emails.has(ek)) return;                        // 信箱已存在
    if (bareTitles.has(rec.name.replace(/\s+/g, '').toLowerCase())) {
      skipped.push('第 ' + rowNo + ' 列（' + rec.name + '）：CRM 已有同名但無編號的卡，請人工確認');
      return;
    }
    if (!pk && !ek && !lk) {
      skipped.push('第 ' + rowNo + ' 列（' + rec.name + '）：沒有電話/信箱/時間戳記，無法防重複，請人工建立');
      return;
    }

    while (used.has(code)) code++;
    plan.push({ rowNo: rowNo, rec: rec, code: code });

    used.add(code);
    if (pk) phones.add(pk);
    if (ek) emails.add(ek);
    if (lk) leadIds.add(lk);
    code++;
  });

  // 分批：只取前 N 筆，其餘留給下一輪（觸發器每 5 分鐘一次，所以最多晚 5 分鐘）
  // 有 deferred 時不會記簽章，下一輪一定會再跑，不會卡住。15 人講座＝最多兩輪跑完。
  const deferred = plan.slice(NOTION_MAX_PER_RUN);
  const batch    = plan.slice(0, NOTION_MAX_PER_RUN);

  return { plan: batch, deferred: deferred, skipped: skipped, scanned: scanned, header: ctx.header };
}

/* ---------------------------------------------------------------
 *  進入點 1：測試連線（兩個資料庫都測）
 * ------------------------------------------------------------- */

function testNotionConnection() {
  const c = notionRequest_('POST', '/data_sources/' + NOTION_DATA_SOURCE_ID + '/query', { page_size: 1 });
  Logger.log('客戶資料庫 連線成功，範例：' + ((c.results && c.results.length) ? getTitleText_(c.results[0]) : '(空)'));
  const s = notionRequest_('POST', '/data_sources/' + SURVEY_DATA_SOURCE_ID + '/query', { page_size: 1 });
  const st = (s.results && s.results.length && s.results[0].properties['如何稱呼您'])
    ? s.results[0].properties['如何稱呼您'].title.map(t => t.plain_text).join('') : '(空)';
  Logger.log('問卷調查資料庫 連線成功，範例：' + st);
}

/* ---------------------------------------------------------------
 *  進入點 2：試跑（完全不寫入）
 * ------------------------------------------------------------- */

function previewNewLeads() {
  const p = buildSyncPlan_();
  Logger.log('線索分頁實際表頭（' + p.header.length + ' 欄）：' + JSON.stringify(p.header));
  Logger.log('掃描有資料的列：' + p.scanned + ' 列');
  Logger.log('會新增 ' + p.plan.length + ' 筆：\n' + (p.plan.map(function (x) {
    const r = x.rec;
    return x.code + '-' + r.name +
      '｜電話 ' + (r.phone || '無') +
      '｜屋齡 ' + (ageBucket_(r.ageRaw) || '(留空)') +
      '｜預算 ' + (r.budgetOpt || '(留空)') +
      '｜估價 ' + (isNaN(r.estMid) ? '無' : r.estMid + '萬');
  }).join('\n') || '（無）'));
  Logger.log('略過 ' + p.skipped.length + ' 筆：\n' + (p.skipped.join('\n') || '（無）'));
}

/* ---------------------------------------------------------------
 *  進入點 3：正式同步
 * ------------------------------------------------------------- */

/* 空轉快速跳出（2026-09-01）
 *
 * 為什麼要有：觸發器改成每 5 分鐘之後，一天會跑 288 次，而其中絕大多數沒有新線索。
 * 沒有這道判斷的話，每次空轉都要跑 fetchExistingCustomers_()——把 Notion 客戶
 * 資料庫整個分頁撈一遍，實測一次 3–15 秒。288 次 × 6 秒 ≈ 28 分鐘／天，而觸發器
 * 執行時間是**整個 Google 帳號共用、一天 6 小時**，會排擠 Carol 其他自動化。
 *
 * 判斷方式：記住「線索」分頁的最後一列列號＋最後一列的時間戳記。兩者都沒變
 * ＝ 沒有新線索，直接跳出（約 0.5 秒，完全不碰 Notion）。
 *
 * 🔑 只有在「這一輪確實無事可做」時才記錄簽章。有處理過東西就不記，
 *    下一輪會再跑一次完整流程（去重會擋掉已同步的），跑完沒事才安定下來。
 * 🔑 另外強制每小時至少完整跑一次：萬一有人補填了先前因為缺電話而被略過的列，
 *    簽章不會變，靠這道保險撈回來。
 */
const SYNC_SIG_KEY      = 'SYNC_LAST_SIGNATURE';
const SYNC_FULL_KEY     = 'SYNC_LAST_FULL_PASS';
const SYNC_FULL_MAX_MS  = 60 * 60 * 1000;   // 最多一小時一定跑一次完整流程

function sheetSignature_() {
  const sheet = SpreadsheetApp.openById(SHEET_ID).getSheetByName(SHEET_NAME);
  if (!sheet) return 'nosheet';
  const last = sheet.getLastRow();
  if (last < 2) return 'empty';
  const ts = sheet.getRange(last, 1).getDisplayValue();
  return last + '|' + ts;
}

function syncNewLeadsToNotion() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(0)) { Logger.log('另一個同步正在執行，本次略過'); return; }

  const props = PropertiesService.getScriptProperties();
  try {
    const sig      = sheetSignature_();
    const lastSig  = props.getProperty(SYNC_SIG_KEY);
    const lastFull = Number(props.getProperty(SYNC_FULL_KEY) || 0);
    const stale    = (new Date().getTime() - lastFull) > SYNC_FULL_MAX_MS;
    if (lastSig && sig === lastSig && !stale) {
      Logger.log('沒有新線索（簽章 ' + sig + '），本次跳過');
      lock.releaseLock();
      return;
    }
  } catch (e) {
    Logger.log('簽章判斷失敗，改跑完整流程：' + e);   // 判斷壞掉就當作有新資料，寧可多跑
  }

  const created = [], customerFailed = [], surveyFailed = [], warn = [];
  let plan = null;

  try {
    plan = buildSyncPlan_();

    plan.plan.forEach(function (item) {
      const rec = item.rec, code = item.code;

      // ── 第一步：建問卷。不指定客戶，交給 Notion 的「新問卷自動成立客戶資料」去建卡。
      //    （自己建卡＋自動化也建卡＝一個客人兩張，2026-08-30 實測過）
      let surveyId = null;
      try {
        surveyId = withRetry_(function () { return createSurveyRecord_(rec, null, warn); },
                              '問卷 ' + rec.name);
        Logger.log('新增問卷：' + rec.name);
      } catch (e) {
        // 問卷是第一步，它失敗原本會讓整筆線索蒸發（連客戶卡都沒有）。
        // v2 是先建客戶卡，失敗代價只有「少一筆問卷」。這裡補回那個保底：
        // 問卷建不起來時至少把客戶卡建出來，人不會不知道有這個客人。
        const surveyErr = String(e).slice(0, 200);
        Logger.log('問卷建立失敗：' + rec.name + '｜' + e);
        try {
          const fallbackId = withRetry_(function () { return createNotionCustomer_(rec, code); },
                                        '保底客戶卡 ' + rec.name);
          surveyFailed.push('第 ' + item.rowNo + ' 列 ' + rec.name +
            '：建問卷失敗，已保底建出客戶卡 ' + code + '-' + rec.name + '（問卷需人工補）｜' + surveyErr);
          Logger.log('已保底建出客戶卡：' + code + '-' + rec.name + '（id ' + fallbackId + '）');
          try { sendLeadReport_(rec, code, fallbackId); }
          catch (e3) { warn.push(code + '-' + rec.name + '：保底卡已建好，但內部報告信沒寄成功｜' + String(e3).slice(0, 150)); }
        } catch (e2) {
          surveyFailed.push('第 ' + item.rowNo + ' 列 ' + rec.name +
            '：建問卷失敗，保底建客戶卡也失敗，整筆未進 CRM｜' + surveyErr +
            '｜保底：' + String(e2).slice(0, 200));
          Logger.log('保底客戶卡也失敗：' + rec.name + '｜' + e2);
        }
        Utilities.sleep(NOTION_SLEEP_MS);
        return;
      }

      // ── 第二步：等自動化把客戶卡建好並回連
      let customerId = waitForAutomationCustomer_(surveyId);

      // ── 第三步：等不到就自己補建一張並連回去（不讓線索卡在半路）
      if (!customerId) {
        try {
          customerId = withRetry_(function () { return createNotionCustomer_(rec, code); },
                                  '客戶卡 ' + rec.name);
          attachCustomerToSurvey_(surveyId, customerId);
          // 不進 created：等 20 秒等不到不代表自動化不會建，只代表它比我們慢。
          // 它晚一步建出來就是「一個客人兩張卡」——正是這次改版要消滅的東西。
          // 所以列進 warn 讓人去看一眼，而不是報「已完成」讓人以為沒事。
          warn.push(code + '-' + rec.name + '：等 20 秒自動化沒反應，已自行建卡。' +
                    '⚠️ 若自動化事後才跑完，這位客人會有兩張卡，請到客戶資料庫確認並刪掉沒有編號的那張');
          Logger.log('自動化未建卡，已自行補建（可能重複）：' + code + '-' + rec.name);
          try { sendLeadReport_(rec, code, customerId); }
          catch (e2) { warn.push(code + '-' + rec.name + '：卡已建好，但內部報告信沒寄成功｜' + String(e2).slice(0, 150)); }
        } catch (e) {
          customerFailed.push('第 ' + item.rowNo + ' 列 ' + rec.name +
            '：問卷已建立但客戶卡沒有，請人工補｜' + String(e).slice(0, 200));
          Logger.log('補建客戶卡失敗：' + rec.name + '｜' + e);
        }
        Utilities.sleep(NOTION_SLEEP_MS);
        return;
      }

      // ── 第四步：把自動化建的那張卡補上編號與備註（備註尾端的 LEADID 是防重複鑰匙）
      try {
        withRetry_(function () { return finalizeCustomerCard_(customerId, rec, code); },
                   '補編號 ' + rec.name);
        created.push(code + '-' + rec.name);
        Logger.log('新增客戶：' + code + '-' + rec.name);
        // 內部報告信。寄失敗只記一筆，不能拖垮已經建好的卡。
        try { sendLeadReport_(rec, code, customerId); }
        catch (e2) { warn.push(code + '-' + rec.name + '：卡已建好，但內部報告信沒寄成功｜' + String(e2).slice(0, 150)); }
      } catch (e) {
        // 卡已存在但沒編號沒 LEADID → 明天靠電話去重擋住，不會重複建，但要人工補編號
        customerFailed.push('第 ' + item.rowNo + ' 列 ' + rec.name +
          '：客戶卡已由 Notion 自動化建立，但補編號/備註失敗，請人工補上編號｜' + String(e).slice(0, 200));
        Logger.log('補編號失敗：' + rec.name + '｜' + e);
      }

      Utilities.sleep(NOTION_SLEEP_MS);
    });
  } finally {
    lock.releaseLock();
  }

  // 只有「這一輪確實沒東西可做」才記簽章，否則下一輪要再完整跑一次
  try {
    const nothingToDo = plan && plan.plan.length === 0 && (!plan.deferred || plan.deferred.length === 0);
    if (nothingToDo) props.setProperty(SYNC_SIG_KEY, sheetSignature_());
    props.setProperty(SYNC_FULL_KEY, String(new Date().getTime()));
  } catch (e) {
    Logger.log('記錄簽章失敗（不影響本次結果）：' + e);
  }

  const skipped = plan ? plan.skipped : [];
  const deferred = plan ? (plan.deferred || []) : [];
  const bad = customerFailed.length + surveyFailed.length;
  if (deferred.length) {
    warn.push('本輪只處理前 ' + NOTION_MAX_PER_RUN + ' 筆，還有 ' + deferred.length +
              ' 筆排到下一輪（每小時跑一次，最多晚一小時）：' +
              deferred.map(function (d) { return d.rec.name; }).join('、'));
  }

  Logger.log('本次結果：完成 ' + created.length + ' 筆、客戶卡失敗 ' + customerFailed.length +
             ' 筆、問卷失敗 ' + surveyFailed.length + ' 筆、略過 ' + skipped.length + ' 筆');
  if (skipped.length) Logger.log('略過明細：\n' + skipped.join('\n'));
  if (warn.length)    Logger.log('選項守門：\n' + warn.join('\n'));

  // 只有真的有事發生才寄信（略過不寄，否則測試資料會天天寄一封一樣的）
  if (created.length || bad || warn.length) {
    try {
      MailApp.sendEmail({
        to: NOTIFY_EMAIL,
        subject: (bad ? '🔴 ' : (warn.length ? '⚠️ ' : '')) +
                 '[Notion 客戶同步] 完成 ' + created.length + '／失敗 ' + bad +
                 (warn.length ? '／待確認 ' + warn.length : ''),
        body: [
          bad ? '🔴 需要人工處理' : (warn.length ? '⚠️ 有需要你看一眼的項目' : ''),
          customerFailed.length ? '■ 問卷已建立，但客戶卡沒補好（' + customerFailed.length + '）\n' +
            '問卷紀錄已經在 Notion 裡了。請到客戶資料庫找那位客人（可能已由自動化建卡但缺編號），\n' +
            '⚠️ 補之前先搜尋姓名／電話，確認卡不存在再建，否則會變成一個客人兩張卡。\n' + customerFailed.join('\n') : '',
          surveyFailed.length ? '■ 建問卷失敗（' + surveyFailed.length + '）\n' +
            '這一筆什麼都沒建（問卷是第一步，它失敗就整筆中止）。請人工從 Sheet 補建，\n' +
            '或修掉原因後等明天的排程重跑——這筆沒有留痕，明天會被當成新線索重新處理。\n' + surveyFailed.join('\n') : '',
          '',
          '■ 已完成（' + created.length + '）',
          created.join('\n') || '（無）',
          '',
          warn.length ? '■ 待確認（選項守門／可能重複的客戶卡）\n' + warn.join('\n') : '',
          '',
          '■ 本次略過（' + skipped.length + '，多為測試資料）',
          skipped.join('\n') || '（無）'
        ].filter(function (s) { return s !== ''; }).join('\n')
      });
    } catch (e) {
      Logger.log('通知信寄送失敗：' + e);
    }
  }
}

/* ---------------------------------------------------------------
 *  進入點 4：建立每日觸發器
 * ------------------------------------------------------------- */

function setupNotionSyncTrigger() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'syncNewLeadsToNotion') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('syncNewLeadsToNotion')
    .timeBased().everyDays(1).atHour(8).inTimezone(NOTION_SYNC_TZ).create();
  Logger.log('觸發器已建立：每天台灣時間約 08:00 執行');
}

/* ---------------------------------------------------------------
 *  內部預算報告信（2026-09-01）
 *
 *  🔑 為什麼由「同步」寄而不是送出當下寄：
 *  doPost 那條路徑的寄信會間歇性靜默遺失（2026-08-31 實測 10 次只到 3 次，
 *  原因未明）；而從觸發器／HEAD 跑的 MailApp 每次都到。同步是觸發器跑的，
 *  所以走這條。代價是最多晚一小時。
 * ------------------------------------------------------------- */

function esc_(v) {
  return String(v === null || v === undefined ? '' : v)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

// 只在有值時才產出一列，避免整封信都是空白欄
function row_(label, value) {
  const v = String(value === null || value === undefined ? '' : value).trim();
  if (!v) return '';
  return '<tr><td style="padding:5px 10px;border:1px solid #E4DED3;background:#FAF8F4;' +
         'white-space:nowrap;color:#6B6357">' + esc_(label) + '</td>' +
         '<td style="padding:5px 10px;border:1px solid #E4DED3">' + esc_(v) + '</td></tr>';
}

function table_(title, rows) {
  const body = rows.filter(function (r) { return r; }).join('');
  if (!body) return '';
  return '<h3 style="font-size:15px;margin:22px 0 8px;color:#2E2E2C">' + esc_(title) + '</h3>' +
         '<table style="border-collapse:collapse;width:100%;font-size:13px">' + body + '</table>';
}

// 從「完整 JSON」取出 8 大類金額，做成含佔比的表
function categoryTable_(rec) {
  let cb = null;
  try {
    const j = JSON.parse(rec.raw || '{}');
    cb = j && j.result && j.result.categoryBreakdown;
  } catch (e) { /* JSON 壞掉就跳過這段，不要讓整封信寄不出去 */ }
  if (!cb || typeof cb !== 'object') return '';

  const items = Object.keys(cb)
    .map(function (k) { return { k: k, v: Number(cb[k]) || 0 }; })
    .filter(function (x) { return x.v > 0; })
    .sort(function (a, b) { return b.v - a.v; });
  if (!items.length) return '';

  const sum = items.reduce(function (a, b) { return a + b.v; }, 0);
  const rows = items.map(function (x) {
    const pct = sum ? Math.round(x.v / sum * 100) : 0;
    return '<tr><td style="padding:5px 10px;border:1px solid #E4DED3">' + esc_(x.k) + '</td>' +
           '<td style="padding:5px 10px;border:1px solid #E4DED3;text-align:right;white-space:nowrap">' +
             x.v + ' 萬</td>' +
           '<td style="padding:5px 10px;border:1px solid #E4DED3;width:45%">' +
             '<div style="background:#7C837B;height:12px;width:' + Math.max(pct, 1) + '%"></div></td>' +
           '<td style="padding:5px 10px;border:1px solid #E4DED3;text-align:right;white-space:nowrap">' +
             pct + '%</td></tr>';
  }).join('');

  return '<h3 style="font-size:15px;margin:22px 0 8px;color:#2E2E2C">預算分配（依 8 大類）</h3>' +
         '<table style="border-collapse:collapse;width:100%;font-size:13px">' + rows +
         '<tr><td style="padding:5px 10px;border:1px solid #E4DED3;font-weight:bold">合計</td>' +
         '<td style="padding:5px 10px;border:1px solid #E4DED3;text-align:right;font-weight:bold;white-space:nowrap">' +
           Math.round(sum) + ' 萬</td><td colspan="2" style="border:1px solid #E4DED3"></td></tr></table>';
}

function sendLeadReport_(rec, code, customerPageId) {
  const noPrice = !(rec.estMid > 0);
  // 主旨是純文字不是 HTML，不能用 esc_（會看到 &lt;）。把可能被當成標記的字元
  // 直接拿掉並限長——姓名欄是自由輸入，什麼都塞得進來。
  const plain_ = function (v, max) {
    return String(v === null || v === undefined ? '' : v)
      .replace(/[<>&"']/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max || 40);
  };
  const safeName = plain_(rec.name, 40) || '(無姓名)';
  const title = code + '-' + safeName;
  const range = (rec.estLow && rec.estHigh) ? ('NT$ ' + rec.estLow + ' – ' + rec.estHigh + ' 萬') : '';

  const locS  = plain_(rec.location, 30);
  const dtS   = plain_(rec.designType, 20);
  const pingS = plain_(rec.ping, 10);
  const subject = (noPrice
    ? '[GLN 預算報告・需專人評估] ' + title + (locS ? '　' + locS : '') + (dtS ? '　' + dtS : '')
    : '[GLN 預算報告] ' + title + (locS ? '　' + locS : '') +
      (pingS ? '　' + pingS + ' 坪' : '') + (range ? '　' + range : '')
    ).slice(0, 180);   // 主旨過長在部分信箱會被截斷成亂碼

  // 未填題目：備註裡有「［未填題目（已用預設值估算）］…」那一段
  let missing = '';
  const mm = String(rec.memo || '').split('［未填題目');
  if (mm.length > 1) missing = '［未填題目' + mm[1];
  const memoClean = mm[0].trim();

  const head =
    '<div style="font-family:-apple-system,\'Noto Sans TC\',sans-serif;color:#2E2E2C;max-width:720px">' +
    '<p style="font-size:12px;color:#8E877D;margin:0 0 4px">GLN 線上估價・內部報告</p>' +
    '<h2 style="margin:0 0 6px;font-size:20px">' + esc_(title) + '</h2>' +
    (noPrice
      ? '<p style="margin:0 0 4px;font-size:15px;color:#8A4B2A">⭐ 這類案子沒有估價模型，系統刻意不報價</p>' +
        '<p style="margin:0 0 16px;font-size:13px;color:#6B6357">請設計師先了解基地與需求，勿套住宅單價。</p>'
      : '<p style="margin:0 0 2px;font-size:22px">' + esc_(range) + '</p>' +
        '<p style="margin:0 0 16px;font-size:13px;color:#6B6357">預估總價 ' + esc_(rec.estMid) + ' 萬　·　' +
          '每坪 ' + esc_(rec.unit) + ' 萬　·　信心度 ' + esc_(rec.conf) + '</p>') +
    (rec.flags && rec.flags.length
      ? '<p style="margin:0 0 16px;padding:8px 12px;background:#F8EFE5;border-left:3px solid #C67D5A;font-size:13px">' +
        esc_(rec.flags.join('　')) + '</p>'
      : '');

  const body = head +
    table_('客戶資料', [
      row_('姓名', rec.name), row_('電話', rec.phone), row_('Email', rec.email),
      row_('LINE ID', rec.lineId), row_('地址', rec.location),
      row_('偏好聯絡', rec.pref), row_('認識管道', rec.channel), row_('推薦碼', rec.referral)
    ]) +
    table_('房屋條件', [
      row_('房屋型態', rec.houseForm), row_('施作範圍', rec.workScope),
      row_('設計需求', rec.designType), row_('案型（系統判定）', rec.caseTypeCn),
      row_('屋齡', rec.ageRaw && rec.ageRaw + ' 年'), row_('坪數', rec.ping && rec.ping + ' 坪'),
      row_('房數', rec.rooms), row_('樓層數', rec.floors), row_('陽台數', rec.balcony),
      row_('屋況加成', rec.condCn), row_('風格層級', rec.styleCn)
    ]) +
    table_('廚衛・窗戶・設備', [
      row_('翻新既有廁所', rec.bathReno), row_('新增廁所', rec.bathNew),
      row_('是否含廚房', rec.kitchen), row_('一般窗', rec.win), row_('落地窗', rec.winBig),
      row_('大型設備', rec.equip), row_('智能家電', rec.smartCn)
    ]) +
    categoryTable_(rec) +
    table_('預算與時程', [
      row_('客戶期待預算', rec.budgetRaw && rec.budgetRaw + ' 萬' + (rec.flex ? '（' + rec.flex + '）' : '')),
      row_('希望開工', rec.startMonth), row_('希望入住', rec.moveIn)
    ]) +
    table_('客戶說了什麼', [
      row_('設計需求描述', rec.design), row_('想避開', rec.avoid),
      row_('喜歡/必要元素', rec.like), row_('居住成員', rec.members),
      row_('收納需求', rec.storage), row_('服務範圍', rec.scope),
      row_('希望現勘', rec.visit === 'yes' ? '是' : (rec.visit || '')),
      row_('其他備註', memoClean), row_('照片數', rec.photos)
    ]) +
    (missing
      ? '<p style="margin:18px 0 0;padding:10px 12px;background:#F8EFE5;border-left:3px solid #C67D5A;' +
        'font-size:12px;color:#6B6357">' + esc_(missing) + '</p>'
      : '') +
    '<p style="margin:22px 0 0;font-size:13px">' +
      (customerPageId
        ? '→ <a href="https://www.notion.so/' + String(customerPageId).replace(/-/g, '') + '">開啟 Notion 客戶卡</a>　·　'
        : '') +
      '<a href="https://docs.google.com/spreadsheets/d/' + SHEET_ID + '/edit">開啟試算表</a></p>' +
    '</div>';

  MailApp.sendEmail({ to: NOTIFY_EMAIL, subject: subject, htmlBody: body });
}
