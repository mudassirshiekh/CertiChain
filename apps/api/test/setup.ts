import { afterEach } from 'vitest';
import { flushEmailTasks } from '../src/modules/auth/email.service';

// Background email work (registration, password reset) must finish before the next test or test file
// touches the shared database; otherwise it can race a TRUNCATE.
afterEach(async () => {
  await flushEmailTasks();
});
