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
// ====================================

// 主站完整表單表頭
// ⚠️ 新欄位請加在「完整 JSON」之前（最末），勿插中間以免錯位既有資料
const HEADERS = [
  '時間戳記', 'Email', '姓名', '電話', '案型', '屋齡', '坪數', '縣市',
  '預估區間下限(萬)', '預估區間上限(萬)', '預估總價(萬)', '每坪單價(萬)',
  '信心度', '信心分數', '期待預算(萬)', '預算彈性', '開工月', '入住時間',
  '屋況加成', '風格層級', '房數', '樓層數', '陽台數',
  '翻新衛浴', '新增衛浴', '是否含廚房', '一般窗', '落地窗',
  '大型設備', '智能家電', '上次裝修',
  '喜歡/必要的元素', '想避開', '設計需求', '居住成員', '收納需求', '服務範圍',
  '希望現勘', '其他備註', '認識管道', '聯絡偏好', '推薦碼',
  '地址', '照片數', 'LINE ID', '完整 JSON'
];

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
    if (NOTIFY_EMAIL) sendNotification(data);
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
    JSON.stringify(data)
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

  const subject = `[GLN 新線索] ${meta.name || '匿名'}・${inp.county || ''}・${inp.ping || '?'} 坪・NT$ ${range[0]}-${range[1]} 萬`;
  const body = [
    `📋 新預算分配表線索進來了`,
    ``,
    `姓名：${meta.name || ''}`,
    `Email：${meta.email || ''}`,
    `電話：${meta.phone || ''}`,
    `LINE ID：${meta.lineId || '（未填，後續主動引導加好友）'}`,
    `偏好聯絡：${meta.contactPref || ''}`,
    ``,
    `案型：${inp.caseType || ''}（屋齡 ${numCell(inp.age)} 年）`,
    `坪數：${numCell(inp.ping)}`,
    `縣市：${inp.county || ''}`,
    `地址：${meta.address || ''}`,
    ``,
    `估價區間：NT$ ${range[0]} – ${range[1]} 萬`,
    `預估總價：NT$ ${res.total} 萬`,
    `每坪單價：${res.unitPrice} 萬`,
    `信心度：${res.confidence}（分數 ${res.confidenceScore}）`,
    ``,
    `客戶期待預算：${meta.budgetExpected || '未填'} 萬`,
    `入住時間：${meta.moveInMonth || '未填'}`,
    `設計需求：${meta.designNeeds || '未填'}`,
    ``,
    `→ Sheet 內全部欄位請查：https://docs.google.com/spreadsheets/d/${SHEET_ID}/edit`
  ].join('\n');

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
  const gradeFormula = '={"🎯 分級"; ARRAYFORMULA(IF(A2:A="", "", IF(J2:J>=1000, "🚨 必轉 Carol", IF(((E2:E="new_house")*(J2:J<100))+(((E2:E<>"new_house")*(E2:E<>""))*(J2:J<150))>=1, "D 轉 GLV", IF(J2:J<400, "C 訓練組", IF(P2:P>=2, "B 必轉設計總監", IF(J2:J>=700, "A+ 頂級", "A 主力")))))))}';
  sheet.getRange('Q1').setFormula(gradeFormula);

  // ④ 建議行動（R1）
  const actionFormula = '={"🚦 建議行動"; ARRAYFORMULA(IF(A2:A="", "", IF(Q2:Q="🚨 必轉 Carol", "Carol／Hank 24h 內親自聯絡", IF(Q2:Q="B 必轉設計總監", "設計總監 + Carol 預先過案", IF(Q2:Q="A+ 頂級", "主力設計師 24h 內接洽 + 預約丈量", IF(Q2:Q="A 主力", "主力設計師 48h 內接洽", IF(Q2:Q="C 訓練組", "訓練組設計師 72h 內接洽", IF(Q2:Q="D 轉 GLV", "婉拒並推 GLV 系統櫃方案", "—"))))))))}';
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
 *  線索分頁 → Notion「客戶資料庫」每日同步（v2 修正版 2026-08-29）
 *
 *  貼法：整段貼在現有 google-apps-script.gs 的最後面。
 *        如果之前已貼過 v1，先把 v1 那整段刪掉再貼這份。
 * ========================================================================== */

const NOTION_DATA_SOURCE_ID = '303cf82e-3560-8310-8913-8759bc1b489a';
const NOTION_API_VERSION    = '2025-09-03';
const NEXT_LEAD_CODE_START  = 1347;   // Carol 明訂的起始編號
const NOTION_SYNC_TZ        = 'Asia/Taipei';
const NOTION_SLEEP_MS       = 400;    // 每筆之間的間隔，壓在 Notion 限流以下
const NOTION_MAX_RETRY_429  = 4;      // 只有「被限流」才重試

// 內部測試 / 同事帳號
const STAFF_EMAILS       = ['carol@goodlivingnotes.com', 'carol1986614@gmail.com', 'ivychiang@goodlivingnotes.com'];
const STAFF_EMAIL_DOMAIN = '@goodlivingnotes.com';
const BLOCK_STAFF_DOMAIN = true;
const TEST_PHONES        = ['0918860614', '0'];   // 比對「正規化後」的值
const TEST_NAME_PATTERN  = /test|測試/i;

// 客戶編號：只認 3～4 位數且後面不再接數字
const LEAD_CODE_RE  = /^(\d{3,4})(?!\d)/;
const LEAD_CODE_MIN = 100;
const LEAD_CODE_MAX = 9999;

// Sheet 表頭別名（表頭有微調也不會抓錯欄）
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
  budget:   ['期待預算(萬)'],
  design:   ['設計需求'],
  memo:     ['其他備註'],
  channel:  ['認識管道'],
  visit:    ['希望現勘'],
  addr:     ['地址', '聯絡地址'],
  line:     ['LINE ID', 'Line ID', 'LINE_ID', 'LineID'],
  raw:      ['完整 JSON', '完整JSON']
};

const CASE_TYPE_LABELS = {
  new_house:     '新成屋 / 預售客變',
  midage:        '中古屋（5-25 年，大樓/公寓）',
  old_house:     '老屋（25 年+，大樓/公寓）',
  townhouse_mid: '透天（5-25 年）',
  townhouse_old: '透天老屋（25 年+）'
};

function getNotionToken_() {
  const token = PropertiesService.getScriptProperties().getProperty('NOTION_TOKEN');
  if (!token) throw new Error('缺少 NOTION_TOKEN');
  return token;
}

function notionRequest_(method, path, payload) {
  const options = {
    method: method,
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

// 電話正規化：918860614 → 0918860614；886918860614 → 0918860614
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

// 注意：不能用 v || ''，數字 0 會被當成空值
function txt_(row, ctx, key) {
  const v = rawCell_(row, ctx, key);
  return (v === null || v === undefined) ? '' : String(v).trim();
}

function isBlankRow_(row) {
  return row.every(v => v === '' || v === null || v === undefined);
}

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

function mapRowToRecord_(row, ctx) {
  const name = txt_(row, ctx, 'name');
  if (!name) return { ok: false, reason: '沒有姓名' };

  const emailRaw   = txt_(row, ctx, 'email');
  const emailLower = emailRaw.toLowerCase();
  const phoneNorm  = normPhone_(rawCell_(row, ctx, 'phone'));

  if (TEST_NAME_PATTERN.test(name)) return { ok: false, reason: '姓名含 test/測試' };
  if (STAFF_EMAILS.indexOf(emailLower) !== -1) return { ok: false, reason: '內部測試信箱：' + emailRaw };
  if (BLOCK_STAFF_DOMAIN && emailLower.endsWith(STAFF_EMAIL_DOMAIN)) {
    return { ok: false, reason: '⚠️ 公司信箱送出（可能是同事代填，請人工確認）：' + emailRaw };
  }
  if (TEST_PHONES.indexOf(phoneNorm) !== -1) return { ok: false, reason: '測試電話：' + phoneNorm };

  const flags = [];

  let phoneOut = phoneNorm;
  if (phoneNorm && phoneNorm.length < 8) {
    flags.push('⚠️電話待確認(原填:' + txt_(row, ctx, 'phone') + ')');
    phoneOut = '';
  }

  let emailOut = '';
  if (emailRaw) {
    if (isValidEmail_(emailRaw)) emailOut = emailLower;
    else flags.push('⚠️Email 格式待確認(原填:' + emailRaw + ')');
  }

  const caseTypeRaw = txt_(row, ctx, 'caseType');
  const city        = txt_(row, ctx, 'city');
  const addr        = txt_(row, ctx, 'addr');

  const n = [];
  const push = (label, key, suffix) => {
    const v = txt_(row, ctx, key);
    if (v !== '') n.push(label + v + (suffix || ''));
  };
  n.push('【線上估價網站線索】');
  if (caseTypeRaw !== '') n.push('案型:' + (CASE_TYPE_LABELS[caseTypeRaw] || caseTypeRaw));
  push('屋齡:', 'age', '年');
  push('坪數:', 'ping', '坪');
  const low = txt_(row, ctx, 'low'), high = txt_(row, ctx, 'high'), mid = txt_(row, ctx, 'mid');
  if (low !== '' || high !== '') n.push('預估總價:' + low + '-' + high + '萬(中心' + mid + '萬)');
  push('期待預算:', 'budget', '萬');
  push('認識管道:', 'channel');
  push('設計需求:', 'design');
  push('其他備註:', 'memo');
  const visit = txt_(row, ctx, 'visit');
  if (visit !== '') n.push('希望現勘:' + (visit === 'yes' ? '是' : visit === 'no' ? '否' : visit));
  flags.forEach(f => n.push(f));

  return {
    ok: true,
    rec: {
      name:    name,
      email:   emailOut,
      phone:   phoneOut,
      lineId:  txt_(row, ctx, 'line'),
      address: [city, addr].filter(Boolean).join(' '),
      category: '住宅',
      contactDate: contactDateOf_(rawCell_(row, ctx, 'ts')),
      leadId:  leadIdOf_(rawCell_(row, ctx, 'ts')),
      note:    n.join('｜')
    }
  };
}

function rt_(text) {
  return [{ text: { content: String(text || '').substring(0, 2000) } }];
}

function createNotionCustomer_(rec, code) {
  const note = rec.leadId
    ? (rec.note.substring(0, 1900) + '｜LEADID:' + rec.leadId)
    : rec.note.substring(0, 2000);

  const properties = {
    '名稱': { title: [{ text: { content: (code + '-' + rec.name).substring(0, 2000) } }] },
    '狀態': { status: { name: '尚未聯絡' } },
    '分類': { select: { name: rec.category } },
    '備註': { rich_text: [{ text: { content: note } }] }
  };
  if (rec.email)       properties['電子信箱'] = { email: rec.email };
  if (rec.phone)       properties['聯絡電話'] = { phone_number: rec.phone };
  if (rec.lineId)      properties['Line ID'] = { rich_text: rt_(rec.lineId) };
  if (rec.address)     properties['聯絡地址(需確認)'] = { rich_text: rt_(rec.address) };
  if (rec.contactDate) properties['接觸日期'] = { date: { start: rec.contactDate } };

  return notionRequest_('POST', '/pages', {
    icon: { type: 'emoji', emoji: '🌐' },
    parent: { type: 'data_source_id', data_source_id: NOTION_DATA_SOURCE_ID },
    properties: properties
  });
}

function createWithRetry_(rec, code) {
  for (let i = 0; i < NOTION_MAX_RETRY_429; i++) {
    try {
      return createNotionCustomer_(rec, code);
    } catch (e) {
      if (String(e).indexOf('Notion API 錯誤 429') === -1) throw e;
      Utilities.sleep(Math.pow(2, i) * 1000);
    }
  }
  throw new Error('被 Notion 限流，重試 ' + NOTION_MAX_RETRY_429 + ' 次仍失敗：' + rec.name);
}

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
    const pk = phoneKey_(rec.phone);
    const ek = rec.email;
    const lk = rec.leadId;

    if (lk && leadIds.has(lk)) return;
    if (pk && phones.has(pk)) return;
    if (ek && emails.has(ek)) return;
    if (bareTitles.has(rec.name.replace(/\s+/g, '').toLowerCase())) {
      skipped.push('第 ' + rowNo + ' 列（' + rec.name + '）：CRM 已有同名但無編號的卡，為避免重複先不建立，請人工確認');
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

  return { plan: plan, skipped: skipped, scanned: scanned, header: ctx.header };
}

// ===== 進入點 1：測試連線 =====
function testNotionConnection() {
  const resp = notionRequest_('POST', '/data_sources/' + NOTION_DATA_SOURCE_ID + '/query', { page_size: 1 });
  const first = (resp.results && resp.results.length) ? getTitleText_(resp.results[0]) : '(資料庫目前沒有資料)';
  Logger.log('連線成功，第一筆名稱範例：' + first);
}

// ===== 進入點 2：試跑（完全不寫入）=====
function previewNewLeads() {
  const p = buildSyncPlan_();
  Logger.log('線索分頁實際表頭（' + p.header.length + ' 欄）：' + JSON.stringify(p.header));
  Logger.log('掃描有資料的列：' + p.scanned + ' 列');
  Logger.log('會新增 ' + p.plan.length + ' 筆：\n' +
    (p.plan.map(x => x.code + '-' + x.rec.name + '（' + x.rec.category + '｜電話 ' + (x.rec.phone || '無') + '）').join('\n') || '（無）'));
  Logger.log('略過 ' + p.skipped.length + ' 筆：\n' + (p.skipped.join('\n') || '（無）'));
}

// ===== 進入點 3：正式同步 =====
function syncNewLeadsToNotion() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(0)) { Logger.log('另一個同步正在執行，本次略過'); return; }

  const created = [], failed = [];
  let plan = null;
  try {
    plan = buildSyncPlan_();

    plan.plan.forEach(item => {
      try {
        createWithRetry_(item.rec, item.code);
        created.push(item.code + '-' + item.rec.name);
        Logger.log('新增客戶：' + item.code + '-' + item.rec.name);
      } catch (e) {
        failed.push('第 ' + item.rowNo + ' 列 ' + item.rec.name + '：' + String(e).slice(0, 200));
        Logger.log('建立失敗：' + item.rec.name + '｜' + e);
      }
      Utilities.sleep(NOTION_SLEEP_MS);
    });
  } finally {
    lock.releaseLock();
  }

  const skipped = plan ? plan.skipped : [];
  Logger.log('本次結果：新增 ' + created.length + ' 筆、失敗 ' + failed.length + ' 筆、略過 ' + skipped.length + ' 筆');
  if (skipped.length) Logger.log('略過明細：\n' + skipped.join('\n'));

  if (created.length || failed.length) {
    try {
      MailApp.sendEmail({
        to: NOTIFY_EMAIL,
        subject: '[Notion 客戶同步] 新增 ' + created.length + '／失敗 ' + failed.length,
        body: [
          '■ 已新增（' + created.length + '）',
          created.join('\n') || '（無）',
          '',
          '■ 失敗，未進 CRM（' + failed.length + '）',
          '明天會再嘗試一次，但請順手確認 Notion 是否其實已經建好，避免重複。',
          failed.join('\n') || '（無）',
          '',
          '■ 本次略過（' + skipped.length + '）',
          skipped.join('\n') || '（無）'
        ].join('\n')
      });
    } catch (e) {
      Logger.log('通知信寄送失敗：' + e);
    }
  }
}

// ===== 進入點 4：建立每日觸發器 =====
function setupNotionSyncTrigger() {
  ScriptApp.getProjectTriggers().forEach(t => {
    if (t.getHandlerFunction() === 'syncNewLeadsToNotion') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('syncNewLeadsToNotion')
    .timeBased()
    .everyDays(1)
    .atHour(8)
    .inTimezone(NOTION_SYNC_TZ)
    .create();
  Logger.log('觸發器已建立：每天台灣時間約 08:00 執行');
}
