import { createHash, randomBytes } from "node:crypto";
import { and, eq, gt } from "drizzle-orm";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { Permission } from "../../shared/permissions.ts";
import type { Db } from "../db/client.ts";
import { roles, sessions, users } from "../db/schema.ts";
import { AppError } from "./errors.ts";

export const SESSION_COOKIE = "oturum";
const SESSION_HOURS = 12;

export interface SessionUser {
  id: number;
  username: string;
  fullName: string;
  roleId: number;
  roleName: string;
  isAdmin: boolean;
  permissions: string[];
}

declare module "fastify" {
  interface FastifyRequest {
    user: SessionUser | null;
    sessionId: string | null;
  }
}

const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

export async function createSession(db: Db, reply: FastifyReply, req: FastifyRequest, userId: number) {
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + SESSION_HOURS * 3600_000);
  await db.insert(sessions).values({
    id: hashToken(token),
    userId,
    expiresAt,
    ip: req.ip,
    userAgent: String(req.headers["user-agent"] ?? "").slice(0, 300),
  });
  reply.setCookie(SESSION_COOKIE, token, {
    path: "/",
    httpOnly: true,
    sameSite: "strict",
    expires: expiresAt,
  });
}

export async function destroySession(db: Db, reply: FastifyReply, sessionId: string | null) {
  if (sessionId) await db.delete(sessions).where(eq(sessions.id, sessionId));
  reply.clearCookie(SESSION_COOKIE, { path: "/" });
}

/** Her istekte çerezden oturumu okur ve request.user'ı doldurur. */
export function registerAuth(app: FastifyInstance, db: Db) {
  app.decorateRequest("user", null);
  app.decorateRequest("sessionId", null);
  app.addHook("onRequest", async (req) => {
    const token = req.cookies[SESSION_COOKIE];
    if (!token) return;
    const id = hashToken(token);
    const [row] = await db
      .select({
        id: users.id,
        username: users.username,
        fullName: users.fullName,
        roleId: roles.id,
        roleName: roles.name,
        isSystem: roles.isSystem,
        permissions: roles.permissions,
      })
      .from(sessions)
      .innerJoin(users, eq(users.id, sessions.userId))
      .innerJoin(roles, eq(roles.id, users.roleId))
      .where(and(eq(sessions.id, id), gt(sessions.expiresAt, new Date()), eq(users.active, true)));
    if (!row) return;
    req.sessionId = id;
    req.user = {
      id: row.id,
      username: row.username,
      fullName: row.fullName,
      roleId: row.roleId,
      roleName: row.roleName,
      isAdmin: row.isSystem,
      permissions: row.permissions,
    };
  });
}

export function requireUser(req: FastifyRequest): SessionUser {
  if (!req.user) throw new AppError(401, "Oturumunuz kapanmış, lütfen tekrar giriş yapın");
  return req.user;
}

export function requirePermission(req: FastifyRequest, permission: Permission): SessionUser {
  const user = requireUser(req);
  if (!user.isAdmin && !user.permissions.includes(permission)) {
    throw new AppError(403, "Bu işlem için yetkiniz yok");
  }
  return user;
}

/** Verilen yetkilerden en az biri yeterlidir. */
export function requireAnyPermission(req: FastifyRequest, permissions: Permission[]): SessionUser {
  const user = requireUser(req);
  if (!user.isAdmin && !permissions.some((p) => user.permissions.includes(p))) {
    throw new AppError(403, "Bu işlem için yetkiniz yok");
  }
  return user;
}

/** Basit giriş denemesi sınırlayıcı: 15 dakikada 5 hatalı denemeden sonra 5 dakika bekletir. */
export class LoginLimiter {
  private attempts = new Map<string, { count: number; first: number; blockedUntil: number }>();

  check(key: string) {
    const a = this.attempts.get(key);
    if (a && a.blockedUntil > Date.now()) {
      const min = Math.ceil((a.blockedUntil - Date.now()) / 60000);
      throw new AppError(429, `Çok fazla hatalı deneme. ${min} dakika sonra tekrar deneyin.`);
    }
  }

  fail(key: string) {
    const now = Date.now();
    let a = this.attempts.get(key);
    if (!a || now - a.first > 15 * 60000) a = { count: 0, first: now, blockedUntil: 0 };
    a.count++;
    if (a.count >= 5) a.blockedUntil = now + 5 * 60000;
    this.attempts.set(key, a);
  }

  succeed(key: string) {
    this.attempts.delete(key);
  }
}
