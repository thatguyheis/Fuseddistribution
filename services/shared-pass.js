// Signed pass that lets an Owner or Admin session on the Fused Dashboard open the
// coin production desk without a second link. Shipping signs it; the coin desk checks it.
// Format: <expiry ms>.<hex HMAC-SHA256 of "coin-review:reviewer:<expiry>"> keyed by DESK_HANDOFF_KEY.
export const passCookie = '__Secure-coin_review_lead';
const encoder = new TextEncoder();
async function sign(key, expiry) {
  const k = await crypto.subtle.importKey('raw', encoder.encode(key), {name:'HMAC',hash:'SHA-256'}, false, ['sign']);
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', k, encoder.encode('coin-review:reviewer:' + expiry)));
  return Array.from(mac, b => b.toString(16).padStart(2, '0')).join('');
}
export async function makePass(key, lifetimeMs) {
  if (typeof key !== 'string' || key.length < 32) return null;
  const expiry = Date.now() + lifetimeMs;
  return expiry + '.' + await sign(key, expiry);
}
export async function checkPass(key, value) {
  if (typeof key !== 'string' || key.length < 32) return false;
  const match = /^(\d{13})\.([a-f0-9]{64})$/.exec(value || '');
  if (!match || Number(match[1]) <= Date.now()) return false;
  const expected = await sign(key, match[1]);
  let diff = 0;
  for (let i = 0; i < 64; i++) diff |= expected.charCodeAt(i) ^ match[2].charCodeAt(i);
  return diff === 0;
}
