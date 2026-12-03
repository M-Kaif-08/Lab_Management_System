import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { eq } from 'drizzle-orm';
import { db, staffMembers } from '@lab/db';
import { env } from '../config/env.js';
import { StaffUser } from '@lab/contracts';

declare global {
  namespace Express {
    interface Request {
      user?: StaffUser;
    }
  }
}

export async function authenticate(req: Request, res: Response, next: NextFunction) {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Missing or invalid authorization header' });
  }

  const token = authHeader.split(' ')[1];
  let payload: StaffUser & { tokenVersion?: number };

  try {
    payload = jwt.verify(token, env.JWT_SECRET) as StaffUser & { tokenVersion?: number };
  } catch {
    return res.status(401).json({ error: 'Token expired or invalid' });
  }

  try {
    const [staff] = await db
      .select({
        isActive: staffMembers.isActive,
        tokenVersion: staffMembers.tokenVersion
      })
      .from(staffMembers)
      .where(eq(staffMembers.id, payload.id))
      .limit(1);

    if (!staff || !staff.isActive) {
      return res.status(401).json({ error: 'Account is inactive or no longer exists' });
    }

    // Role, activation, password and financial-grant changes bump the
    // version, invalidating tokens issued before the change.
    if ((payload.tokenVersion ?? 1) !== staff.tokenVersion) {
      return res.status(401).json({ error: 'Session is no longer valid. Please log in again.' });
    }
  } catch (error) {
    return next(error);
  }

  req.user = payload;
  next();
}
