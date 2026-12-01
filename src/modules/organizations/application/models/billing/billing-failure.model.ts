/**
 * Why Billing confirmed no entitlement: not configured, a refusal (`401`, `403` or another client
 * error, a token it does not trust included), an answer outside its contract, or unavailable (a
 * server error, `429`, a timeout, a transport failure or an open circuit).
 */
export type BillingFailure = 'unconfigured' | 'refused' | 'invalid' | 'unavailable';
