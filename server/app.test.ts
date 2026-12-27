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

  it("aynı kullanıcı adı ikinci kez eklenemez", async () => {
    const roles = await app.inject({ method: "GET", url: "/api/roles", headers: { cookie: admin } });
    const res = await app.inject({
      method: "POST",
      url: "/api/users",
      headers: { cookie: admin },
      payload: { fullName: "Başka Ali", username: "ali", password: "gizli123", roleId: roles.json()[0].id, active: true },
    });
    expect(res.statusCode).toBe(409);
  });

  describe("cari hesaplar", () => {
    const card = {
      code: "", name: "Işık Şirketi", type: "MUSTERI", contactName: "", taxOffice: "", taxNumber: "", address: "",
      district: "", city: "İzmir", phone: "0232 111 22 33", email: "", notes: "", currencyCode: "TRY", active: true,
    };
    const move = {
      date: "2026-12-01", kind: "DEKONT", direction: "B", amount: "1.250,50", currencyCode: "TRY", exchangeRate: "",
      documentNo: "", description: "",
    };
    const call = (method: "GET" | "POST" | "PUT" | "DELETE", url: string, payload?: object, cookie = admin) =>
      app.inject({ method, url, headers: { cookie }, ...(payload ? { payload } : {}) });
    let id = 0;

    it("kart ekler, sıradaki kodu verir, aynı kodu reddeder", async () => {
      const first = await call("POST", "/api/accounts", card);
      expect(first.json()).toMatchObject({ code: "C0001" });
      id = first.json().id;
      const second = await call("POST", "/api/accounts", { ...card, name: "Çınar Gıda", type: "TEDARIKCI" });
      expect(second.json()).toMatchObject({ code: "C0002" });
      const clash = await call("POST", "/api/accounts", { ...card, code: "C0001" });
      expect(clash.statusCode).toBe(409);
      expect(clash.json().fields.code).toContain("Işık Şirketi");
      const clashUpdate = await call("PUT", `/api/accounts/${id}`, { ...card, code: "C0002" });
      expect(clashUpdate.statusCode).toBe(409);
    });

    it("Türkçe karakter gözetmeden arar ve türe göre süzer", async () => {
      const names = async (query: string) =>
        (await call("GET", `/api/accounts?${query}`)).json().accounts.map((a: { name: string }) => a.name);
      expect(await names("")).toEqual(["Çınar Gıda", "Işık Şirketi"]);
      expect(await names("search=isik+sirket")).toEqual(["Işık Şirketi"]);
      expect(await names(`search=${encodeURIComponent("IŞIK")}`)).toEqual(["Işık Şirketi"]);
      expect(await names("search=02321112233&type=MUSTERI")).toEqual(["Işık Şirketi"]);
      expect(await names("search=%25")).toEqual([]);
      expect(await names("type=TEDARIKCI")).toEqual(["Çınar Gıda"]);
    });

    it("hareketleri işler; bakiye ve ekstre doğru hesaplanır", async () => {
      expect((await call("POST", `/api/accounts/${id}/transactions`, move)).statusCode).toBe(200);
      await call("POST", `/api/accounts/${id}/transactions`, { ...move, date: "2026-12-10", direction: "A", amount: "2000" });
      // Tarihi önce olan hareket sonradan girilse de ekstrede yerini bulur.
      await call("POST", `/api/accounts/${id}/transactions`, { ...move, date: "2026-12-05", amount: "0,10" });

      const s = (await call("GET", `/api/accounts/${id}/statement?currency=TRY&from=2026-12-02`)).json();
      expect(s).toMatchObject({ opening: "1250.50", debit: "0.10", credit: "2000.00", closing: "-749.40" });
      expect(s.lines.map((l: { balance: string }) => l.balance)).toEqual(["1250.60", "-749.40"]);

      const list = (await call("GET", "/api/accounts?balance=alacakli")).json();
      expect(list.accounts).toHaveLength(1);
      expect(list.totals).toEqual([{ currencyCode: "TRY", receivable: "0.00", payable: "749.40" }]);
      expect((await call("GET", "/api/accounts?balance=borclu")).json().total).toBe(0);
    });

    it("dövizli harekette günün kurunu kullanır, kur yoksa ister", async () => {
      const usd = { ...move, currencyCode: "USD", amount: "100", date: "2026-12-20" };
      expect((await call("POST", `/api/accounts/${id}/transactions`, usd)).statusCode).toBe(200);
      const s = (await call("GET", `/api/accounts/${id}/statement?currency=USD`)).json();
      expect(s.lines[0]).toMatchObject({ exchangeRate: "42.100000", baseAmount: "4210.00", balance: "100.00" });
      const noRate = await call("POST", `/api/accounts/${id}/transactions`, { ...usd, date: "2026-12-01" });
      expect(noRate.statusCode).toBe(400);
      expect(noRate.json().fields.exchangeRate).toBeTruthy();
      const account = (await call("GET", `/api/accounts/${id}`)).json();
      expect(account.balances).toEqual([
        { currencyCode: "TRY", balance: "-749.40" },
        { currencyCode: "USD", balance: "100.00" },
      ]);
    });

    it("hatalı tutar ve tarihi reddeder", async () => {
      for (const bad of [{ amount: "0" }, { amount: "-5" }, { amount: "1,234" }, { amount: "abc" }, { date: "2026-02-30" }]) {
        const res = await call("POST", `/api/accounts/${id}/transactions`, { ...move, ...bad });
        expect(res.statusCode).toBe(400);
      }
    });

    it("hareketi değiştirir ve siler; hareketli cari silinemez, pasif cariye hareket girilemez", async () => {
      const line = (await call("GET", `/api/accounts/${id}/statement?currency=USD`)).json().lines[0];
      const usd = { ...move, currencyCode: "USD", amount: "50", exchangeRate: "40" };
      expect((await call("PUT", `/api/account-transactions/${line.id}`, usd)).statusCode).toBe(200);
      const s = (await call("GET", `/api/accounts/${id}/statement?currency=USD`)).json();
      expect(s.lines[0]).toMatchObject({ amount: "50.00", baseAmount: "2000.00" });
      expect((await call("DELETE", `/api/account-transactions/${line.id}`)).statusCode).toBe(200);
      expect((await call("DELETE", `/api/account-transactions/${line.id}`)).statusCode).toBe(404);

      expect((await call("DELETE", `/api/accounts/${id}`)).statusCode).toBe(400);
      await call("PUT", `/api/accounts/${id}`, { ...card, active: false });
      expect((await call("POST", `/api/accounts/${id}/transactions`, move)).statusCode).toBe(400);

      const empty = (await call("GET", "/api/accounts?type=TEDARIKCI")).json().accounts[0];
      expect((await call("DELETE", `/api/accounts/${empty.id}`)).statusCode).toBe(200);
    });

    it("yalnızca görme yetkisi olan değişiklik yapamaz", async () => {
      const role = await call("POST", "/api/roles", { name: "İzleyici", description: "", permissions: ["cari.gor"] });
      await call("POST", "/api/users", {
        fullName: "Can Ak", username: "can", password: "can1234", roleId: role.json().id, active: true,
      });
      const can = cookieOf(await call("POST", "/api/auth/login", { username: "can", password: "can1234" }));
      expect((await call("GET", "/api/accounts", undefined, can)).statusCode).toBe(200);
      expect((await call("POST", "/api/accounts", card, can)).statusCode).toBe(403);
      expect((await call("PUT", `/api/accounts/${id}`, card, can)).statusCode).toBe(403);
      expect((await call("DELETE", `/api/accounts/${id}`, undefined, can)).statusCode).toBe(403);
      expect((await call("POST", `/api/accounts/${id}/transactions`, move, can)).statusCode).toBe(403);
    });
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
