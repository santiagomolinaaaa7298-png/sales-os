import { Pool, type PoolClient } from "pg";
import { randomUUID } from "node:crypto";

export const pool = new Pool({
  connectionString:
    process.env.TEST_DATABASE_URL ?? "postgres://postgres:postgres@localhost:5432/salesos_test",
});

/** Create an auth user (as superuser) and return its id. Profile is created by trigger. */
export async function createUser(email: string): Promise<string> {
  const id = randomUUID();
  await pool.query("insert into auth.users (id, email) values ($1, $2)", [id, email]);
  return id;
}

/** Create a user allowed to create organizations (platform admin). */
export async function createAdmin(email: string): Promise<string> {
  const id = await createUser(email);
  await pool.query("insert into private.platform_admins (user_id) values ($1)", [id]);
  return id;
}

/** Run `fn` inside a transaction impersonating `userId` under the `authenticated` role (RLS active). */
export async function asUser<T>(userId: string | null, fn: (c: PoolClient) => Promise<T>): Promise<T> {
  const c = await pool.connect();
  try {
    await c.query("begin");
    await c.query(`set local role ${userId ? "authenticated" : "anon"}`);
    if (userId) await c.query("select set_config('request.jwt.claim.sub', $1, true)", [userId]);
    const r = await fn(c);
    await c.query("commit");
    return r;
  } catch (e) {
    await c.query("rollback");
    throw e;
  } finally {
    c.release();
  }
}

export const uniq = () => randomUUID().slice(0, 8);
