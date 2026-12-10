/**
 * Value for Express's `trust proxy` from `TRUST_PROXY` (KI-54).
 *
 * Unset/`false`: the API is reached directly; `X-Forwarded-For` and CDN country headers are
 * ignored, because any client could send them. A number is how many proxies sit in front
 * (`1` for one load balancer); anything else is passed through as Express's list of trusted
 * addresses/subnets (e.g. `loopback, uniquelocal`). `true` (trust every hop) is refused: it
 * lets the client pick its own IP again.
 */
export type TrustProxy = false | number | string;

export function parseTrustProxy(raw: string | undefined): TrustProxy {
  const value = (raw ?? '').trim();
  if (value === '' || value.toLowerCase() === 'false' || value === '0') return false;
  if (/^\d+$/.test(value)) return Number(value);
  if (value.toLowerCase() === 'true') {
    throw new Error('TRUST_PROXY=true would trust any client-sent X-Forwarded-For; set the number of proxies (e.g. 1) instead');
  }
  return value;
}
