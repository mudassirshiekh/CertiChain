import { KeyRound } from 'lucide-react';
import { MetaMaskIcon } from '@/components/brand/MetaMaskIcon';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';

export type SignInMethod = 'password' | 'wallet';

/** Choose how a new account will sign in: a password or a MetaMask wallet. */
export function SignInMethodChoice({
  value,
  onChange,
}: {
  value: SignInMethod;
  onChange: (method: SignInMethod) => void;
}) {
  return (
    <div className="grid gap-1.5">
      <span className="text-[13px] font-medium" id="sign-in-method-label">
        Sign-in method
      </span>
      <Tabs value={value} onValueChange={(v) => onChange(v as SignInMethod)}>
        <TabsList aria-labelledby="sign-in-method-label">
          <TabsTrigger value="password">
            <KeyRound aria-hidden /> Password
          </TabsTrigger>
          <TabsTrigger value="wallet">
            <MetaMaskIcon className="size-4" /> MetaMask wallet
          </TabsTrigger>
        </TabsList>
      </Tabs>
    </div>
  );
}
