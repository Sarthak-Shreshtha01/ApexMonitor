import type { PoolClient } from 'pg';
import { getPg } from '@infrastructure/db/postgres';
import { config } from '@config';
import { financialYear, invoiceNumber, splitInclusiveGst } from '@shared/billing/gst';
import type { Mail } from '@shared/net/mailer';

export type Db = Pick<PoolClient, 'query'>;

/** PRO plan: ₹2,999 (GST included) for 30 days. Paying again before the period ends extends it. */
export const PRO_PLAN = { tier: 'PRO', amountPaise: 299900, periodDays: 30, description: 'ApexMonitor PRO, 30 days (SAC 998315)' } as const;

export const rupees = (paise: number): string =>
  `₹${(paise / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
export const istDate = (at: Date | string): string =>
  new Date(at).toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Kolkata' });

export interface BillingProfile {
  legalName: string;
  gstin: string | null;
  address: string | null;
  stateCode: string | null;
}

export interface InvoiceRow {
  number: string;
  issued_at: Date;
  description: string;
  period_start: Date;
  period_end: Date;
  seller: Record<string, string | null>;
  buyer: Record<string, string | null>;
  taxable_paise: number;
  cgst_paise: number;
  sgst_paise: number;
  igst_paise: number;
  total_paise: number;
}

export class BillingRepository {
  private get db() {
    return getPg();
  }

  async inTransaction<T>(fn: (db: Db) => Promise<T>): Promise<T> {
    const client = await this.db.connect();
    try {
      await client.query('BEGIN');
      const result = await fn(client);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  /**
   * A successful payment, inside the caller's transaction (which has already claimed the payment,
   * so this runs once per payment): one more paid period, a numbered invoice, and the receipt
   * email through the outbox. Invoices are unique per `sourceRef`, so a replay issues none.
   */
  async applyPayment(
    db: Db,
    p: { userId: string; sourceRef: string; amountPaise: number; description?: string },
  ): Promise<{ invoiceNumber: string; periodEnd: Date }> {
    await db.query(`INSERT INTO subscriptions (user_id, plan_tier) VALUES ($1, 'FREE') ON CONFLICT (user_id) DO NOTHING`, [p.userId]);
    const { rows: periods } = await db.query<{ period_start: Date; period_end: Date }>(
      `UPDATE subscriptions SET
          plan_tier = 'PRO', last_tx_id = $2, payment_status = 'SUCCESS', updated_at = NOW(),
          -- A renewal adds a period to the end of the current one; after it ended, from now.
          current_period_end = GREATEST(COALESCE(current_period_end, NOW()), NOW()) + make_interval(days => $3)
        WHERE user_id = $1
        RETURNING current_period_end - make_interval(days => $3) AS period_start, current_period_end AS period_end`,
      [p.userId, p.sourceRef, PRO_PLAN.periodDays],
    );
    const { period_start: periodStart, period_end: periodEnd } = periods[0];

    const { rows: people } = await db.query<{
      email: string;
      name: string;
      legal_name: string | null;
      gstin: string | null;
      address: string | null;
      state_code: string | null;
    }>(
      `SELECT u.email, u.name, b.legal_name, b.gstin, b.address, b.state_code
         FROM users u LEFT JOIN billing_profiles b ON b.user_id = u.id WHERE u.id = $1`,
      [p.userId],
    );
    const buyer = people[0];
    const split = splitInclusiveGst(
      p.amountPaise,
      config.BILLING_SELLER_GSTIN ? config.BILLING_SELLER_STATE_CODE : undefined,
      buyer.state_code,
    );
    const issuedAt = new Date();
    const fy = financialYear(issuedAt);
    // The counter row is locked until commit, so numbers are gapless and never reused.
    const { rows: counter } = await db.query<{ last_number: number }>(
      `INSERT INTO invoice_counters (financial_year, last_number) VALUES ($1, 1)
       ON CONFLICT (financial_year) DO UPDATE SET last_number = invoice_counters.last_number + 1
       RETURNING last_number`,
      [fy],
    );
    const number = invoiceNumber(config.BILLING_INVOICE_PREFIX, fy, counter[0].last_number);
    const seller = {
      name: config.BILLING_SELLER_NAME,
      address: config.BILLING_SELLER_ADDRESS ?? null,
      gstin: config.BILLING_SELLER_GSTIN ?? null,
      stateCode: config.BILLING_SELLER_GSTIN ? (config.BILLING_SELLER_STATE_CODE ?? null) : null,
    };
    const buyerJson = {
      name: buyer.legal_name ?? buyer.name,
      email: buyer.email,
      gstin: buyer.gstin,
      address: buyer.address,
      stateCode: buyer.state_code,
    };
    const description = p.description ?? PRO_PLAN.description;
    const mail: Mail = {
      to: buyer.email,
      subject: `Receipt ${number}: ${rupees(p.amountPaise)} for ApexMonitor PRO`,
      text: [
        `Thanks, we received ${rupees(p.amountPaise)}.`,
        ``,
        `Invoice: ${number}`,
        `PRO is paid until ${istDate(periodEnd)}.`,
        ``,
        `View or print the invoice: ${config.FRONTEND_URL}/billing/invoices/${encodeURIComponent(number)}`,
      ].join('\n'),
    };
    await db.query(
      `WITH inv AS (
         INSERT INTO invoices (number, user_id, source_ref, issued_at, description, period_start, period_end, seller, buyer,
                               taxable_paise, cgst_paise, sgst_paise, igst_paise, total_paise)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
         RETURNING id)
       INSERT INTO outbox (topic, project_id, payload) SELECT 'email.send', NULL, $15 FROM inv`,
      [
        number,
        p.userId,
        p.sourceRef,
        issuedAt,
        description,
        periodStart,
        periodEnd,
        JSON.stringify(seller),
        JSON.stringify(buyerJson),
        split.taxablePaise,
        split.cgstPaise,
        split.sgstPaise,
        split.igstPaise,
        split.totalPaise,
        JSON.stringify(mail),
      ],
    );
    return { invoiceNumber: number, periodEnd };
  }

  /** Queues an email in the caller's transaction. */
  async queueMail(db: Db, mail: Mail): Promise<void> {
    await db.query(`INSERT INTO outbox (topic, project_id, payload) VALUES ('email.send', NULL, $1)`, [JSON.stringify(mail)]);
  }

  async userContact(db: Db, userId: string): Promise<{ email: string; periodEnd: Date | null }> {
    const { rows } = await db.query<{ email: string; current_period_end: Date | null }>(
      `SELECT u.email, s.current_period_end FROM users u LEFT JOIN subscriptions s ON s.user_id = u.id WHERE u.id = $1`,
      [userId],
    );
    return { email: rows[0].email, periodEnd: rows[0].current_period_end };
  }

  async getProfile(userId: string): Promise<BillingProfile | null> {
    const { rows } = await this.db.query(`SELECT legal_name, gstin, address, state_code FROM billing_profiles WHERE user_id = $1`, [
      userId,
    ]);
    const r = rows[0];
    return r ? { legalName: r.legal_name, gstin: r.gstin, address: r.address, stateCode: r.state_code } : null;
  }

  async saveProfile(userId: string, p: BillingProfile): Promise<void> {
    await this.db.query(
      `INSERT INTO billing_profiles (user_id, legal_name, gstin, address, state_code) VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (user_id) DO UPDATE SET legal_name = $2, gstin = $3, address = $4, state_code = $5, updated_at = NOW()`,
      [userId, p.legalName, p.gstin, p.address, p.stateCode],
    );
  }

  async listInvoices(userId: string): Promise<Array<{ number: string; issued_at: Date; total_paise: number; period_end: Date }>> {
    const { rows } = await this.db.query(
      `SELECT number, issued_at, total_paise, period_end FROM invoices WHERE user_id = $1 ORDER BY issued_at DESC LIMIT 100`,
      [userId],
    );
    return rows;
  }

  async getInvoice(userId: string, number: string): Promise<InvoiceRow | null> {
    const { rows } = await this.db.query<InvoiceRow>(
      `SELECT number, issued_at, description, period_start, period_end, seller, buyer,
              taxable_paise, cgst_paise, sgst_paise, igst_paise, total_paise
         FROM invoices WHERE user_id = $1 AND number = $2`,
      [userId, number],
    );
    return rows[0] ?? null;
  }

  async plan(userId: string): Promise<{ tier: 'PRO' | 'FREE'; periodEnd: Date | null; paymentStatus: string | null }> {
    const { rows } = await this.db.query(
      `SELECT CASE WHEN plan_tier = 'PRO' AND current_period_end > NOW() THEN 'PRO' ELSE 'FREE' END AS tier,
              current_period_end, payment_status
         FROM subscriptions WHERE user_id = $1`,
      [userId],
    );
    const r = rows[0];
    return r
      ? { tier: r.tier, periodEnd: r.current_period_end, paymentStatus: r.payment_status }
      : { tier: 'FREE', periodEnd: null, paymentStatus: null };
  }
}
