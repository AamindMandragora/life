// Push notifications on this device: turn on, test, and keep the server's copy of the subscription in sync.
import { api, toast } from '/ui.js';

const ios = /iphone|ipad|ipod/i.test(navigator.userAgent);
const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
const deviceName = () => (ios ? 'iPhone' : /android/i.test(navigator.userAgent) ? 'Android' : /mac/i.test(navigator.platform) ? 'Mac' : /win/i.test(navigator.platform) ? 'Windows' : 'Linux') + ' · ' + (/firefox/i.test(navigator.userAgent) ? 'Firefox' : /edg\//i.test(navigator.userAgent) ? 'Edge' : /chrome/i.test(navigator.userAgent) ? 'Chrome' : 'Safari');
const keyBytes = (k) => Uint8Array.from(atob(k.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (k.length % 4)) % 4)), (c) => c.charCodeAt(0));
const sameKey = (sub, key) => { try { const a = new Uint8Array(sub.options.applicationServerKey); return a.length === key.length && a.every((v, i) => v === key[i]); } catch { return true; } };
const send = (sub) => api('push/subscribe', { method: 'POST', body: sub.toJSON(), headers: { 'x-device': deviceName() } });

// Why notifications can't work here, or null.
export function blocker() {
  if (!('serviceWorker' in navigator) || !('PushManager' in window)) return ios && !standalone ? 'On iPhone, first add Life to your Home Screen (Share → Add to Home Screen), then open it from there.' : 'This browser does not support notifications.';
  if (Notification.permission === 'denied') return 'Notifications are blocked for this site. Allow them in your browser or phone settings, then try again.';
  return null;
}

export async function status() {
  const reg = await navigator.serviceWorker?.ready;
  const sub = await reg?.pushManager.getSubscription();
  const s = await api('push/status' + (sub ? '?endpoint=' + encodeURIComponent(sub.endpoint) : '')).catch(() => null);
  return { permission: typeof Notification === 'undefined' ? 'unsupported' : Notification.permission, subscribed: !!sub, server: s, blocker: blocker() };
}

export async function enable() {
  const b = blocker();
  if (b) return toast(b);
  if ((await Notification.requestPermission()) !== 'granted') return toast('Notifications were not allowed.');
  const reg = await navigator.serviceWorker.ready;
  const { key } = await api('push/key');
  const k = keyBytes(key);
  let sub = await reg.pushManager.getSubscription();
  // A subscription made with an older server key never works; replace it.
  if (sub && !sameKey(sub, k)) { await sub.unsubscribe().catch(() => {}); sub = null; }
  sub ||= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: k });
  const r = await send(sub);
  toast(`Notifications on (${r.devices} device${r.devices === 1 ? '' : 's'}). Sending a test…`);
  await test();
}

export async function test() {
  const r = await api('push/test', { method: 'POST', body: {} });
  if (!r.devices) return toast('No devices have notifications on. Tap "Turn on for this device".');
  const bad = r.results.filter((x) => x.result !== 'delivered');
  toast(bad.length ? `Delivered to ${r.delivered} of ${r.devices}. ${bad.map((x) => x.device + ': ' + x.result).join('; ')}` : `Sent to ${r.delivered} device${r.delivered === 1 ? '' : 's'}. It should pop up in a few seconds.`);
  return r;
}

// On every launch: if this device has permission, make sure the server has its current subscription.
export async function resync() {
  try {
    if (blocker() || Notification.permission !== 'granted') return;
    const reg = await navigator.serviceWorker.ready;
    const { key } = await api('push/key');
    const k = keyBytes(key);
    let sub = await reg.pushManager.getSubscription();
    if (sub && !sameKey(sub, k)) { await sub.unsubscribe().catch(() => {}); sub = null; }
    sub ||= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: k });
    const st = await api('push/status?endpoint=' + encodeURIComponent(sub.endpoint));
    if (!st.this_device) await send(sub);
  } catch (e) { console.warn('push resync', e); }
}
