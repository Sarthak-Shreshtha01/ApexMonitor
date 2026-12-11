'use client';

import { useState } from 'react';
import { authService } from '@/features/auth/api/auth.service';
import { apiErrorMessage } from '@/shared/api/errors';
import { Badge, BUTTON } from '@/shared/ui/Page';

/** "Verified" / "Not verified" next to the profile email, with a resend button while unverified. */
export function EmailVerificationStatus({ verifiedAt }: { verifiedAt: string | null }) {
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);

  if (verifiedAt) return <Badge tone="good">Verified</Badge>;

  const resend = async () => {
    setBusy(true);
    setNote('');
    try {
      const result = await authService.sendVerification();
      if (result.alreadyVerified) setNote('This address is already verified. Reload to see it.');
      else if (result.sent) setNote('Sent. Check your inbox for the confirmation link.');
      else setNote('A link was sent recently. Wait a minute before asking for another.');
    } catch (err) {
      setNote(apiErrorMessage(err, 'Could not send the email. Try again.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <Badge tone="warn">Not verified</Badge>
      <button type="button" onClick={resend} disabled={busy} className={`${BUTTON.ghost} px-2 py-1 text-xs`}>
        {busy ? 'Sending…' : 'Send confirmation email'}
      </button>
      {note && (
        <span role="status" className="text-xs text-secondary">
          {note}
        </span>
      )}
    </span>
  );
}
