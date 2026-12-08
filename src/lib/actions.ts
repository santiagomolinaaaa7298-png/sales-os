import type { ZodError } from "zod";

export type ActionResult = { ok: true; message?: string } | { ok: false; error: string };

export const fail = (error: string): ActionResult => ({ ok: false, error });
export const zodFail = (e: ZodError): ActionResult => fail(e.issues.map((i) => i.message).join(" · "));

/** Map Postgres/PostgREST errors to user-safe messages (no internals leaked). */
export function dbFail(err: { code?: string; message: string }): ActionResult {
  switch (err.code) {
    case "23505": return fail(/already exists/.test(err.message) ? err.message : "Ese nombre o slug ya está en uso.");
    case "P0001": case "40001": return fail(err.message);
    case "42501": return fail(/rank|own membership/.test(err.message) ? err.message : "No tienes permiso para hacer eso.");
    case "P0002": return fail(err.message);
    case "23514": return fail("Algunos valores no son válidos.");
    default:
      console.error("[db]", err);
      return fail("Algo salió mal. Inténtalo de nuevo.");
  }
}
