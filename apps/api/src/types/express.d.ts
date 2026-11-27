import type { AuthContext } from '../modules/auth/session';

declare global {
  namespace Express {
    interface Request {
      auth?: AuthContext;
    }
  }
}

export {};
