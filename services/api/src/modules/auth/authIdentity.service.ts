import type { User as SupabaseUser } from '@supabase/supabase-js';
import { env } from '../../config/env';
import { pool } from '../../db/pool';
import { supabaseAdmin } from '../../infra/supabase';
import type { JwtClaims } from '../../utils/jwt';
import { verifyAccessToken } from '../../utils/jwt';
import type { UserRole } from './auth.types';
import { ensureUserScaffold } from '../../lib/userScaffold';

interface AppUserRow {
  id: string;
  email: string;
  display_name: string;
  role: UserRole;
}

const inferDisplayName = (user: SupabaseUser): string => {
  const metadata = user.user_metadata ?? {};
  const candidate =
    metadata.display_name ??
    metadata.displayName ??
    metadata.full_name ??
    metadata.fullName;

  if (typeof candidate === 'string' && candidate.trim().length > 0) {
    return candidate.trim();
  }

  if (user.email && user.email.includes('@')) {
    return user.email.split('@')[0]!;
  }

  return 'ClaudyGod User';
};

const syncSupabaseUser = async (user: SupabaseUser): Promise<JwtClaims> => {
  const email = user.email?.trim().toLowerCase();
  if (!email) {
    throw new Error('Supabase user email is missing');
  }

  const displayName = inferDisplayName(user);
  const emailVerifiedAt = user.email_confirmed_at ?? null;

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const existing = await client.query<AppUserRow>(
      `SELECT id, email, display_name, role
       FROM app_users
       WHERE supabase_user_id = $1 OR email = $2
       ORDER BY CASE WHEN supabase_user_id = $1 THEN 0 ELSE 1 END
       LIMIT 1`,
      [user.id, email],
    );

    let appUser: AppUserRow;
    if (existing.rowCount && existing.rows[0]) {
      let updated: { rows: AppUserRow[] };
      try {
        updated = await client.query<AppUserRow>(
          `UPDATE app_users
           SET
             email = $2,
             display_name = $3,
             email_verified_at = COALESCE($4, email_verified_at),
             auth_provider = 'supabase',
             supabase_user_id = COALESCE(supabase_user_id, $5),
             last_login_at = NOW(),
             updated_at = NOW()
           WHERE id = $1
           RETURNING id, email, display_name, role`,
          [existing.rows[0].id, email, displayName, emailVerifiedAt, user.id],
        );
      } catch (updateError: unknown) {
        const pgCode = (updateError as { code?: string }).code;
        if (pgCode === '23505') {
          // Email already taken by a different row — update without changing email
          updated = await client.query<AppUserRow>(
            `UPDATE app_users
             SET
               display_name = $2,
               email_verified_at = COALESCE($3, email_verified_at),
               auth_provider = 'supabase',
               supabase_user_id = COALESCE(supabase_user_id, $4),
               last_login_at = NOW(),
               updated_at = NOW()
             WHERE id = $1
             RETURNING id, email, display_name, role`,
            [existing.rows[0].id, displayName, emailVerifiedAt, user.id],
          );
        } else {
          throw updateError;
        }
      }
      appUser = updated.rows[0]!;
    } else {
      const inserted = await client.query<AppUserRow>(
        `INSERT INTO app_users (
           email,
           password_hash,
           display_name,
           role,
           email_verified_at,
           auth_provider,
           supabase_user_id,
           last_login_at
         )
         VALUES ($1, NULL, $2, 'CLIENT', $3, 'supabase', $4, NOW())
         RETURNING id, email, display_name, role`,
        [email, displayName, emailVerifiedAt, user.id],
      );
      appUser = inserted.rows[0]!;
    }

    await ensureUserScaffold(appUser.id, appUser.display_name, appUser.email, client);
    await client.query('COMMIT');

    return {
      sub: appUser.id,
      email: appUser.email,
      role: appUser.role,
      displayName: appUser.display_name,
    };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
};

export const resolveAuthenticatedUser = async (token: string): Promise<JwtClaims> => {
  try {
    const claims = verifyAccessToken(token);
    // Verify live account status and role in PostgreSQL so deactivated or
    // demoted accounts lose access immediately rather than waiting for JWT TTL.
    const result = await pool.query<{
      role: UserRole;
      is_active: boolean;
      display_name: string;
    }>(
      `SELECT role, is_active, display_name
       FROM app_users
       WHERE id = $1
       LIMIT 1`,
      [claims.sub],
    );
    const row = result.rows[0];
    if (!row || !row.is_active) {
      throw new Error('Account is inactive or no longer exists');
    }
    return {
      ...claims,
      role: row.role,
      displayName: row.display_name || claims.displayName,
    };
  } catch (jwtError) {
    if (!env.SUPABASE_ENABLED || !supabaseAdmin) {
      throw jwtError;
    }

    const {
      data: { user },
      error,
    } = await supabaseAdmin.auth.getUser(token);

    if (error || !user) {
      throw jwtError;
    }

    return syncSupabaseUser(user);
  }
};
