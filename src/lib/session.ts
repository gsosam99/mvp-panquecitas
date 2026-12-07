import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import crypto from "crypto";
import type { DashboardRole, FieldWorker, FieldRole } from "@/types";

// ────────────────────────────────────────────────────────────────
// Sesión ligera basada en cookies firmadas (HMAC-SHA256).
// No usamos Supabase Auth: Administrador/DIENN acceden con credenciales
// compartidas; Promotora/Mercaderista solo declaran su identidad.
// ────────────────────────────────────────────────────────────────

export const DASH_COOKIE = "pq_dashboard";
export const FIELD_COOKIE = "pq_field";

const SECRET =
  process.env.SESSION_SECRET || process.env.SUPABASE_SERVICE_ROLE_KEY || "dev-secret";

function sign(data: string): string {
  return crypto.createHmac("sha256", SECRET).update(data).digest("base64url");
}

export function seal(obj: unknown): string {
  const body = Buffer.from(JSON.stringify(obj)).toString("base64url");
  return `${body}.${sign(body)}`;
}

function unseal<T>(token: string | undefined): T | null {
  if (!token) return null;
  const dot = token.lastIndexOf(".");
  if (dot < 0) return null;
  const body = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  if (sign(body) !== sig) return null;
  try {
    return JSON.parse(Buffer.from(body, "base64url").toString()) as T;
  } catch {
    return null;
  }
}

export interface DashboardSession {
  role: DashboardRole;
}

export async function getDashboardSession(): Promise<DashboardSession | null> {
  const store = await cookies();
  return unseal<DashboardSession>(store.get(DASH_COOKIE)?.value);
}

export async function getFieldWorker(): Promise<FieldWorker | null> {
  const store = await cookies();
  return unseal<FieldWorker>(store.get(FIELD_COOKIE)?.value);
}

/** Server Components de dashboard: exige sesión Administrador/DIENN. */
export async function requireDashboard(): Promise<DashboardSession> {
  const session = await getDashboardSession();
  if (!session) redirect("/acceso");
  return session;
}

/** Server Components de campo: exige identidad declarada (rol opcional). */
export async function requireFieldWorker(role?: FieldRole): Promise<FieldWorker> {
  const worker = await getFieldWorker();
  if (!worker || (role && worker.role !== role)) redirect("/");
  return worker;
}

/**
 * Server Components exclusivos de un rol. La carga de datos, el catálogo y el
 * personal de campo son de DIENN; Administrador solo ve el Dashboard de
 * ejecución (ver AdminNav), así que se le devuelve ahí.
 */
export async function requireDashboardRole(role: DashboardRole): Promise<DashboardSession> {
  const session = await requireDashboard();
  if (session.role !== role) redirect("/dashboard");
  return session;
}

/**
 * Guard para Route Handlers exclusivos de un rol. Retorna null si la sesión
 * tiene ese rol; si no, la respuesta a devolver: 401 sin sesión, 403 con
 * sesión de otro rol. Sin esto, la sesión de Administrador podía subir o
 * borrar datos llamando a la API directo aunque el menú no se lo mostrara.
 */
export async function guardDashboardRole(role: DashboardRole): Promise<Response | null> {
  const session = await getDashboardSession();
  if (!session) return Response.json({ error: "No autorizado" }, { status: 401 });
  if (session.role !== role) {
    return Response.json({ error: "Tu perfil no tiene permiso para esta acción" }, { status: 403 });
  }
  return null;
}
