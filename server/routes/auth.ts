import { count, eq, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { ADMIN_ROLE_NAME } from "../../shared/permissions.ts";
import { changePasswordSchema, loginSchema, setupSchema } from "../../shared/validation.ts";
import type { Db } from "../db/client.ts";
import { company, roles, sessions, users } from "../db/schema.ts";
import { audit } from "../lib/audit.ts";
import { createSession, destroySession, LoginLimiter, requireUser } from "../lib/auth.ts";
import { AppError, parse } from "../lib/errors.ts";
import { hashPassword, verifyPassword } from "../lib/password.ts";

async function needsSetup(db: Db) {
  const [row] = await db.select({ n: count() }).from(users);
  return (row?.n ?? 0) === 0;
}

export function authRoutes(app: FastifyInstance, db: Db) {
  const limiter = new LoginLimiter();

  app.get("/api/setup/status", async () => ({ needsSetup: await needsSetup(db) }));

  app.post("/api/setup", async (req, reply) => {
    const input = parse(setupSchema, req.body);
    const passwordHash = await hashPassword(input.admin.password);

    const userId = await db.transaction(async (tx) => {
      // Aynı anda iki bilgisayardan kurulum yapılmasını engeller.
      await tx.execute(sql`SELECT pg_advisory_xact_lock(424242)`);
      const [existing] = await tx.select({ n: count() }).from(users);
      if ((existing?.n ?? 0) > 0) throw new AppError(409, "Kurulum zaten yapılmış");

      const { name, ...rest } = input.company;
      await tx
        .insert(company)
        .values({ id: 1, name, ...rest })
        .onConflictDoUpdate({ target: company.id, set: { name, ...rest, updatedAt: new Date() } });

      await tx
        .insert(roles)
        .values({ name: "Kullanıcı", description: "Kurları görebilir", permissions: ["kur.gor"] })
        .onConflictDoNothing();

      const [adminRole] = await tx.select().from(roles).where(eq(roles.name, ADMIN_ROLE_NAME));
      if (!adminRole) throw new Error("Yönetici rolü bulunamadı");
      const [user] = await tx
        .insert(users)
        .values({
          username: input.admin.username,
          fullName: input.admin.fullName,
          passwordHash,
          roleId: adminRole.id,
        })
        .returning({ id: users.id });
      await audit(tx, { userId: user!.id, action: "kurulum", entity: "firma", ip: req.ip });
      return user!.id;
    });

    await createSession(db, reply, req, userId);
    return { ok: true };
  });

  app.post("/api/auth/login", async (req, reply) => {
    const input = parse(loginSchema, req.body);
    const key = `${req.ip}|${input.username}`;
    limiter.check(key);

    const [user] = await db.select().from(users).where(eq(users.username, input.username));
    const ok = user ? await verifyPassword(input.password, user.passwordHash) : false;
    if (!user || !ok) {
      limiter.fail(key);
      throw new AppError(401, "Kullanıcı adı veya şifre hatalı");
    }
    if (!user.active) throw new AppError(403, "Bu kullanıcı pasif durumda. Yöneticinize başvurun.");

    limiter.succeed(key);
    await db.update(users).set({ lastLoginAt: new Date() }).where(eq(users.id, user.id));
    await createSession(db, reply, req, user.id);
    await audit(db, { userId: user.id, action: "giris", entity: "oturum", ip: req.ip });
    return { ok: true };
  });

  app.post("/api/auth/logout", async (req, reply) => {
    if (req.user) await audit(db, { userId: req.user.id, action: "cikis", entity: "oturum", ip: req.ip });
    await destroySession(db, reply, req.sessionId);
    return { ok: true };
  });

  app.get("/api/auth/me", async (req) => {
    const user = requireUser(req);
    const [firm] = await db.select({ name: company.name }).from(company).where(eq(company.id, 1));
    return { user, companyName: firm?.name ?? "" };
  });

  app.post("/api/auth/change-password", async (req) => {
    const me = requireUser(req);
    const input = parse(changePasswordSchema, req.body);
    const [user] = await db.select().from(users).where(eq(users.id, me.id));
    if (!user || !(await verifyPassword(input.currentPassword, user.passwordHash))) {
      throw new AppError(400, "Mevcut şifre hatalı", { currentPassword: "Mevcut şifre hatalı" });
    }
    await db
      .update(users)
      .set({ passwordHash: await hashPassword(input.newPassword) })
      .where(eq(users.id, me.id));
    // Bu oturum dışındaki tüm oturumları kapat.
    await db
      .delete(sessions)
      .where(sql`${sessions.userId} = ${me.id} AND ${sessions.id} <> ${req.sessionId}`);
    await audit(db, { userId: me.id, action: "sifre_degistir", entity: "kullanici", entityId: me.id, ip: req.ip });
    return { ok: true };
  });
}
