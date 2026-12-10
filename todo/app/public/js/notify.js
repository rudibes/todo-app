// Pushmeldingen op dit apparaat aan- en uitzetten.
const b64uToBytes = s => {
  const pad = '='.repeat((4 - (s.length % 4)) % 4);
  const raw = atob((s + pad).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(raw, c => c.charCodeAt(0));
};

export function pushSupported() {
  return 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window && window.isSecureContext;
}

async function registration() {
  if (!pushSupported()) return null;
  return navigator.serviceWorker.getRegistration();
}

// 'unsupported' | 'denied' | 'on' | 'off'
export async function pushState() {
  if (!pushSupported()) return 'unsupported';
  if (Notification.permission === 'denied') return 'denied';
  const reg = await registration();
  if (!reg) return 'unsupported';
  const sub = await reg.pushManager.getSubscription();
  return sub ? 'on' : 'off';
}

async function post(url, body) {
  const r = await fetch(url, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || `Fout ${r.status}`);
  return r.json();
}

export async function enablePush() {
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') throw new Error('Je hebt geen toestemming gegeven voor meldingen.');
  const reg = await navigator.serviceWorker.ready;
  const { publicKey } = await (await fetch('api/push/key', { credentials: 'same-origin' })).json();
  let sub = await reg.pushManager.getSubscription();
  if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64uToBytes(publicKey) });
  await post('api/push/subscribe', { subscription: sub.toJSON() });
}

export async function disablePush() {
  const reg = await registration();
  const sub = reg && await reg.pushManager.getSubscription();
  if (!sub) return;
  await post('api/push/unsubscribe', { endpoint: sub.endpoint }).catch(() => {});
  await sub.unsubscribe();
}

// Bij het opstarten het abonnement opnieuw doorgeven (bv. na terugzetten van een backup).
export async function refreshPush() {
  try {
    const reg = await registration();
    const sub = reg && await reg.pushManager.getSubscription();
    if (sub) await post('api/push/subscribe', { subscription: sub.toJSON() });
  } catch { /* offline */ }
}

export const testPush = () => post('api/push/test', {});

export async function getSettings() {
  const r = await fetch('api/settings', { credentials: 'same-origin' });
  if (!r.ok) throw new Error('Instellingen ophalen mislukt');
  return r.json();
}
export async function putSettings(s) {
  const r = await fetch('api/settings', { method: 'PUT', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(s) });
  if (!r.ok) throw new Error('Opslaan mislukt');
  return r.json();
}
