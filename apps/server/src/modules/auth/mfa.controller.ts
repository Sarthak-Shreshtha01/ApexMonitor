import type { Request, Response } from 'express';
import { successBody } from '@shared/http/api-contract';
import { auditLogService } from '@shared/services/audit-log.service';
import { MfaCodeDto } from './dto/mfa.dto';
import { MfaService } from './mfa.service';

/** Two-factor settings for the signed-in user (requireAuth on every route). */
export class MfaController {
  constructor(private service = new MfaService()) {}

  status = async (req: Request, res: Response): Promise<void> => {
    res.status(200).json(successBody(res, await this.service.status(req.user!.id)));
  };

  setup = async (req: Request, res: Response): Promise<void> => {
    res.status(200).json(successBody(res, await this.service.beginSetup(req.user!.id)));
  };

  enable = async (req: Request, res: Response): Promise<void> => {
    const { code } = MfaCodeDto.parse(req.body);
    const result = await this.service.enable(req.user!.id, code);
    this.audit(req, 'auth.mfa_enabled');
    res.status(200).json(successBody(res, result));
  };

  disable = async (req: Request, res: Response): Promise<void> => {
    const { code } = MfaCodeDto.parse(req.body);
    await this.service.disable(req.user!.id, code);
    this.audit(req, 'auth.mfa_disabled');
    res.status(200).json(successBody(res, { enabled: false }));
  };

  recoveryCodes = async (req: Request, res: Response): Promise<void> => {
    const { code } = MfaCodeDto.parse(req.body);
    const result = await this.service.regenerateRecoveryCodes(req.user!.id, code);
    this.audit(req, 'auth.mfa_recovery_codes_replaced');
    res.status(200).json(successBody(res, result));
  };

  private audit(req: Request, action: string): void {
    void auditLogService.recordSafe({
      actorUserId: req.user!.id,
      action,
      resourceType: 'user',
      resourceId: req.user!.id,
      ipAddress: req.ip,
      userAgent: req.get('user-agent') ?? null,
    });
  }
}
