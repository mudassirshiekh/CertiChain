import { afterEach } from 'vitest';
import { flushEmailTasks } from '../src/modules/auth/email.service';
import { assertIsolatedEnv } from './isolation';

// Every test file starts only in a purely local configuration
assertIsolatedEnv(process.env);

// Background email work (registration, password reset) must finish before the next test or test file
// touches the shared database; otherwise it can race a TRUNCATE.
afterEach(async () => {
  await flushEmailTasks();
});
