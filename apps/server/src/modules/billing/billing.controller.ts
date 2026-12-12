import { Request, Response, NextFunction } from 'express';
import { BillingService } from './billing.service';
import { AutopayService } from './autopay.service';
import { BillingRepository } from './billing.repository';
import { AutopayWebhookDto, BillingProfileDto, InvoiceParamDto } from './dto/billing.dto';
import { isAutopayEnabled } from '@config';
import { verifyAutopayWebhook } from '@shared/billing/phonepe-autopay';
import { runUnscoped } from '@shared/tenancy/tenant-scope';
import { errorBody, successBody } from '@shared/http/api-contract';

export class BillingController {
  private service = new BillingService();

  public checkout = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const userId = req.user?.id;
      if (!userId) {
        res.status(401).json(errorBody(res, 'UNAUTHORIZED', 'Missing JWT Token'));
        return;
      }

      const paymentUrl = await this.service.createCheckoutSession(userId);
      res.status(200).json(successBody(res, { url: paymentUrl }));
    } catch (error) {
      next(error);
    }
  };

  public webhook = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const xVerify = req.headers['x-verify'] as string;
      const { response } = req.body; // PhonePe sends a base64 string inside the 'response' key

      if (!xVerify || !response) {
        res.status(400).json(errorBody(res, 'VALIDATION_ERROR', 'Missing webhook signature or payload'));
        return;
      }

      await this.service.handlePhonePeWebhook(response, xVerify);

      res.status(200).json(successBody(res, { ok: true }));
    } catch (error) {
      next(error);
    }
  };
}

/**
 * AutoPay mandates, the billing summary, billing details and invoices. Billing belongs to the
 * user, not to a project: every query is keyed by the authenticated user's id, and the
 * handlers run outside the project tenant scope (RLS) so receipts can go into the outbox.
 */
export class AutopayController {
  private service = new AutopayService();
  private repo = new BillingRepository();

  summary = (req: Request, res: Response): Promise<void> =>
    runUnscoped(async () => {
      res.status(200).json(successBody(res, await this.service.summary(req.user!.id)));
    });

  saveProfile = (req: Request, res: Response): Promise<void> =>
    runUnscoped(async () => {
      const profile = BillingProfileDto.parse(req.body);
      await this.repo.saveProfile(req.user!.id, profile);
      res.status(200).json(successBody(res, { profile }));
    });

  start = (req: Request, res: Response): Promise<void> =>
    runUnscoped(async () => {
      res.status(200).json(successBody(res, { url: await this.service.start(req.user!.id) }));
    });

  cancel = (req: Request, res: Response): Promise<void> =>
    runUnscoped(async () => {
      await this.service.cancel(req.user!.id);
      res.status(200).json(successBody(res, { cancelled: true }));
    });

  invoice = (req: Request, res: Response): Promise<void> =>
    runUnscoped(async () => {
      const { number } = InvoiceParamDto.parse(req.params);
      const row = await this.repo.getInvoice(req.user!.id, number);
      if (!row) throw new Error('INVOICE_NOT_FOUND');
      res.status(200).json(
        successBody(res, {
          number: row.number,
          issuedAt: row.issued_at,
          description: row.description,
          periodStart: row.period_start,
          periodEnd: row.period_end,
          seller: row.seller,
          buyer: row.buyer,
          taxablePaise: row.taxable_paise,
          cgstPaise: row.cgst_paise,
          sgstPaise: row.sgst_paise,
          igstPaise: row.igst_paise,
          totalPaise: row.total_paise,
          taxInvoice: Boolean(row.seller.gstin),
        }),
      );
    });

  /** PhonePe AutoPay webhook: authenticated by `Authorization: SHA256(username:password)`. */
  webhook = async (req: Request, res: Response): Promise<void> => {
    if (!isAutopayEnabled()) throw new Error('BILLING_NOT_CONFIGURED');
    if (!verifyAutopayWebhook(req.headers.authorization)) throw new Error('INVALID_SIGNATURE');
    const body = AutopayWebhookDto.parse(req.body);
    const outcome = await this.service.onWebhook(body as Parameters<AutopayService['onWebhook']>[0]);
    res.status(200).json(successBody(res, { outcome }));
  };
}
