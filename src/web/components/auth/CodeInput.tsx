import { REGEXP_ONLY_DIGITS } from 'input-otp';
import {
  InputOTP,
  InputOTPGroup,
  InputOTPSeparator,
  InputOTPSlot,
} from '@/components/ui/input-otp';

const SLOT = 'h-10 flex-1 text-lg';

/** Six-digit authenticator code entry. Calls onComplete when all digits are in. */
export function CodeInput({
  value,
  onChange,
  onComplete,
  autoFocus,
  id,
  disabled,
}: {
  value: string;
  onChange: (v: string) => void;
  onComplete?: (v: string) => void;
  autoFocus?: boolean;
  id?: string;
  disabled?: boolean;
}) {
  return (
    <InputOTP
      id={id}
      maxLength={6}
      pattern={REGEXP_ONLY_DIGITS}
      inputMode="numeric"
      autoComplete="one-time-code"
      value={value}
      onChange={onChange}
      onComplete={onComplete}
      autoFocus={autoFocus}
      disabled={disabled}
      containerClassName="w-full gap-2.5"
    >
      <InputOTPGroup className="flex-1">
        <InputOTPSlot index={0} className={SLOT} />
        <InputOTPSlot index={1} className={SLOT} />
        <InputOTPSlot index={2} className={SLOT} />
      </InputOTPGroup>
      <InputOTPSeparator className="text-mist [&_svg]:size-3.5" />
      <InputOTPGroup className="flex-1">
        <InputOTPSlot index={3} className={SLOT} />
        <InputOTPSlot index={4} className={SLOT} />
        <InputOTPSlot index={5} className={SLOT} />
      </InputOTPGroup>
    </InputOTP>
  );
}
