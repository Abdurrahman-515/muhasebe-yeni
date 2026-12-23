import { and, count, desc, eq, lt, ne, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { networkInterfaces } from "node:os";
import { z } from "zod";
import { companySchema, roleSchema, userCreateSchema, userUpdateSchema } from "../../shared/validation.ts";
import { PORT } from "../config.ts";
import type { Db } from "../db/client.ts";
import { auditLog, company, roles, sessions, users } from "../db/schema.ts";
import { audit } from "../lib/audit.ts";
import { requirePermission, requireUser } from "../lib/auth.ts";
import { AppError, parse } from "../lib/errors.ts";
import { hashPassword } from "../lib/password.ts";

const idParam = z.object({ id: z.coerce.number().int().positive() });

const publicUser = {
  id: users.id,
  username: users.username,
  fullName: users.fullName,
  roleId: users.roleId,
  roleName: roles.name,
  active: users.active,
  createdAt: users.createdAt,
  lastLoginAt: users.lastLoginAt,
};

export function adminRoutes(app: FastifyInstance, db: Db) {
  // ---- Firma ----
  app.get("/api/company", async (req) => {
    requireUser(req);
    const [row] = await db.select().from(company).where(eq(company.id, 1));
    return row ?? null;
  });

  app.put("/api/company", async (req) => {
    const me = requirePermission(req, "firma.duzenle");
    const input = parse(companySchema, req.body);
    const [row] = await db
      .update(company)
      .set({ ...input, updatedAt: new Date() })
      .where(eq(company.id, 1))
      .returning();
    await audit(db, { userId: me.id, action: "guncelle", entity: "firma", details: input, ip: req.ip });
    return row;
  });

  // ---- Kullanıcılar ----
  app.get("/api/users", async (req) => {
    requirePermission(req, "kullanici.yonet");
    return db.select(publicUser).from(users).innerJoin(roles, eq(roles.id, users.roleId)).orderBy(users.fullName);
  });

  app.post("/api/users", async (req) => {
    const me = requirePermission(req, "kullanici.yonet");
    const input = parse(userCreateSchema, req.body);
    await ensureRoleExists(db, input.roleId);
    const { password, ...rest } = input;
    const [row] = await db
      .insert(users)
      .values({ ...rest, passwordHash: await hashPassword(password) })
      .returning({ id: users.id });
    await audit(db, {
      userId: me.id,
      action: "ekle",
      entity: "kullanici",
      entityId: row!.id,
      details: { username: input.username, roleId: input.roleId },
      ip: req.ip,
    });
    return row;
  });

  app.put("/api/users/:id", async (req) => {
    const me = requirePermission(req, "kullanici.yonet");
    const { id } = parse(idParam, req.params);
    const input = parse(userUpdateSchema, req.body);
    await ensureRoleExists(db, input.roleId);
    const passwordHash = input.password ? await hashPassword(input.password) : null;

    await db.transaction(async (tx) => {
      // Aynı anda iki yöneticinin birbirini pasif yapmasını engeller.
      await tx.execute(sql`SELECT pg_advisory_xact_lock(424243)`);
      const [current] = await tx.select().from(users).where(eq(users.id, id));
      if (!current) throw new AppError(404, "Kullanıcı bulunamadı");
      if (id === me.id && !input.active) throw new AppError(400, "Kendi kullanıcınızı pasif yapamazsınız");

      // En az bir aktif yönetici her zaman kalmalı.
      const [adminRole] = await tx.select().from(roles).where(eq(roles.isSystem, true));
      const losesAdmin =
        adminRole !== undefined && current.roleId === adminRole.id && (input.roleId !== adminRole.id || !input.active);
      if (losesAdmin) {
        const [others] = await tx
          .select({ n: count() })
          .from(users)
          .where(and(eq(users.roleId, adminRole.id), eq(users.active, true), ne(users.id, id)));
        if ((others?.n ?? 0) === 0) throw new AppError(400, "Programda en az bir aktif yönetici kalmalı");
      }

      const { password: _password, ...rest } = input;
      await tx
        .update(users)
        .set({ ...rest, ...(passwordHash ? { passwordHash } : {}) })
        .where(eq(users.id, id));
      // Pasif yapılan, rolü ya da şifresi değişen kullanıcının diğer oturumlarını kapat.
      if (!input.active || passwordHash) {
        await tx.delete(sessions).where(and(eq(sessions.userId, id), ne(sessions.id, req.sessionId ?? "")));
      }
      await audit(tx, {
        userId: me.id,
        action: "guncelle",
        entity: "kullanici",
        entityId: id,
        details: { ...rest, sifreDegisti: Boolean(passwordHash) },
        ip: req.ip,
      });
    });
    return { ok: true };
  });

  // ---- Roller ----
  app.get("/api/roles", async (req) => {
    requirePermission(req, "kullanici.yonet");
    return db
      .select({
        id: roles.id,
        name: roles.name,
        description: roles.description,
        permissions: roles.permissions,
        isSystem: roles.isSystem,
        userCount: sql<number>`(SELECT count(*)::int FROM ${users} WHERE ${users.roleId} = ${roles.id})`,
      })
      .from(roles)
      .orderBy(desc(roles.isSystem), roles.name);
  });

  app.post("/api/roles", async (req) => {
    const me = requirePermission(req, "kullanici.yonet");
    const input = parse(roleSchema, req.body);
    const [row] = await db.insert(roles).values(input).returning({ id: roles.id });
    await audit(db, { userId: me.id, action: "ekle", entity: "rol", entityId: row!.id, details: input, ip: req.ip });
    return row;
  });

  app.put("/api/roles/:id", async (req) => {
    const me = requirePermission(req, "kullanici.yonet");
    const { id } = parse(idParam, req.params);
    const input = parse(roleSchema, req.body);
    const [current] = await db.select().from(roles).where(eq(roles.id, id));
    if (!current) throw new AppError(404, "Rol bulunamadı");
    if (current.isSystem) throw new AppError(400, "Yönetici rolü değiştirilemez");
    await db.update(roles).set(input).where(eq(roles.id, id));
    await audit(db, { userId: me.id, action: "guncelle", entity: "rol", entityId: id, details: input, ip: req.ip });
    return { ok: true };
  });

  app.delete("/api/roles/:id", async (req) => {
    const me = requirePermission(req, "kullanici.yonet");
    const { id } = parse(idParam, req.params);
    const [current] = await db.select().from(roles).where(eq(roles.id, id));
    if (!current) throw new AppError(404, "Rol bulunamadı");
    if (current.isSystem) throw new AppError(400, "Yönetici rolü silinemez");
    const [used] = await db.select({ n: count() }).from(users).where(eq(users.roleId, id));
    if ((used?.n ?? 0) > 0) throw new AppError(400, "Bu role bağlı kullanıcılar var; önce onların rolünü değiştirin");
    await db.delete(roles).where(eq(roles.id, id));
    await audit(db, {
      userId: me.id,
      action: "sil",
      entity: "rol",
      entityId: id,
      details: { name: current.name },
      ip: req.ip,
    });
    return { ok: true };
  });

  // ---- İşlem geçmişi ----
  app.get("/api/audit", async (req) => {
    requirePermission(req, "islem_gecmisi.gor");
    const { before } = parse(z.object({ before: z.coerce.number().int().positive().optional() }), req.query);
    return db
      .select({
        id: auditLog.id,
        createdAt: auditLog.createdAt,
        userName: users.fullName,
        action: auditLog.action,
        entity: auditLog.entity,
        entityId: auditLog.entityId,
        details: auditLog.details,
        ip: auditLog.ip,
      })
      .from(auditLog)
      .leftJoin(users, eq(users.id, auditLog.userId))
      .where(before ? lt(auditLog.id, before) : undefined)
      .orderBy(desc(auditLog.id))
      .limit(100);
  });

  // ---- Bağlantı bilgisi (diğer bilgisayarlar için) ----
  app.get("/api/system/addresses", async (req) => {
    requireUser(req);
    const addresses = Object.values(networkInterfaces())
      .flat()
      .filter((a) => a !== undefined && a.family === "IPv4" && !a.internal)
      .map((a) => `http://${a!.address}:${PORT}`);
    return { addresses };
  });
}

async function ensureRoleExists(db: Db, roleId: number) {
  const [role] = await db.select({ id: roles.id }).from(roles).where(eq(roles.id, roleId));
  if (!role) throw new AppError(400, "Seçilen rol bulunamadı", { roleId: "Seçilen rol bulunamadı" });
}
