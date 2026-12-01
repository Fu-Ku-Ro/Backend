import 'express';

export interface AuthUser {
  id: string;
  email: string;
  displayName?: string | null;
  photoUrl?: string | null;
}

export interface SpaceContext {
  spaceId: string;
  role: 'owner' | 'member';
  status: 'active' | 'suspended';
  ownerTier: 'free' | 'pro' | 'enterprise';
}

declare global {
  namespace Express {
    interface Request {
      requestId: string;
      user?: AuthUser;
      spaceContext?: SpaceContext;
    }
  }
}
