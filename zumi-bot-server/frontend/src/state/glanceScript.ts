/**
 * Contains no credential: Scriptable keeps the one-time entry in Keychain. The update time is a live relative date, since iOS keeps
 * showing a drawn widget for as long as it likes; a revoked token is asked for again when the script runs in the app.
 */
export function scriptableScript(origin: string): string {
  return `const origin = ${JSON.stringify(origin)};
const key = 'zumibot-glance:' + origin;
const lastKey = key + ':at';
async function askToken() {
  const ask = new Alert();
  ask.message = 'Paste your ZumiBot widget token';
  ask.addSecureTextField('Token');
  ask.addAction('Save');
  ask.addCancelAction('Cancel');
  if (await ask.presentAlert() === 0 && ask.textFieldValue(0).trim()) Keychain.set(key, ask.textFieldValue(0).trim());
}
if (config.runsInApp && !Keychain.contains(key)) await askToken();
const widget = new ListWidget();
widget.url = origin + '/glance';
widget.refreshAfterDate = new Date(Date.now() + 15 * 60 * 1000);
widget.backgroundColor = Color.dynamic(new Color('#ffffff'), new Color('#13161c'));
widget.setPadding(16, 16, 16, 16);
const ink = Color.dynamic(new Color('#121620'), new Color('#eef2f8'));
function line(text, size = 14) { const t = widget.addText(text); t.textColor = ink; t.font = Font.systemFont(size); }
line('ZumiBot', 14);
widget.addSpacer();
let snapshot = null;
async function load() {
  const req = new Request(origin + '/api/glance');
  req.headers = { Authorization: 'Bearer ' + Keychain.get(key) };
  req.timeoutInterval = 10;
  const data = await req.loadJSON();
  return { status: req.response.statusCode, data };
}
try {
  if (!Keychain.contains(key)) throw new Error('missing');
  let got = await load();
  if (got.status === 401 && config.runsInApp) {
    Keychain.remove(key);
    await askToken();
    if (!Keychain.contains(key)) throw new Error('missing');
    got = await load();
  }
  const data = got.data;
  if (got.status !== 200 || data.v !== 1 || data.currency !== 'USD' ||
      !['running', 'waiting', 'spentToday', 'at'].every(k => Number.isFinite(data[k]) && data[k] >= 0)) throw new Error('offline');
  snapshot = data;
  Keychain.set(lastKey, String(data.at));
} catch {}
if (snapshot) {
  if (config.widgetFamily === 'medium') {
    line(snapshot.running + ' running · ' + snapshot.waiting + ' waiting', 22);
    line('$' + snapshot.spentToday.toFixed(2) + ' spent today', 18);
  } else {
    line(snapshot.running + ' running');
    line(snapshot.waiting + ' waiting');
    line('$' + snapshot.spentToday.toFixed(2) + ' today');
  }
} else line('Offline', 22);
widget.addSpacer();
if (Keychain.contains(lastKey)) {
  line('Updated', 11);
  const when = widget.addDate(new Date(Number(Keychain.get(lastKey))));
  when.applyRelativeStyle();
  when.textColor = ink;
  when.font = Font.systemFont(11);
}
Script.setWidget(widget);
if (config.runsInApp) {
  if (config.widgetFamily === 'medium') await widget.presentMedium();
  else await widget.presentSmall();
}
Script.complete();`
}
