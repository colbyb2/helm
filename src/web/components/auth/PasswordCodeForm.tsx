import { useRef, useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { errorMessage } from '@/lib/api';
import { CodeInput } from './CodeInput';
import { FormError } from './AuthLayout';

/**
 * Password plus a second factor: a 6-digit authenticator code, or a
 * recovery code. Used for sign-in and for confirming sensitive actions.
 */
export function PasswordCodeForm({
  submitLabel,
  onSubmit,
  autoFocus = true,
}: {
  submitLabel: string;
  onSubmit: (password: string, code: string) => Promise<void>;
  autoFocus?: boolean;
}) {
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [useRecovery, setUseRecovery] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);

  async function submit(e?: FormEvent) {
    e?.preventDefault();
    if (pending || !password || !code) return;
    setPending(true);
    setError(null);
    try {
      await onSubmit(password, code);
    } catch (err) {
      setError(errorMessage(err));
      setCode('');
    } finally {
      setPending(false);
    }
  }

  return (
    <form ref={formRef} onSubmit={submit} className="flex flex-col gap-4">
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="password">Password</Label>
        <Input
          id="password"
          type="password"
          autoComplete="current-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          autoFocus={autoFocus}
          required
        />
      </div>

      <div className="flex flex-col gap-1.5">
        <div className="flex items-baseline justify-between">
          <Label htmlFor="code">{useRecovery ? 'Recovery code' : 'Authenticator code'}</Label>
          <button
            type="button"
            className="text-xs text-fog hover:text-chart"
            onClick={() => {
              setUseRecovery((v) => !v);
              setCode('');
            }}
          >
            {useRecovery ? 'Use authenticator code' : 'Use a recovery code'}
          </button>
        </div>
        {useRecovery ? (
          <Input
            id="code"
            autoComplete="off"
            spellCheck={false}
            placeholder="xxxxx-xxxxx"
            value={code}
            onChange={(e) => setCode(e.target.value)}
            className="font-mono"
            required
          />
        ) : (
          <CodeInput
            id="code"
            value={code}
            onChange={setCode}
            // Submit as soon as the 6th digit lands, if the password is filled in.
            onComplete={() => password && formRef.current?.requestSubmit()}
          />
        )}
      </div>

      <Button type="submit" disabled={pending || !password || code.length < 6}>
        {pending ? 'Checking…' : submitLabel}
      </Button>
      <FormError message={error} />
    </form>
  );
}
