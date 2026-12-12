import { getPg } from '@infrastructure/db/postgres';
import { getRedis } from '@infrastructure/redis';
import { config, isAutopayEnabled } from '@config';
import { GatewaySubscriptionState, PhonePeApiError, PhonePeAutopay, newMerchantId } from '@shared/billing/phonepe-autopay';
import { BillingRepository, PRO_PLAN, istDate, rupees } from './billing.repository';

/** Renewal starts this long before the paid period ends (notice + 24 h wait + PhonePe's retries). */
export const RENEW_BEFORE_DAYS = 3;
/** Renewal attempts per period; one a day after a failure. */
export const RENEWAL_ATTEMPTS = 3;
/** Stop renewing a period that ended this long ago (the user can set up AutoPay again). */
export const RENEW_LAPSED_UP_TO_DAYS = 7;
/** Wait after the pre-debit notice before debiting (PhonePe: 24 h). */
export const REDEEM_DELAY_MS = 24 * 60 * 60_000 + 5 * 60_000;
/** PhonePe retries a debit for up to 48 h; after this long without an answer we stop asking. */
const STATUS_GIVE_UP_MS = 4 * 24 * 60 * 60_000;
/** Setup orders expire after an hour at PhonePe. */
const SETUP_GIVE_UP_MS = 2 * 60 * 60_000;

export type MandateState =
  'SETUP_PENDING' | 'ACTIVE' | 'PAUSED' | 'CANCEL_REQUESTED' | 'SETUP_FAILED' | 'CANCELLED' | 'REVOKED' | 'EXPIRED';
const LIVE: MandateState[] = ['SETUP_PENDING', 'ACTIVE', 'PAUSED', 'CANCEL_REQUESTED'];

interface Charge {
  merchant_order_id: string;
  merchant_subscription_id: string;
  user_id: string;
  kind: 'SETUP' | 'RENEWAL';
  amount_paise: number;
  renews_period_end: Date | null;
  attempt: number;
  state: string;
  redeem_after: Date | null;
  created_at: Date;
}

/** PhonePe's mandate state → ours. `null`: keep ours (a change is in progress). */
export function mandateStateFor(gateway: GatewaySubscriptionState): MandateState | null {
  switch (gateway) {
    case 'ACTIVE':
      return 'ACTIVE';
    case 'PAUSED':
    case 'PAUSE_IN_PROGRESS':
    case 'UNPAUSE_IN_PROGRESS':
      return 'PAUSED';
    case 'CANCELLED':
      return 'CANCELLED';
    case 'REVOKED':
    case 'REVOKE_IN_PROGRESS':
      return 'REVOKED';
    case 'EXPIRED':
      return 'EXPIRED';
    case 'FAILED':
      return 'SETUP_FAILED';
    default:
      return null; // ACTIVATION_IN_PROGRESS, CANCEL_IN_PROGRESS
  }
}

const codeOf = (error: unknown): string => (error instanceof PhonePeApiError ? error.code : 'ERROR').slice(0, 64);

export class AutopayService {
  constructor(private readonly repo = new BillingRepository()) {}

  private get db() {
    return getPg();
  }

  // ---- user actions -------------------------------------------------------------------------

  /** Starts a mandate. The user approves it in their UPI app at the returned URL and pays the first period. */
  async start(userId: string): Promise<string> {
    if (!isAutopayEnabled()) throw new Error('BILLING_NOT_CONFIGURED');
    let live: Awaited<ReturnType<AutopayService['liveMandate']>> | null = await this.liveMandate(userId);
    if (live?.state === 'SETUP_PENDING') {
      // Back from an abandoned attempt: settle it first; reuse it if it can still be approved.
      await this.reconcileCharge(live.setup_order_id);
      live = await this.liveMandate(userId);
      if (live?.state === 'SETUP_PENDING') {
        if (live.redirect_url && Date.now() - live.created_at.getTime() < 50 * 60_000) return live.redirect_url;
        await this.abandonSetup(live.merchant_subscription_id, live.setup_order_id);
        live = null;
      }
    }
    if (live) throw new Error('AUTOPAY_ALREADY_ACTIVE'); // ACTIVE, PAUSED, or completed just now

    const merchantSubscriptionId = newMerchantId('SUB');
    const merchantOrderId = newMerchantId('ORD');
    try {
      await this.repo.inTransaction(async (db) => {
        await db.query(
          `INSERT INTO billing_mandates (merchant_subscription_id, user_id, setup_order_id, amount_paise) VALUES ($1, $2, $3, $4)`,
          [merchantSubscriptionId, userId, merchantOrderId, PRO_PLAN.amountPaise],
        );
        await db.query(
          `INSERT INTO billing_charges (merchant_order_id, merchant_subscription_id, user_id, kind, amount_paise, state, next_check_at)
           VALUES ($1, $2, $3, 'SETUP', $4, 'PENDING', NOW() + INTERVAL '5 minutes')`,
          [merchantOrderId, merchantSubscriptionId, userId, PRO_PLAN.amountPaise],
        );
      });
    } catch (error) {
      if ((error as { code?: string }).code === '23505') throw new Error('AUTOPAY_ALREADY_ACTIVE'); // a second tab won the race
      throw error;
    }

    try {
      const res = await PhonePeAutopay.setup({
        merchantOrderId,
        merchantSubscriptionId,
        amountPaise: PRO_PLAN.amountPaise,
        redirectUrl: `${config.FRONTEND_URL}/billing?autopay=returned`,
      });
      await this.db.query(`UPDATE billing_mandates SET redirect_url = $2, updated_at = NOW() WHERE merchant_subscription_id = $1`, [
        merchantSubscriptionId,
        res.redirectUrl,
      ]);
      return res.redirectUrl;
    } catch (error) {
      await this.abandonSetup(merchantSubscriptionId, merchantOrderId, codeOf(error));
      throw new Error(`PhonePe AutoPay setup failed: ${(error as Error).message}`);
    }
  }

  /** Stops renewals. PRO stays until the end of the paid period. */
  async cancel(userId: string): Promise<void> {
    const live = await this.liveMandate(userId);
    if (!live) throw new Error('AUTOPAY_NOT_ACTIVE');
    if (live.state === 'SETUP_PENDING') {
      await this.abandonSetup(live.merchant_subscription_id, live.setup_order_id, 'CANCELLED_BY_USER');
      return;
    }
    if (live.state === 'CANCEL_REQUESTED') return;
    try {
      await PhonePeAutopay.cancel(live.merchant_subscription_id);
    } catch (error) {
      // Already cancelled or revoked at PhonePe: take their state.
      if (!(error instanceof PhonePeApiError) || error.retryable) throw error;
    }
    await this.repo.inTransaction(async (db) => {
      await db.query(`UPDATE billing_mandates SET state = 'CANCEL_REQUESTED', updated_at = NOW() WHERE merchant_subscription_id = $1`, [
        live.merchant_subscription_id,
      ]);
      // Debits not yet sent to the bank are dropped; one already in flight finishes either way.
      await db.query(
        `UPDATE billing_charges SET state = 'FAILED', gateway_code = 'CANCELLED_BY_USER', completed_at = NOW()
          WHERE merchant_subscription_id = $1 AND state IN ('NOTIFY_PENDING', 'NOTIFIED')`,
        [live.merchant_subscription_id],
      );
    });
    await this.syncMandate(live.merchant_subscription_id).catch(() => undefined);
  }

  async summary(userId: string) {
    const live = await this.liveMandate(userId);
    if (live?.state === 'SETUP_PENDING') {
      // Probably just back from PhonePe: settle the setup now rather than at the next worker pass.
      await this.reconcileCharge(live.setup_order_id).catch((e) => console.error('❌ [Billing] setup status:', (e as Error).message));
    }
    const [plan, mandate, nextCharge, profile, invoices] = await Promise.all([
      this.repo.plan(userId),
      this.liveMandate(userId),
      this.db
        .query(
          `SELECT state, amount_paise, redeem_after, attempt, gateway_code, created_at FROM billing_charges
            WHERE user_id = $1 AND kind = 'RENEWAL' ORDER BY created_at DESC LIMIT 1`,
          [userId],
        )
        .then((r) => r.rows[0] ?? null),
      this.repo.getProfile(userId),
      this.repo.listInvoices(userId),
    ]);
    return {
      autopayAvailable: isAutopayEnabled(),
      price: { amountPaise: PRO_PLAN.amountPaise, periodDays: PRO_PLAN.periodDays, gstIncluded: true },
      plan,
      mandate: mandate
        ? {
            state: mandate.state as MandateState,
            amountPaise: mandate.amount_paise,
            createdAt: mandate.created_at,
            activatedAt: mandate.activated_at,
          }
        : null,
      lastRenewal: nextCharge
        ? {
            state: nextCharge.state as string,
            amountPaise: nextCharge.amount_paise as number,
            debitAfter: nextCharge.redeem_after as Date | null,
            attempt: nextCharge.attempt as number,
            failureCode: nextCharge.state === 'FAILED' ? (nextCharge.gateway_code as string | null) : null,
          }
        : null,
      profile,
      invoices: invoices.map((i) => ({ number: i.number, issuedAt: i.issued_at, totalPaise: i.total_paise, periodEnd: i.period_end })),
    };
  }

  // ---- background work (billing worker, webhooks) --------------------------------------------

  /** One pass: start due renewals, then move every open charge on. */
  async tick(now = new Date()): Promise<{ renewals: number; checked: number }> {
    const renewals = await this.startDueRenewals(now);
    const { rows } = await this.db.query<{ merchant_order_id: string }>(
      `SELECT merchant_order_id FROM billing_charges WHERE state NOT IN ('COMPLETED', 'FAILED') AND next_check_at <= $1
        ORDER BY next_check_at LIMIT 100`,
      [now],
    );
    for (const { merchant_order_id } of rows) {
      await this.reconcileCharge(merchant_order_id).catch((e) => console.error(`❌ [Billing] ${merchant_order_id}:`, (e as Error).message));
    }
    const { rows: cancelling } = await this.db.query<{ merchant_subscription_id: string }>(
      `SELECT merchant_subscription_id FROM billing_mandates WHERE state = 'CANCEL_REQUESTED' LIMIT 50`,
    );
    for (const m of cancelling) await this.syncMandate(m.merchant_subscription_id).catch(() => undefined);
    return { renewals, checked: rows.length };
  }

  /**
   * PhonePe webhook (already authenticated). The payload only says *what* changed; the status
   * API says what is true, so every event is answered by asking PhonePe.
   */
  async onWebhook(body: {
    event?: unknown;
    payload?: { merchantOrderId?: unknown; merchantSubscriptionId?: unknown; paymentFlow?: { merchantSubscriptionId?: unknown } };
  }): Promise<'handled' | 'ignored'> {
    const event = String(body.event ?? '');
    const orderId = body.payload?.merchantOrderId;
    const subscriptionId = body.payload?.merchantSubscriptionId ?? body.payload?.paymentFlow?.merchantSubscriptionId;
    if (typeof orderId === 'string' && orderId) {
      const exists = await this.db.query(`SELECT 1 FROM billing_charges WHERE merchant_order_id = $1`, [orderId]);
      if (!exists.rowCount) return 'ignored';
      // A "completed" event is checked even for a charge we had given up on: the money moved.
      await this.reconcileCharge(orderId, { evenIfFinal: event.endsWith('.completed') });
      return 'handled';
    }
    if (typeof subscriptionId === 'string' && subscriptionId) {
      return (await this.syncMandate(subscriptionId)) ? 'handled' : 'ignored';
    }
    return 'ignored';
  }

  /** Moves one charge on by asking PhonePe. Safe to call any number of times, from any replica. */
  async reconcileCharge(merchantOrderId: string, opts: { evenIfFinal?: boolean } = {}): Promise<void> {
    const { rows } = await this.db.query<Charge>(`SELECT * FROM billing_charges WHERE merchant_order_id = $1`, [merchantOrderId]);
    const charge = rows[0];
    if (!charge) return;
    if (charge.state === 'COMPLETED') return;
    if (charge.state === 'FAILED' && !opts.evenIfFinal) return;

    if (charge.state === 'NOTIFY_PENDING') return this.sendNotice(charge);
    if (charge.state === 'NOTIFIED') {
      if (charge.redeem_after && charge.redeem_after.getTime() > Date.now()) {
        await this.recheckAt(charge, charge.redeem_after);
        return;
      }
      return this.debit(charge);
    }

    // PENDING (setup), REDEEMING, or a final state we re-check: ask for the order's status.
    let status;
    try {
      status = await PhonePeAutopay.orderStatus(merchantOrderId);
    } catch (error) {
      if (error instanceof PhonePeApiError && !error.retryable && charge.state !== 'FAILED') {
        await this.failCharge(charge, codeOf(error));
      } else if (charge.state !== 'FAILED') {
        await this.recheckAt(charge, new Date(Date.now() + 10 * 60_000));
      }
      return;
    }
    if (status.state === 'COMPLETED') {
      if (status.amount !== undefined && Number(status.amount) !== charge.amount_paise) {
        console.error(
          `❌ [Billing] ${merchantOrderId}: paid ${status.amount} paise, expected ${charge.amount_paise}; needs a manual check`,
        );
        if (charge.state !== 'FAILED') await this.failCharge(charge, 'AMOUNT_MISMATCH', { silent: true });
        return;
      }
      await this.completeCharge(charge);
      return;
    }
    if (charge.state === 'FAILED') return;
    if (status.state === 'FAILED') {
      await this.failCharge(charge, (status.errorCode ?? status.paymentDetails?.at(-1)?.errorCode ?? 'FAILED').slice(0, 64));
      return;
    }
    const age = Date.now() - charge.created_at.getTime();
    const giveUp = charge.kind === 'SETUP' ? SETUP_GIVE_UP_MS : STATUS_GIVE_UP_MS;
    if (age > giveUp) await this.failCharge(charge, charge.kind === 'SETUP' ? 'SETUP_EXPIRED' : 'STATUS_TIMEOUT');
    else await this.recheckAt(charge, new Date(Date.now() + (charge.kind === 'SETUP' ? 2 : 30) * 60_000));
  }

  /** Brings our mandate state in line with PhonePe's. Returns false for an unknown mandate. */
  async syncMandate(merchantSubscriptionId: string): Promise<boolean> {
    const { rows } = await this.db.query<{ user_id: string; state: MandateState }>(
      `SELECT user_id, state FROM billing_mandates WHERE merchant_subscription_id = $1`,
      [merchantSubscriptionId],
    );
    const mandate = rows[0];
    if (!mandate) return false;
    if (mandate.state === 'SETUP_PENDING' || mandate.state === 'SETUP_FAILED') return true; // the setup order decides these
    const { state: gateway } = await PhonePeAutopay.subscriptionStatus(merchantSubscriptionId);
    const next = mandateStateFor(gateway);
    if (!next || next === mandate.state || (mandate.state === 'CANCEL_REQUESTED' && next === 'ACTIVE')) {
      await this.db.query(`UPDATE billing_mandates SET gateway_state = $2 WHERE merchant_subscription_id = $1`, [
        merchantSubscriptionId,
        gateway,
      ]);
      return true;
    }
    const ended = ['CANCELLED', 'REVOKED', 'EXPIRED', 'SETUP_FAILED'].includes(next);
    await this.repo.inTransaction(async (db) => {
      const { rowCount } = await db.query(
        `UPDATE billing_mandates SET state = $2, gateway_state = $3, updated_at = NOW(), ended_at = CASE WHEN $4 THEN NOW() ELSE ended_at END
          WHERE merchant_subscription_id = $1 AND state = $5`,
        [merchantSubscriptionId, next, gateway, ended, mandate.state],
      );
      if (!rowCount || !ended) return;
      await db.query(
        `UPDATE billing_charges SET state = 'FAILED', gateway_code = $2, completed_at = NOW()
          WHERE merchant_subscription_id = $1 AND state IN ('NOTIFY_PENDING', 'NOTIFIED')`,
        [merchantSubscriptionId, `MANDATE_${next}`],
      );
      if (next === 'REVOKED' || next === 'EXPIRED') {
        const { email, periodEnd } = await this.repo.userContact(db, mandate.user_id);
        await this.repo.queueMail(db, {
          to: email,
          subject: 'ApexMonitor AutoPay was turned off',
          text: [
            next === 'REVOKED'
              ? 'The AutoPay mandate for ApexMonitor PRO was turned off in your UPI app.'
              : 'Your AutoPay mandate for ApexMonitor PRO expired.',
            periodEnd ? `PRO stays active until ${istDate(periodEnd)}.` : '',
            `To keep PRO after that, set up AutoPay again: ${config.FRONTEND_URL}/billing`,
          ]
            .filter(Boolean)
            .join('\n\n'),
        });
      }
    });
    return true;
  }

  // ---- internals ----------------------------------------------------------------------------

  private async liveMandate(userId: string) {
    const { rows } = await this.db.query<{
      merchant_subscription_id: string;
      setup_order_id: string;
      state: MandateState;
      amount_paise: number;
      redirect_url: string | null;
      created_at: Date;
      activated_at: Date | null;
    }>(`SELECT * FROM billing_mandates WHERE user_id = $1 AND state = ANY($2) LIMIT 1`, [userId, LIVE]);
    return rows[0] ?? null;
  }

  private async abandonSetup(merchantSubscriptionId: string, merchantOrderId: string, code = 'ABANDONED'): Promise<void> {
    await this.repo.inTransaction(async (db) => {
      await db.query(
        `UPDATE billing_mandates SET state = 'SETUP_FAILED', ended_at = NOW(), updated_at = NOW()
          WHERE merchant_subscription_id = $1 AND state = 'SETUP_PENDING'`,
        [merchantSubscriptionId],
      );
      await db.query(
        `UPDATE billing_charges SET state = 'FAILED', gateway_code = $2, completed_at = NOW() WHERE merchant_order_id = $1 AND state = 'PENDING'`,
        [merchantOrderId, code.slice(0, 64)],
      );
    });
  }

  /** ACTIVE mandates whose paid period ends within RENEW_BEFORE_DAYS and that have no renewal under way. */
  private async startDueRenewals(now: Date): Promise<number> {
    const { rows } = await this.db.query<{ merchant_subscription_id: string; user_id: string; amount_paise: number; attempt: number }>(
      `SELECT m.merchant_subscription_id, m.user_id, m.amount_paise,
              COALESCE(f.failed, 0) + 1 AS attempt
         FROM billing_mandates m
         JOIN subscriptions s ON s.user_id = m.user_id
         LEFT JOIN LATERAL (
              SELECT count(*) FILTER (WHERE c.state = 'FAILED')::int AS failed,
                     count(*) FILTER (WHERE c.state <> 'FAILED')::int AS open_or_done,
                     max(c.completed_at) FILTER (WHERE c.state = 'FAILED') AS last_failed_at
                FROM billing_charges c
               WHERE c.merchant_subscription_id = m.merchant_subscription_id AND c.kind = 'RENEWAL'
                 AND c.renews_period_end = s.current_period_end) f ON TRUE
        WHERE m.state = 'ACTIVE'
          AND s.current_period_end IS NOT NULL
          AND s.current_period_end <= $1::timestamptz + make_interval(days => $2)
          AND s.current_period_end > $1::timestamptz - make_interval(days => $3)
          AND COALESCE(f.open_or_done, 0) = 0
          AND COALESCE(f.failed, 0) < $4
          AND (f.last_failed_at IS NULL OR f.last_failed_at <= $1::timestamptz - INTERVAL '1 day')
        LIMIT 100`,
      [now, RENEW_BEFORE_DAYS, RENEW_LAPSED_UP_TO_DAYS, RENEWAL_ATTEMPTS],
    );
    let started = 0;
    for (const r of rows) {
      const merchantOrderId = newMerchantId('ORD');
      try {
        await this.db.query(
          // The period end is copied in SQL: through a JS Date it would lose its microseconds and
          // never match the subscription's again (attempts would not be counted per period).
          `INSERT INTO billing_charges (merchant_order_id, merchant_subscription_id, user_id, kind, amount_paise, renews_period_end, attempt, state)
           SELECT $1::varchar, $2::varchar, $3::varchar, 'RENEWAL', $4::int, s.current_period_end, $5::int, 'NOTIFY_PENDING' FROM subscriptions s WHERE s.user_id = $3::varchar`,
          [merchantOrderId, r.merchant_subscription_id, r.user_id, r.amount_paise, r.attempt],
        );
      } catch (error) {
        if ((error as { code?: string }).code === '23505') continue; // another replica started it
        throw error;
      }
      started += 1;
      await this.reconcileCharge(merchantOrderId).catch((e) =>
        console.error(`❌ [Billing] notify ${merchantOrderId}:`, (e as Error).message),
      );
    }
    return started;
  }

  /** Pre-debit notice (after checking the mandate is still active). */
  private async sendNotice(charge: Charge): Promise<void> {
    if (!(await this.mandateActive(charge))) return;
    try {
      await PhonePeAutopay.notify({
        merchantOrderId: charge.merchant_order_id,
        merchantSubscriptionId: charge.merchant_subscription_id,
        amountPaise: charge.amount_paise,
      });
    } catch (error) {
      if (error instanceof PhonePeApiError && !error.retryable) {
        // A repeat of a notice PhonePe already has (our earlier answer was lost) is fine.
        const known = await PhonePeAutopay.orderStatus(charge.merchant_order_id).catch(() => null);
        if (!known || known.state === 'FAILED') return this.failCharge(charge, codeOf(error));
      } else {
        return this.recheckAt(charge, new Date(Date.now() + 15 * 60_000));
      }
    }
    const redeemAfter = new Date(Date.now() + REDEEM_DELAY_MS);
    await this.db.query(
      `UPDATE billing_charges SET state = 'NOTIFIED', redeem_after = $2, next_check_at = $2 WHERE merchant_order_id = $1 AND state = 'NOTIFY_PENDING'`,
      [charge.merchant_order_id, redeemAfter],
    );
  }

  private async debit(charge: Charge): Promise<void> {
    if (!(await this.mandateActive(charge))) return;
    // Claim first, so two replicas never both ask for the money.
    const { rowCount } = await this.db.query(
      `UPDATE billing_charges SET state = 'REDEEMING', next_check_at = NOW() + INTERVAL '10 minutes' WHERE merchant_order_id = $1 AND state = 'NOTIFIED'`,
      [charge.merchant_order_id],
    );
    if (!rowCount) return;
    try {
      await PhonePeAutopay.redeem(charge.merchant_order_id);
    } catch (error) {
      // Not knowing whether the request arrived, we ask for the status next instead of retrying.
      if (error instanceof PhonePeApiError && !error.retryable) await this.failCharge({ ...charge, state: 'REDEEMING' }, codeOf(error));
    }
  }

  private async mandateActive(charge: Charge): Promise<boolean> {
    try {
      const { state } = await PhonePeAutopay.subscriptionStatus(charge.merchant_subscription_id);
      if (state === 'ACTIVE') return true;
      await this.syncMandate(charge.merchant_subscription_id);
      await this.failCharge(charge, `MANDATE_${state}`.slice(0, 64), { silent: true });
    } catch (error) {
      await this.recheckAt(charge, new Date(Date.now() + 15 * 60_000));
      console.error(`❌ [Billing] status of ${charge.merchant_subscription_id}:`, (error as Error).message);
    }
    return false;
  }

  private async recheckAt(charge: Charge, at: Date): Promise<void> {
    await this.db.query(`UPDATE billing_charges SET next_check_at = $2 WHERE merchant_order_id = $1 AND state = $3`, [
      charge.merchant_order_id,
      at,
      charge.state,
    ]);
  }

  private async completeCharge(charge: Charge): Promise<void> {
    const applied = await this.repo.inTransaction(async (db) => {
      const { rowCount } = await db.query(
        `UPDATE billing_charges SET state = 'COMPLETED', gateway_code = 'COMPLETED', completed_at = NOW()
          WHERE merchant_order_id = $1 AND state <> 'COMPLETED'`,
        [charge.merchant_order_id],
      );
      if (!rowCount) return false; // another replica or webhook got here first
      if (charge.kind === 'SETUP') {
        await db.query(
          `UPDATE billing_mandates SET state = 'ACTIVE', gateway_state = 'ACTIVE', activated_at = NOW(), updated_at = NOW()
            WHERE merchant_subscription_id = $1 AND state = 'SETUP_PENDING'`,
          [charge.merchant_subscription_id],
        );
      }
      await this.repo.applyPayment(db, { userId: charge.user_id, sourceRef: charge.merchant_order_id, amountPaise: charge.amount_paise });
      return true;
    });
    if (applied) {
      await getRedis().del(`tier:${charge.user_id}`); // ingest limits follow at once
      console.log(`💰 [Billing] ${charge.kind === 'SETUP' ? 'AutoPay set up' : 'Renewed'} for ${charge.user_id}`);
    }
  }

  /** Marks the charge failed; a failed renewal also emails the user (dunning). */
  private async failCharge(charge: Charge, code: string, opts: { silent?: boolean } = {}): Promise<void> {
    await this.repo.inTransaction(async (db) => {
      const { rowCount } = await db.query(
        `UPDATE billing_charges SET state = 'FAILED', gateway_code = $2, completed_at = NOW() WHERE merchant_order_id = $1 AND state = $3`,
        [charge.merchant_order_id, code.slice(0, 64), charge.state],
      );
      if (!rowCount) return;
      if (charge.kind === 'SETUP') {
        await db.query(
          `UPDATE billing_mandates SET state = 'SETUP_FAILED', ended_at = NOW(), updated_at = NOW()
            WHERE merchant_subscription_id = $1 AND state = 'SETUP_PENDING'`,
          [charge.merchant_subscription_id],
        );
        return;
      }
      await db.query(`UPDATE subscriptions SET payment_status = 'PAST_DUE', updated_at = NOW() WHERE user_id = $1`, [charge.user_id]);
      if (opts.silent) return;
      const { email, periodEnd } = await this.repo.userContact(db, charge.user_id);
      const last = charge.attempt >= RENEWAL_ATTEMPTS;
      const ends = periodEnd ? istDate(periodEnd) : 'the end of the paid period';
      await this.repo.queueMail(db, {
        to: email,
        subject: last
          ? 'ApexMonitor PRO could not be renewed'
          : `Payment for ApexMonitor PRO failed (attempt ${charge.attempt} of ${RENEWAL_ATTEMPTS})`,
        text: [
          `We could not collect ${rupees(charge.amount_paise)} through your UPI AutoPay mandate (${code}).`,
          last
            ? `That was the last attempt. PRO ends on ${ends}. To keep it, set up AutoPay again or pay once: ${config.FRONTEND_URL}/billing`
            : `We will try again in about a day; your bank or UPI app will notify you before the debit. PRO stays active until ${ends}. Make sure your account has enough balance and the mandate is active in your UPI app.`,
        ].join('\n\n'),
      });
    });
  }
}
