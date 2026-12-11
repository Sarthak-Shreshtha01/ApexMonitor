import { Request, Response } from 'express';
import { successBody } from '@shared/http/api-contract';
import { auditLogService } from '@shared/services/audit-log.service';
import { clearSessionCookies } from '@shared/auth/session-cookie';
import { AccountService } from './account.service';
import { ForgotPasswordDto, ResetPasswordDto, ResetTokenDto, VerifyEmailDto } from './dto/account.dto';

/** Invalid input → 400 through the error handler (ZodError); a bad link → INVALID_ACCOUNT_TOKEN (400). */
export class AccountController {
  constructor(private service = new AccountService()) {}

  /** 202 whether or not the email has an account, so the endpoint can't be used to find accounts. */
  public forgotPassword = async (req: Request, res: Response): Promise<void> => {
    const { email } = ForgotPasswordDto.parse(req.body);
    await this.service.requestPasswordReset(email);
    res.status(202).json(successBody(res, { message: 'If an account uses that email, a reset link is on its way.' }));
  };

  public checkResetToken = async (req: Request, res: Response): Promise<void> => {
    const { token } = ResetTokenDto.parse(req.body);
    res.status(200).json(successBody(res, { valid: await this.service.isResetTokenValid(token) }));
  };

  /** Sets the new password and signs this browser out too: the user signs in with the new password. */
  public resetPassword = async (req: Request, res: Response): Promise<void> => {
    const { token, password } = ResetPasswordDto.parse(req.body);
    const { userId } = await this.service.resetPassword(token, password);
    void auditLogService.recordSafe({
      actorUserId: userId,
      action: 'auth.password_reset',
      resourceType: 'user',
      resourceId: userId,
      ipAddress: req.ip,
      userAgent: req.get('user-agent') ?? null,
    });
    clearSessionCookies(res);
    res.status(200).json(successBody(res, { reset: true }));
  };

  public verifyEmail = async (req: Request, res: Response): Promise<void> => {
    const { token } = VerifyEmailDto.parse(req.body);
    const { userId } = await this.service.verifyEmail(token);
    void auditLogService.recordSafe({
      actorUserId: userId,
      action: 'auth.email_verified',
      resourceType: 'user',
      resourceId: userId,
      ipAddress: req.ip,
      userAgent: req.get('user-agent') ?? null,
    });
    res.status(200).json(successBody(res, { verified: true }));
  };

  public sendVerification = async (req: Request, res: Response): Promise<void> => {
    const result = await this.service.sendVerification(req.user!.id);
    res.status(202).json(successBody(res, result));
  };
}
