/**
 * Snow Route ⇄ Google Sheet sync.
 *
 * Setup (once): in your Google Sheet open Extensions → Apps Script, replace everything with this file,
 * click Deploy → New deployment → type "Web app", Execute as "Me", Who has access "Anyone", Deploy,
 * allow access, then copy the Web app URL into the app (Forecast tab → Google Sheet sync).
 *
 * The app keeps its data in three tabs it creates: App Houses, App Expenses, App Settings.
 * You can edit Status, Name, Phone, Agreed price or Notes in those tabs; phones pick the change up on their next sync.
 * Anyone with the Web app URL can read and change those tabs, so keep the URL private.
 */
const TABS = { houses: 'App Houses', expenses: 'App Expenses', settings: 'App Settings' };

function doGet() {
  return json_({ ok: true, rev: rev_(), tabs: read_() });
}

function doPost(e) {
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const body = JSON.parse(e.postData.contents);
    const rev = rev_();
    // Someone else wrote since this phone last read: it must read again and merge first.
    if (body.baseRev !== rev) return json_({ ok: false, conflict: true, rev: rev });
    const ss = SpreadsheetApp.getActive();
    Object.keys(TABS).forEach(function (key) {
      const rows = body.tabs && body.tabs[key];
      if (!rows || !rows.length) return;
      const sheet = ss.getSheetByName(TABS[key]) || ss.insertSheet(TABS[key]);
      sheet.clearContents();
      const width = rows[0].length;
      const range = sheet.getRange(1, 1, rows.length, width);
      range.setNumberFormat('@'); // keep phone numbers, dates and IDs exactly as written
      range.setValues(rows.map(function (r) { return r.slice(0, width).concat(new Array(Math.max(0, width - r.length)).fill('')); }));
      sheet.getRange(1, 1, 1, width).setFontWeight('bold');
      sheet.setFrozenRows(1);
    });
    setRev_(rev + 1);
    return json_({ ok: true, rev: rev + 1 });
  } finally {
    lock.releaseLock();
  }
}

/** A hand edit in an app tab marks that row as newest, so phones take it instead of overwriting it. */
function onEdit(e) {
  const sheet = e.range.getSheet();
  const name = sheet.getName();
  if (name !== TABS.houses && name !== TABS.expenses) return;
  if (e.range.getRow() < 2) return;
  const head = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0];
  const col = head.indexOf('Updated') + 1;
  if (!col) return;
  for (let r = e.range.getRow(); r <= e.range.getLastRow(); r++) sheet.getRange(r, col).setValue(String(Date.now()));
  setRev_(rev_() + 1);
}

function read_() {
  const ss = SpreadsheetApp.getActive();
  const out = {};
  Object.keys(TABS).forEach(function (key) {
    const sheet = ss.getSheetByName(TABS[key]);
    if (!sheet || sheet.getLastRow() === 0) return;
    out[key] = sheet.getDataRange().getDisplayValues();
  });
  return out;
}

function rev_() {
  return Number(PropertiesService.getScriptProperties().getProperty('rev') || 0);
}

function setRev_(n) {
  PropertiesService.getScriptProperties().setProperty('rev', String(n));
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
