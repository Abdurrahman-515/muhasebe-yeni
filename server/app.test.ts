import EmbeddedPostgres from "embedded-postgres";
import type { FastifyInstance } from "fastify";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "./app.ts";
import { createDb, runMigrations } from "./db/client.ts";
import { seed } from "./db/seed.ts";

/** Gerçek (geçici) bir PostgreSQL ile uçtan uca API testleri. */
let server: EmbeddedPostgres;
let app: FastifyInstance;
let pool: pg.Pool;
let dir: string;

beforeAll(async () => {
  dir = mkdtempSync(path.join(tmpdir(), "muhasebe-test-"));
  server = new EmbeddedPostgres({
    databaseDir: dir,
    port: 54391,
    user: "postgres",
    password: "test",
    persistent: false,
    initdbFlags: ["--encoding=UTF8", "--locale=C"],
    onLog: () => {},
  });
  await server.initialise();
  await server.start();
  await server.createDatabase("test");
  const created = createDb("postgres://postgres:test@localhost:54391/test");
  pool = created.pool;
  await runMigrations(created.db);
  await seed(created.db);
  app = await buildApp(created.db);
}, 120_000);

afterAll(async () => {
  await app?.close();
  await pool?.end();
  await server?.stop();
  rmSync(dir, { recursive: true, force: true });
});

function cookieOf(res: { headers: Record<string, unknown> }): string {
  const raw = res.headers["set-cookie"];
  const first = Array.isArray(raw) ? raw[0] : String(raw);
  return String(first).split(";")[0]!;
}

const company = {
  name: "Deneme Ticaret", title: "Deneme Ticaret Ltd. Şti.", taxOffice: "Kadıköy", taxNumber: "1234567890",
  tradeRegistryNo: "", mersisNo: "", address: "", district: "", city: "İstanbul", postalCode: "",
  country: "Türkiye", phone: "", email: "", website: "",
};

describe("kurulum, giriş ve yetkiler", () => {
  let admin = "";
  let kasiyer = "";

  it("ilk açılışta kurulum ister", async () => {
    const res = await app.inject({ method: "GET", url: "/api/setup/status" });
    expect(res.json()).toEqual({ needsSetup: true });
  });

  it("hatalı vergi numarasını reddeder", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/setup",
      payload: { company: { ...company, taxNumber: "1111111111" }, admin: { fullName: "A", username: "admin", password: "123456" } },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().fields["company.taxNumber"]).toBeTruthy();
  });

  it("kurulumu yapar ve yöneticiyi giriş yapmış sayar", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/setup",
      payload: { company, admin: { fullName: "Ali Yılmaz", username: "Ali", password: "gizli123" } },
    });
    expect(res.statusCode).toBe(200);
    admin = cookieOf(res);
    const me = await app.inject({ method: "GET", url: "/api/auth/me", headers: { cookie: admin } });
    expect(me.json().user).toMatchObject({ username: "ali", isAdmin: true });
    expect(me.json().companyName).toBe("Deneme Ticaret");
  });

  it("ikinci kez kurulum yapılamaz", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/setup",
      payload: { company, admin: { fullName: "Kötü", username: "kotu", password: "123456" } },
    });
    expect(res.statusCode).toBe(409);
  });

  it("yanlış şifre ile giriş yapılamaz", async () => {
    const res = await app.inject({ method: "POST", url: "/api/auth/login", payload: { username: "ali", password: "yanlis" } });
    expect(res.statusCode).toBe(401);
  });

  it("rol ve kullanıcı ekler; yetkisi olmayan işlem engellenir", async () => {
    const role = await app.inject({
      method: "POST",
      url: "/api/roles",
      headers: { cookie: admin },
      payload: { name: "Kasiyer", description: "", permissions: ["kur.gor"] },
    });
    expect(role.statusCode).toBe(200);
    const roleId = role.json().id as number;

    const user = await app.inject({
      method: "POST",
      url: "/api/users",
      headers: { cookie: admin },
      payload: { fullName: "Ayşe Kaya", username: "ayse", password: "ayse123", roleId, active: true },
    });
    expect(user.statusCode).toBe(200);

    const login = await app.inject({ method: "POST", url: "/api/auth/login", payload: { username: "AYSE", password: "ayse123" } });
    expect(login.statusCode).toBe(200);
    kasiyer = cookieOf(login);

    const rates = await app.inject({ method: "GET", url: "/api/rates", headers: { cookie: kasiyer } });
    expect(rates.statusCode).toBe(200);
    expect(rates.json().rates.map((r: { currencyCode: string }) => r.currencyCode)).toEqual(["USD", "EUR"]);

    const users = await app.inject({ method: "GET", url: "/api/users", headers: { cookie: kasiyer } });
    expect(users.statusCode).toBe(403);
    const firm = await app.inject({ method: "PUT", url: "/api/company", headers: { cookie: kasiyer }, payload: company });
    expect(firm.statusCode).toBe(403);

    // Kullanılan rol silinemez
    const del = await app.inject({ method: "DELETE", url: `/api/roles/${roleId}`, headers: { cookie: admin } });
    expect(del.statusCode).toBe(400);
  });

  it("son yönetici pasif yapılamaz ve rolü değiştirilemez", async () => {
    const list = await app.inject({ method: "GET", url: "/api/users", headers: { cookie: admin } });
    const ali = list.json().find((u: { username: string }) => u.username === "ali");
    const roles = await app.inject({ method: "GET", url: "/api/roles", headers: { cookie: admin } });
    const kasiyerRole = roles.json().find((r: { name: string }) => r.name === "Kasiyer");
    const res = await app.inject({
      method: "PUT",
      url: `/api/users/${ali.id}`,
      headers: { cookie: admin },
      payload: { fullName: "Ali Yılmaz", username: "ali", password: "", roleId: kasiyerRole.id, active: true },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toContain("en az bir aktif yönetici");
  });

  it("pasif yapılan kullanıcının oturumu kapanır", async () => {
    const list = await app.inject({ method: "GET", url: "/api/users", headers: { cookie: admin } });
    const ayse = list.json().find((u: { username: string }) => u.username === "ayse");
    const res = await app.inject({
      method: "PUT",
      url: `/api/users/${ayse.id}`,
      headers: { cookie: admin },
      payload: { fullName: "Ayşe Kaya", username: "ayse", password: "", roleId: ayse.roleId, active: false },
    });
    expect(res.statusCode).toBe(200);
    const me = await app.inject({ method: "GET", url: "/api/auth/me", headers: { cookie: kasiyer } });
    expect(me.statusCode).toBe(401);
  });

  it("elle kur girer, en son kuru tarihe göre bulur", async () => {
    const put = await app.inject({
      method: "PUT",
      url: "/api/rates",
      headers: { cookie: admin },
      payload: { currencyCode: "USD", date: "2026-12-18", forexBuying: "42,10", forexSelling: "42,25" },
    });
    expect(put.statusCode).toBe(200);
    const res = await app.inject({ method: "GET", url: "/api/rates?date=2026-12-21", headers: { cookie: admin } });
    const usd = res.json().rates.find((r: { currencyCode: string }) => r.currencyCode === "USD");
    expect(usd).toMatchObject({ rateDate: "2026-12-18", forexBuying: "42.100000", source: "MANUEL" });
    const before = await app.inject({ method: "GET", url: "/api/rates?date=2026-12-17", headers: { cookie: admin } });
    expect(before.json().rates.find((r: { currencyCode: string }) => r.currencyCode === "USD").rateDate).toBeNull();
  });

  it("form ile gönderilen (JSON olmayan) istekleri reddeder", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/auth/login",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      payload: "username=ali&password=gizli123",
    });
    expect([415, 400]).toContain(res.statusCode);
  });

  it("işlem geçmişine kayıt düşer", async () => {
    const res = await app.inject({ method: "GET", url: "/api/audit", headers: { cookie: admin } });
    const actions = res.json().map((r: { action: string }) => r.action);
    expect(actions).toContain("kurulum");
    expect(actions).toContain("elle_kur");
  });
});
