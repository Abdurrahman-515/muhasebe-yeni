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

  describe("stok ve depo", () => {
    const card = {
      code: "", barcode: "8690000000017", name: "Çay Bardağı", type: "URUN", category: "Mutfak", unit: "ADET", vatRate: 20,
      purchasePrice: "10,1234", purchaseCurrency: "TRY", salePrice: "1.250,50", saleCurrency: "TRY", saleVatIncluded: true,
      minStock: "5", notes: "", active: true,
    };
    const call = (method: "GET" | "POST" | "PUT" | "DELETE", url: string, payload?: object, cookie = admin) =>
      app.inject({ method, url, headers: { cookie }, ...(payload ? { payload } : {}) });
    let id = 0;
    let main = 0;
    let shop = 0;
    const move = (x: object) =>
      call("POST", `/api/products/${id}/movements`, {
        date: "2026-12-10", kind: "GIRIS", warehouseId: main, toWarehouseId: null, quantity: "1", documentNo: "", description: "", ...x,
      });
    const stocks = async () =>
      (await call("GET", `/api/products/${id}`)).json().stocks.map((s: { quantity: string }) => s.quantity);

    it("ilk depo hazır gelir, yeni depo eklenir", async () => {
      const list = (await call("GET", "/api/warehouses")).json();
      expect(list).toMatchObject([{ name: "Merkez Depo", active: true }]);
      main = list[0].id;
      expect((await call("DELETE", `/api/warehouses/${main}`)).statusCode).toBe(400);
      shop = (await call("POST", "/api/warehouses", { name: "Mağaza", active: true })).json().id;
      expect((await call("POST", "/api/warehouses", { name: "Mağaza", active: true })).statusCode).toBe(409);
    });

    it("ürün ekler; kod verir, aynı barkodu reddeder, barkodsuz ürünlere izin verir", async () => {
      const res = await call("POST", "/api/products", card);
      expect(res.json()).toMatchObject({ code: "S0001" });
      id = res.json().id;
      expect((await call("GET", `/api/products/${id}`)).json()).toMatchObject({ salePrice: "1250.5000", purchasePrice: "10.1234" });
      const clash = await call("POST", "/api/products", card);
      expect(clash.statusCode).toBe(409);
      expect(clash.json().fields.barcode).toContain("Çay Bardağı");
      const service = { ...card, barcode: "", name: "Montaj", type: "HIZMET", salePrice: "" };
      const s = await call("POST", "/api/products", service);
      expect(s.statusCode).toBe(200);
      expect((await call("POST", "/api/products", { ...service, name: "Nakliye" })).statusCode).toBe(200);
      const moved = await call("POST", `/api/products/${s.json().id}/movements`, {
        date: "2026-12-10", kind: "GIRIS", warehouseId: main, toWarehouseId: null, quantity: "1", documentNo: "", description: "",
      });
      expect(moved.statusCode).toBe(400);
      expect((await call("POST", "/api/products", { ...card, barcode: "", vatRate: 18 })).statusCode).toBe(400);
    });

    it("giriş, çıkış, transfer ve sayımı işler; stok eksiye düşebilir", async () => {
      expect((await move({ quantity: "10,5" })).statusCode).toBe(200);
      const tooMany = await move({ kind: "CIKIS", quantity: "11" });
      expect(tooMany.statusCode).toBe(200);
      expect(await stocks()).toEqual(["-0.500"]);
      expect((await call("GET", "/api/products?stock=eksi")).json().total).toBe(1);
      expect((await call("DELETE", `/api/stock-movements/${tooMany.json().id}`)).statusCode).toBe(200);
      expect(await stocks()).toEqual(["10.500"]);
      expect((await call("GET", "/api/products?stock=eksi")).json().total).toBe(0);

      expect((await move({ kind: "TRANSFER", quantity: "4" })).statusCode).toBe(400);
      expect((await move({ kind: "TRANSFER", quantity: "4", toWarehouseId: main })).statusCode).toBe(400);
      expect((await move({ kind: "TRANSFER", quantity: "4", toWarehouseId: shop })).statusCode).toBe(200);
      expect(await stocks()).toEqual(["6.500", "4.000"]);

      expect((await move({ kind: "SAYIM", quantity: "5" })).statusCode).toBe(200);
      expect((await move({ kind: "SAYIM", quantity: "5" })).json()).toEqual({ id: null });
      expect(await stocks()).toEqual(["5.000", "4.000"]);

      const all = (await call("GET", `/api/products/${id}/movements`)).json();
      expect(all).toMatchObject({ opening: "0.000", incoming: "14.500", outgoing: "5.500", closing: "9.000" });
      const later = (await call("GET", `/api/products/${id}/movements?warehouse=${shop}&from=2026-12-11`)).json();
      expect(later).toMatchObject({ opening: "4.000", closing: "4.000", lines: [] });
    });

    it("aynı anda gelen çıkışların hepsi işlenir", async () => {
      const results = await Promise.all([1, 2, 3].map(() => move({ kind: "CIKIS", quantity: "4", warehouseId: shop })));
      expect(results.map((r) => r.statusCode)).toEqual([200, 200, 200]);
      expect(await stocks()).toEqual(["5.000", "-8.000"]);
      for (const r of results.slice(1)) await call("DELETE", `/api/stock-movements/${r.json().id}`);
    });

    it("arama ve kritik stok süzgeci çalışır", async () => {
      const list = async (query: string) => (await call("GET", `/api/products?${query}`)).json();
      expect((await list("search=cay+bardagi")).total).toBe(1);
      expect((await list("search=8690000000017")).products[0]).toMatchObject({ quantity: "5.000", low: true });
      expect((await list("stock=kritik")).total).toBe(1);
      expect((await list(`stock=var&warehouse=${shop}`)).total).toBe(0);
      expect((await list("")).categories).toEqual(["Mutfak"]);
    });

    it("hareket silme ve kart/depo kısıtları", async () => {
      const lines = (await call("GET", `/api/products/${id}/movements`)).json().lines;
      const find = (kind: string) => lines.find((l: { kind: string }) => l.kind === kind).id;
      expect((await call("DELETE", `/api/stock-movements/${find("CIKIS")}`)).statusCode).toBe(200);
      // Transfer silinince iki satırı da gider
      expect((await call("DELETE", `/api/stock-movements/${find("TRANSFER")}`)).statusCode).toBe(200);
      expect(await stocks()).toEqual(["9.000"]);

      expect((await call("DELETE", `/api/products/${id}`)).statusCode).toBe(400);
      expect((await call("PUT", `/api/products/${id}`, { ...card, unit: "KG" })).statusCode).toBe(400);
      expect((await call("PUT", `/api/products/${id}`, { ...card, name: "Çay Bardağı 6'lı" })).statusCode).toBe(200);
      expect((await call("PUT", `/api/warehouses/${main}`, { name: "Merkez Depo", active: false })).statusCode).toBe(400);
      expect((await call("PUT", `/api/warehouses/${shop}`, { name: "Mağaza", active: false })).statusCode).toBe(200);
      expect((await move({ warehouseId: shop })).statusCode).toBe(400);
    });

    it("yetkisi olmayan göremez", async () => {
      const can = cookieOf(await call("POST", "/api/auth/login", { username: "can", password: "can1234" }));
      expect((await call("GET", "/api/products", undefined, can)).statusCode).toBe(403);
      expect((await call("POST", "/api/warehouses", { name: "X", active: true }, can)).statusCode).toBe(403);
    });
  });

  describe("faturalar", () => {
    const call = (method: "GET" | "POST" | "PUT" | "DELETE", url: string, payload?: object, cookie = admin) =>
      app.inject({ method, url, headers: { cookie }, ...(payload ? { payload } : {}) });
    let account = 0;
    let warehouse = 0;
    let product = 0;
    let service = 0;
    let saleId = 0;
    let purchaseId = 0;
    const line = (x: object = {}) => ({
      productId: product, description: "Vida", quantity: "10", unitPrice: "5", discountRate: "", vatRate: 20, ...x,
    });
    const invoice = (x: object = {}) => ({
      type: "SATIS", number: "", accountId: account, warehouseId: warehouse, date: "2026-12-20", dueDate: "", currencyCode: "TRY",
      exchangeRate: "", vatIncluded: false, notes: "", lines: [line()], ...x,
    });
    const balance = async () => (await call("GET", `/api/accounts/${account}`)).json().balances;
    const stock = async () => (await call("GET", `/api/products/${product}`)).json().quantity;

    it("hazırlık", async () => {
      account = (
        await call("POST", "/api/accounts", {
          code: "", name: "Fatura Carisi", type: "HER_IKISI", contactName: "", taxOffice: "", taxNumber: "", address: "",
          district: "", city: "", phone: "", email: "", notes: "", currencyCode: "TRY", active: true,
        })
      ).json().id;
      warehouse = (await call("POST", "/api/warehouses", { name: "Fatura Deposu", active: true })).json().id;
      const card = {
        code: "", barcode: "111222", name: "Vida", type: "URUN", category: "", unit: "ADET", vatRate: 20, purchasePrice: "3",
        purchaseCurrency: "TRY", salePrice: "6", saleCurrency: "TRY", saleVatIncluded: true, minStock: "", notes: "", active: true,
      };
      product = (await call("POST", "/api/products", card)).json().id;
      service = (
        await call("POST", "/api/products", { ...card, barcode: "", name: "İşçilik", type: "HIZMET", salePrice: "1", saleCurrency: "USD", saleVatIncluded: false })
      ).json().id;
    });

    it("alış faturası stoğu ve borcumuzu artırır", async () => {
      const res = await call("POST", "/api/invoices", invoice({ type: "ALIS", number: "T-1", lines: [line({ quantity: "100", unitPrice: "3" })] }));
      expect(res.statusCode).toBe(200);
      purchaseId = res.json().id;
      expect(await stock()).toBe("100.000");
      expect(await balance()).toEqual([{ currencyCode: "TRY", balance: "-360.00" }]);
      // Aynı tedarikçinin aynı numarası ikinci kez girilemez
      expect((await call("POST", "/api/invoices", invoice({ type: "ALIS", number: "T-1" }))).statusCode).toBe(409);
    });

    it("satış faturası numara alır, stoğu ve bakiyeyi değiştirir; hizmet stoğa dokunmaz", async () => {
      const res = await call("POST", "/api/invoices", invoice({
        lines: [line({ discountRate: "10" }), line({ productId: service, description: "İşçilik", quantity: "1", unitPrice: "100" })],
      }));
      expect(res.json()).toMatchObject({ number: "SF2026000001" });
      saleId = res.json().id;
      expect(await stock()).toBe("90.000");
      expect((await call("GET", `/api/invoices/${saleId}`)).json()).toMatchObject({
        discountTotal: "5.00", netTotal: "145.00", vatTotal: "29.00", grandTotal: "174.00", dueDate: "2026-12-20", cancelled: false,
      });
      expect(await balance()).toEqual([{ currencyCode: "TRY", balance: "-186.00" }]);
      expect((await call("POST", "/api/invoices", invoice({ number: "SF2026000001" }))).statusCode).toBe(409);
    });

    it("stok yetmese de satılır; stok eksiye düşer, iptalde geri gelir", async () => {
      const res = await call("POST", "/api/invoices", invoice({ number: "EKSI-1", lines: [line({ quantity: "60" }), line({ quantity: "31" })] }));
      expect(res.statusCode).toBe(200);
      expect(await stock()).toBe("-1.000");
      expect((await call("POST", `/api/invoices/${res.json().id}/cancel`)).statusCode).toBe(200);
      expect(await stock()).toBe("90.000");
    });

    it("aynı anda kesilen faturalar farklı numara alır", async () => {
      const results = await Promise.all([1, 2, 3].map(() => call("POST", "/api/invoices", invoice({ lines: [line({ quantity: "1" })] }))));
      expect(results.map((r) => r.json().number).sort()).toEqual(["SF2026000002", "SF2026000003", "SF2026000004"]);
      for (const r of results) expect((await call("POST", `/api/invoices/${r.json().id}/cancel`)).statusCode).toBe(200);
      expect(await stock()).toBe("90.000");
      // İptal edilen numara yeniden kullanılmaz
      expect((await call("POST", "/api/invoices", invoice({ number: "SF2026000003" }))).statusCode).toBe(409);
    });

    it("düzenleme eski etkiyi geri alıp yenisini yazar", async () => {
      expect((await call("PUT", `/api/invoices/${saleId}`, invoice({ lines: [line({ quantity: "20" })] }))).statusCode).toBe(200);
      expect(await stock()).toBe("80.000");
      expect(await balance()).toEqual([{ currencyCode: "TRY", balance: "-240.00" }]);
      expect((await call("GET", `/api/invoices/${saleId}`)).json()).toMatchObject({ number: "SF2026000001" });
      // Satılmış malın alışı da azaltılabilir; stok eksiye düşer
      const less = invoice({ type: "ALIS", number: "T-1", lines: [line({ quantity: "19", unitPrice: "3" })] });
      expect((await call("PUT", `/api/invoices/${purchaseId}`, less)).statusCode).toBe(200);
      expect(await stock()).toBe("-1.000");
      const full = { ...less, lines: [line({ quantity: "100", unitPrice: "3" })] };
      expect((await call("PUT", `/api/invoices/${purchaseId}`, full)).statusCode).toBe(200);
      expect(await balance()).toEqual([{ currencyCode: "TRY", balance: "-240.00" }]);
      expect((await call("PUT", `/api/invoices/${saleId}`, invoice({ type: "ALIS" }))).statusCode).toBe(400);
      expect(await stock()).toBe("80.000");
    });

    it("faturadan gelen hareketler elle değiştirilemez", async () => {
      const t = (await call("GET", `/api/accounts/${account}/statement?currency=TRY`)).json().lines[0];
      expect(t.invoiceId).toBeTruthy();
      expect((await call("DELETE", `/api/account-transactions/${t.id}`)).statusCode).toBe(400);
      const m = (await call("GET", `/api/products/${product}/movements`)).json().lines[0];
      expect((await call("DELETE", `/api/stock-movements/${m.id}`)).statusCode).toBe(400);
    });

    it("iadeler ters yönde işler, dövizli fatura kendi bakiyesine yazılır", async () => {
      await call("POST", "/api/invoices", invoice({ type: "SATIS_IADE", number: "I-1", lines: [line({ quantity: "5" })] }));
      expect(await stock()).toBe("85.000");
      await call("POST", "/api/invoices", invoice({ type: "ALIS_IADE", lines: [line({ quantity: "5", unitPrice: "3" })] }));
      expect(await stock()).toBe("80.000");
      const usd = await call("POST", "/api/invoices", invoice({ currencyCode: "USD", lines: [line({ productId: service, quantity: "1", unitPrice: "10" })] }));
      expect((await call("GET", `/api/invoices/${usd.json().id}`)).json()).toMatchObject({ grandTotal: "12.00", baseTotal: "505.20" });
      expect(await balance()).toEqual([
        { currencyCode: "TRY", balance: "-252.00" },
        { currencyCode: "USD", balance: "12.00" },
      ]);
    });

    it("liste en yeniden eskiye gelir, toplamlar iptalleri saymaz", async () => {
      const list = (await call("GET", "/api/invoices?search=fatura+carisi")).json();
      expect(list.invoices.map((i: { type: string }) => i.type)).toEqual(["SATIS", "ALIS_IADE", "SATIS_IADE", "SATIS", "ALIS"]);
      expect(list.totals.find((t: { type: string }) => t.type === "SATIS")).toMatchObject({ count: 2, baseTotal: "625.20" });
      expect((await call("GET", "/api/invoices?status=iptal")).json().total).toBe(4);
      expect((await call("GET", "/api/invoices?search=sf2026000001")).json().total).toBe(1);
    });

    it("ürün seçiminde fiyat KDV'ye ve para birimine çevrilir", async () => {
      const pick = async (query: string) =>
        (await call("GET", `/api/invoice-products?date=2026-12-20&warehouse=${warehouse}&${query}`)).json();
      expect(await pick("search=111222&type=SATIS&currency=TRY&vatIncluded=0")).toMatchObject([{ unitPrice: "5", quantity: "80.000" }]);
      expect(await pick("search=111222&type=SATIS&currency=TRY&vatIncluded=1")).toMatchObject([{ unitPrice: "6.0000" }]);
      expect(await pick("search=111222&type=ALIS&currency=TRY&vatIncluded=0")).toMatchObject([{ unitPrice: "3.0000" }]);
      expect(await pick("search=iscilik&type=SATIS&currency=TRY&vatIncluded=0")).toMatchObject([{ unitPrice: "42.1" }]);
    });

    it("yetkisiz kullanıcı fatura göremez ve kesemez", async () => {
      const can = cookieOf(await call("POST", "/api/auth/login", { username: "can", password: "can1234" }));
      expect((await call("GET", "/api/invoices", undefined, can)).statusCode).toBe(403);
      expect((await call("POST", "/api/invoices", invoice(), can)).statusCode).toBe(403);
      expect((await call("POST", `/api/invoices/${saleId}/cancel`, undefined, can)).statusCode).toBe(403);
    });
  });

  describe("kasa ve banka", () => {
    const call = (method: "GET" | "POST" | "PUT" | "DELETE", url: string, payload?: object, cookie = admin) =>
      app.inject({ method, url, headers: { cookie }, ...(payload ? { payload } : {}) });
    const card = { name: "TL Banka", type: "BANKA", currencyCode: "TRY", bankName: "Deneme Bank", iban: "", active: true };
    let kasa = 0;
    let bank = 0;
    let usdBank = 0;
    let account = 0;
    const post = (x: object) =>
      call("POST", "/api/cash-transactions", {
        kind: "TAHSILAT", cashAccountId: kasa, date: "2026-12-20", amount: "100", exchangeRate: "", toCashAccountId: null,
        accountId: null, accountCurrency: "", otherAmount: "", category: "", documentNo: "", description: "", ...x,
      });
    const balances = async () =>
      Object.fromEntries((await call("GET", "/api/cash-accounts")).json().map((a: { id: number; balance: string }) => [a.id, Number(a.balance)]));
    const owed = async () => (await call("GET", `/api/accounts/${account}`)).json().balances;

    it("hazır kasa gelir; hesap eklenir, hatalı IBAN reddedilir", async () => {
      const list = (await call("GET", "/api/cash-accounts")).json();
      expect(list).toMatchObject([{ name: "Merkez Kasa", type: "KASA", currencyCode: "TRY" }]);
      kasa = list[0].id;
      expect((await call("POST", "/api/cash-accounts", { ...card, iban: "TR33 0006 1005 1978 6457 8413 27" })).statusCode).toBe(400);
      const ok = await call("POST", "/api/cash-accounts", { ...card, iban: "tr33 0006 1005 1978 6457 8413 26" });
      expect(ok.statusCode).toBe(200);
      bank = ok.json().id;
      usdBank = (await call("POST", "/api/cash-accounts", { ...card, name: "USD Banka", currencyCode: "USD" })).json().id;
      account = (
        await call("POST", "/api/accounts", {
          code: "", name: "Kasa Carisi", type: "HER_IKISI", contactName: "", taxOffice: "", taxNumber: "", address: "", district: "",
          city: "", phone: "", email: "", notes: "", currencyCode: "TRY", active: true,
        })
      ).json().id;
    });

    it("tahsilat kasayı artırır, carinin borcunu azaltır; ödeme tersini yapar", async () => {
      expect((await post({})).json().fields.accountId).toBeTruthy();
      expect((await post({ accountId: account, amount: "1.000" })).statusCode).toBe(200);
      expect(await owed()).toEqual([{ currencyCode: "TRY", balance: "-1000.00" }]);
      expect((await post({ kind: "ODEME", accountId: account, amount: "400" })).statusCode).toBe(200);
      expect(await owed()).toEqual([{ currencyCode: "TRY", balance: "-600.00" }]);
      expect((await balances())[kasa]).toBe(600);
    });

    it("kasa eksiye düşmez, banka düşebilir", async () => {
      const res = await post({ kind: "GIDER", category: "Kira", amount: "600,01" });
      expect(res.statusCode).toBe(400);
      expect(res.json().fields.amount).toBe("Kasada 600,00 var");
      expect((await post({ kind: "GIDER", cashAccountId: bank, category: "Kira", amount: "50" })).statusCode).toBe(200);
      expect((await post({ kind: "GIDER", cashAccountId: bank, amount: "50" })).json().fields.category).toBeTruthy();
      const results = await Promise.all([1, 2, 3].map(() => post({ kind: "GIDER", category: "Yakıt", amount: "250" })));
      expect(results.map((r) => r.statusCode).sort()).toEqual([200, 200, 400]);
      expect(await balances()).toMatchObject({ [kasa]: 100, [bank]: -50 });
    });

    it("transfer iki hesaba işler; dövizde kurla ya da yazılan tutarla çevirir", async () => {
      await post({ kind: "ACILIS", cashAccountId: usdBank, amount: "1000" });
      expect((await post({ kind: "TRANSFER", toCashAccountId: kasa })).statusCode).toBe(400);
      expect((await post({ kind: "TRANSFER", toCashAccountId: bank, amount: "60" })).statusCode).toBe(200);
      expect((await post({ kind: "TRANSFER", cashAccountId: usdBank, toCashAccountId: bank, amount: "10" })).statusCode).toBe(200);
      expect(await balances()).toMatchObject({ [kasa]: 40, [bank]: 431, [usdBank]: 990 });
      await post({ kind: "TRANSFER", cashAccountId: usdBank, toCashAccountId: bank, amount: "10", otherAmount: "419" });
      expect(await balances()).toMatchObject({ [bank]: 850, [usdBank]: 980 });
    });

    it("TL tahsilat carinin döviz bakiyesine işlenebilir", async () => {
      const res = await post({ cashAccountId: bank, accountId: account, accountCurrency: "USD", amount: "842" });
      expect(res.statusCode).toBe(200);
      expect(await owed()).toEqual([
        { currencyCode: "TRY", balance: "-600.00" },
        { currencyCode: "USD", balance: "-20.00" },
      ]);
      const line = (await call("GET", `/api/accounts/${account}/statement?currency=USD`)).json().lines[0];
      expect(line).toMatchObject({ kind: "TAHSILAT", exchangeRate: "42.100000", baseAmount: "842.00" });
      // Cariden silinemez, kasadan silinince cariden de kalkar
      expect((await call("DELETE", `/api/account-transactions/${line.id}`)).statusCode).toBe(400);
      expect((await call("DELETE", `/api/cash-transactions/${res.json().id}`)).statusCode).toBe(200);
      expect(await owed()).toEqual([{ currencyCode: "TRY", balance: "-600.00" }]);
    });

    it("ekstre en yeniden eskiye gelir; bakiye ve devir doğrudur", async () => {
      await post({ kind: "GELIR", category: "Faiz", amount: "5", date: "2026-12-24" });
      const s = (await call("GET", `/api/cash-transactions?cashAccount=${kasa}&from=2026-12-21`)).json();
      expect(s.summary).toEqual({ opening: "40.00", incoming: "5.00", outgoing: "0.00", closing: "45.00" });
      const all = (await call("GET", `/api/cash-transactions?cashAccount=${kasa}`)).json().lines;
      expect(all[0]).toMatchObject({ kind: "GELIR", balance: "45.00" });
      expect(all.at(-1)).toMatchObject({ kind: "TAHSILAT", balance: "1000.00", accountName: "Kasa Carisi" });
      expect((await call("GET", "/api/cash-transactions")).json().lines[0]).toMatchObject({ kind: "GELIR", balance: null });
      expect((await call("GET", "/api/cash-categories")).json().map((c: { category: string }) => c.category)).toEqual(["Faiz", "Kira", "Yakıt"]);
      // Harcanmış paranın girişi silinemez; transferin iki yanı birlikte silinir
      expect((await call("DELETE", `/api/cash-transactions/${all.at(-1).id}`)).statusCode).toBe(400);
      const transfer = all.find((l: { kind: string }) => l.kind === "TRANSFER").id;
      expect((await call("DELETE", `/api/cash-transactions/${transfer}`)).statusCode).toBe(200);
      expect(await balances()).toMatchObject({ [kasa]: 105, [bank]: 790 });
    });

    it("hesap kısıtları ve yetkiler", async () => {
      expect((await call("PUT", `/api/cash-accounts/${bank}`, { ...card, currencyCode: "USD" })).statusCode).toBe(400);
      expect((await call("PUT", `/api/cash-accounts/${bank}`, { ...card, active: false })).statusCode).toBe(400);
      expect((await call("DELETE", `/api/cash-accounts/${bank}`)).statusCode).toBe(400);
      const can = cookieOf(await call("POST", "/api/auth/login", { username: "can", password: "can1234" }));
      expect((await call("GET", "/api/cash-accounts", undefined, can)).statusCode).toBe(403);
      expect((await call("GET", "/api/cash-transactions", undefined, can)).statusCode).toBe(403);
      expect((await call("POST", "/api/cash-transactions", {}, can)).statusCode).toBe(403);
    });
  });

  describe("çek ve senet", () => {
    const call = (method: "GET" | "POST" | "DELETE", url: string, payload?: object, cookie = admin) =>
      app.inject({ method, url, headers: { cookie }, ...(payload ? { payload } : {}) });
    let customer = 0;
    let supplier = 0;
    let kasa = 0;
    let bank = 0;
    const add = (x: object = {}) =>
      call("POST", "/api/cheques", {
        type: "CEK", direction: "A", number: "123", accountId: customer, bankName: "Deneme Bank", drawer: "", date: "2026-12-01",
        dueDate: "2027-01-15", amount: "1.000", currencyCode: "TRY", exchangeRate: "", notes: "", ...x,
      });
    const act = (id: number, action: string, x: object = {}) =>
      call("POST", `/api/cheques/${id}/actions`, { action, date: "2026-12-10", cashAccountId: null, accountId: null, description: "", ...x });
    const get = async (id: number) => (await call("GET", `/api/cheques/${id}`)).json();
    const undo = async (id: number) => call("DELETE", `/api/cheques/${id}/actions/${(await get(id)).movements[0].id}`);
    const owed = async (id: number, currency = "TRY") =>
      Number((await call("GET", `/api/accounts/${id}`)).json().balances.find((b: { currencyCode: string }) => b.currencyCode === currency)?.balance ?? 0);
    const cash = async (id: number) =>
      Number((await call("GET", "/api/cash-accounts")).json().find((a: { id: number }) => a.id === id).balance);

    it("hazırlık", async () => {
      const account = async (name: string) =>
        (
          await call("POST", "/api/accounts", {
            code: "", name, type: "HER_IKISI", contactName: "", taxOffice: "", taxNumber: "", address: "", district: "",
            city: "", phone: "", email: "", notes: "", currencyCode: "TRY", active: true,
          })
        ).json().id;
      customer = await account("Çek Müşterisi");
      supplier = await account("Çek Satıcısı");
      const cashAccount = async (name: string, type: string) =>
        (await call("POST", "/api/cash-accounts", { name, type, currencyCode: "TRY", bankName: "", iban: "", active: true })).json().id;
      kasa = await cashAccount("Çek Kasası", "KASA");
      bank = await cashAccount("Çek Bankası", "BANKA");
    });

    it("alınan çek cariden düşer; bankaya verilip tahsil edilir", async () => {
      const id = (await add()).json().id;
      expect(await owed(customer)).toBe(-1000);
      expect((await act(id, "BANKAYA_VER", { cashAccountId: kasa })).statusCode).toBe(400);
      expect((await act(id, "BANKAYA_VER", { cashAccountId: bank })).statusCode).toBe(200);
      expect(await cash(bank)).toBe(0);
      expect((await act(id, "CIRO_ET", { accountId: supplier })).statusCode).toBe(400);
      expect((await act(id, "TAHSIL_ET", { cashAccountId: bank, date: "2026-12-09" })).json().fields.date).toContain("10.12.2026");
      expect((await act(id, "TAHSIL_ET", { cashAccountId: bank })).statusCode).toBe(200);
      expect(await cash(bank)).toBe(1000);
      expect(await owed(customer)).toBe(-1000);
      expect(await get(id)).toMatchObject({ status: "TAHSIL", movements: [{ action: "TAHSIL_ET" }, { action: "BANKAYA_VER" }, { action: "GIRIS" }] });

      // Kasa ve cari ekranından silinemez
      const line = (await call("GET", `/api/cash-transactions?cashAccount=${bank}`)).json().lines[0];
      expect(line).toMatchObject({ kind: "CEK_TAHSIL", chequeId: id });
      expect((await call("DELETE", `/api/cash-transactions/${line.id}`)).statusCode).toBe(400);
      const entry = (await call("GET", `/api/accounts/${customer}/statement?currency=TRY`)).json().lines[0];
      expect(entry).toMatchObject({ kind: "CEK_ALINDI", chequeId: id });
      expect((await call("DELETE", `/api/account-transactions/${entry.id}`)).statusCode).toBe(400);

      // Geri alınca önceki duruma döner; işlem görmüş evrak silinemez
      expect((await undo(id)).statusCode).toBe(200);
      expect((await get(id)).status).toBe("BANKADA");
      expect(await cash(bank)).toBe(0);
      expect((await call("DELETE", `/api/cheques/${id}`)).statusCode).toBe(400);
      expect((await undo(id)).statusCode).toBe(200);
      expect((await undo(id)).statusCode).toBe(400);
      expect((await call("DELETE", `/api/cheques/${id}`)).statusCode).toBe(200);
      expect(await owed(customer)).toBe(0);
    });

    it("ciro edilen çek karşılıksız çıkınca iki cari de eski haline döner", async () => {
      const id = (await add()).json().id;
      expect((await act(id, "CIRO_ET", { accountId: customer })).statusCode).toBe(400);
      expect((await act(id, "CIRO_ET", { accountId: supplier })).statusCode).toBe(200);
      expect([await owed(customer), await owed(supplier)]).toEqual([-1000, 1000]);
      expect((await act(id, "KARSILIKSIZ")).statusCode).toBe(200);
      expect([await owed(customer), await owed(supplier)]).toEqual([0, 0]);
      await undo(id);
      expect([await owed(customer), await owed(supplier)]).toEqual([-1000, 1000]);
      await undo(id);
      expect((await act(id, "IADE_ET")).statusCode).toBe(200);
      expect(await owed(customer)).toBe(0);
    });

    it("verilen senet ödenir; kasada para yoksa ödenmez", async () => {
      const id = (await add({ direction: "V", type: "SENET", accountId: supplier, amount: "300" })).json().id;
      expect(await owed(supplier)).toBe(300);
      expect((await act(id, "TAHSIL_ET", { cashAccountId: bank })).statusCode).toBe(400);
      expect((await act(id, "ODE", { cashAccountId: kasa })).json().fields.cashAccountId).toBe("Kasada 0,00 var");
      expect((await get(id)).status).toBe("ODENECEK");
      expect((await act(id, "GERI_AL")).statusCode).toBe(200);
      expect(await owed(supplier)).toBe(0);
      await undo(id);
      const results = await Promise.all([1, 2, 3].map(() => act(id, "ODE", { cashAccountId: bank })));
      expect(results.map((r) => r.statusCode).sort()).toEqual([200, 400, 400]);
      expect(await cash(bank)).toBe(-300);
    });

    it("kasaya giren para harcandıysa tahsilat geri alınamaz", async () => {
      const id = (await add({ amount: "50" })).json().id;
      await act(id, "TAHSIL_ET", { cashAccountId: kasa });
      const other = (await add({ direction: "V", accountId: supplier, amount: "40" })).json().id;
      await act(other, "ODE", { cashAccountId: kasa });
      expect((await undo(id)).statusCode).toBe(400);
      expect(await cash(kasa)).toBe(10);
      expect((await get(id)).status).toBe("TAHSIL");
    });

    it("dövizli çek kendi para biriminde işler", async () => {
      const id = (await add({ currencyCode: "USD", amount: "10", exchangeRate: "40" })).json().id;
      expect(await owed(customer, "USD")).toBe(-10);
      expect((await act(id, "TAHSIL_ET", { cashAccountId: bank })).json().fields.cashAccountId).toContain("USD");
    });

    it("liste, toplamlar ve yetkiler", async () => {
      await add({ number: "GEC-1", dueDate: "2020-01-01", amount: "5" });
      const list = (await call("GET", "/api/cheques?direction=A&status=acik")).json();
      expect(list.cheques[0].number).toBe("GEC-1");
      expect(list.totals).toMatchObject([
        { currencyCode: "TRY", count: 1, open: "5.00", overdue: "5.00", week: "0" },
        { currencyCode: "USD", count: 1, open: "10.00" },
      ]);
      expect((await call("GET", "/api/cheques?direction=A&sort=vade&search=" + encodeURIComponent("ÇEK müşteri"))).json().cheques[0].number).toBe("GEC-1");
      expect((await call("GET", "/api/cheques?direction=V&search=yok")).json().total).toBe(0);
      expect((await add({ amount: "0" })).statusCode).toBe(400);
      const can = cookieOf(await call("POST", "/api/auth/login", { username: "can", password: "can1234" }));
      expect((await call("GET", "/api/cheques?direction=A", undefined, can)).statusCode).toBe(403);
      expect((await call("POST", "/api/cheques", {}, can)).statusCode).toBe(403);
    });
  });

  describe("hızlı satış", () => {
    const call = (method: "GET" | "POST" | "PUT" | "DELETE", url: string, payload?: object, cookie = admin) =>
      app.inject({ method, url, headers: { cookie }, ...(payload ? { payload } : {}) });
    let product = 0;
    let warehouse = 0;
    let kasa = 0;
    let bank = 0;
    let customer = 0;
    const line = (x: object = {}) => ({ productId: product, description: "Kola", quantity: "2", unitPrice: "30", discountRate: "", vatRate: 20, ...x });
    const sell = (x: object = {}) =>
      call("POST", "/api/quick-sales", {
        warehouseId: warehouse, accountId: null, payments: [{ cashAccountId: kasa, amount: "60" }], notes: "", lines: [line()], ...x,
      });
    const stock = async () => Number((await call("GET", `/api/products/${product}`)).json().quantity);
    const cash = async (id: number) =>
      Number((await call("GET", "/api/cash-accounts")).json().find((a: { id: number }) => a.id === id).balance);
    const owed = async () => Number((await call("GET", `/api/accounts/${customer}`)).json().balances[0]?.balance ?? 0);

    it("hazırlık", async () => {
      warehouse = (await call("GET", "/api/warehouses")).json().find((w: { active: boolean }) => w.active).id;
      product = (
        await call("POST", "/api/products", {
          code: "", barcode: "8690000000999", name: "Kola", type: "URUN", category: "", unit: "ADET", vatRate: 20, purchasePrice: "",
          purchaseCurrency: "TRY", salePrice: "30", saleCurrency: "TRY", saleVatIncluded: true, minStock: "", notes: "", active: true,
        })
      ).json().id;
      const add = await call("POST", `/api/products/${product}/movements`, {
        kind: "ACILIS", warehouseId: warehouse, toWarehouseId: null, date: "2026-01-01", quantity: "10", documentNo: "", description: "",
      });
      expect(add.statusCode).toBe(200);
      const cashAccount = async (name: string, type: string, currencyCode = "TRY") =>
        (await call("POST", "/api/cash-accounts", { name, type, currencyCode, bankName: "", iban: "", active: true })).json().id;
      kasa = await cashAccount("Satış Kasası", "KASA");
      bank = await cashAccount("Satış POS", "BANKA");
      customer = (
        await call("POST", "/api/accounts", {
          code: "", name: "Veresiye Müşterisi", type: "MUSTERI", contactName: "", taxOffice: "", taxNumber: "", address: "", district: "",
          city: "", phone: "", email: "", notes: "", currencyCode: "TRY", active: true,
        })
      ).json().id;
    });

    it("nakit satış stoktan düşer, kasaya girer, perakende müşteride borç kalmaz", async () => {
      const res = await sell();
      expect(res.statusCode).toBe(200);
      expect(res.json()).toMatchObject({ grandTotal: "60.00", vatTotal: "10.00", credit: "0.00", accountName: null, payments: [{ name: "Satış Kasası" }] });
      expect([await stock(), await cash(kasa)]).toEqual([8, 60]);
      const retail = (await call("GET", "/api/accounts?search=perakende")).json().accounts;
      expect(retail).toHaveLength(1);
      expect(Number((await call("GET", `/api/accounts/${retail[0].id}`)).json().balances[0]?.balance ?? 0)).toBe(0);
    });

    it("ödeme tutarı denetlenir; kalan yalnızca cari seçiliyse veresiye yazılır", async () => {
      expect((await sell({ payments: [{ cashAccountId: kasa, amount: "60,01" }] })).statusCode).toBe(400);
      expect((await sell({ payments: [] })).json().fields.accountId).toBeTruthy();
      expect((await sell({ lines: [] })).statusCode).toBe(400);
      expect(await stock()).toBe(8);
      const res = await sell({
        accountId: customer,
        payments: [{ cashAccountId: kasa, amount: "10" }, { cashAccountId: bank, amount: "20" }],
        lines: [line({ discountRate: "10" })],
      });
      expect(res.json()).toMatchObject({ grandTotal: "54.00", credit: "24.00", accountName: "Veresiye Müşterisi" });
      expect([await owed(), await cash(kasa), await cash(bank)]).toEqual([24, 70, 20]);
    });

    it("stok yetmese de satılır; eşzamanlı satışlar farklı numara alır", async () => {
      const over = await sell({ lines: [line({ quantity: "7" })], payments: [{ cashAccountId: kasa, amount: "210" }] });
      expect(over.statusCode).toBe(200);
      expect([await stock(), await cash(kasa)]).toEqual([-1, 280]);
      expect((await call("POST", `/api/invoices/${over.json().id}/cancel`)).statusCode).toBe(200);
      expect([await stock(), await cash(kasa)]).toEqual([6, 70]);
      const results = await Promise.all([1, 2, 3].map(() => sell()));
      expect(results.map((r) => r.statusCode)).toEqual([200, 200, 200]);
      expect(new Set(results.map((r) => r.json().number)).size).toBe(3);
      expect([await stock(), await cash(kasa)]).toEqual([0, 250]);
    });

    it("iptal stok, kasa ve cariyi birlikte geri alır; tahsilat tek başına silinemez", async () => {
      const today = (await call("GET", "/api/quick-sales/today")).json();
      expect(today).toMatchObject({ count: 5, total: "294.00", credit: "24.00", payments: [{ name: "Satış Kasası", total: "250.00" }, { name: "Satış POS", total: "20.00" }] });
      const id = today.sales[0].id;
      const entry = (await call("GET", `/api/cash-transactions?cashAccount=${kasa}`)).json().lines[0];
      expect(entry.invoiceId).toBe(id);
      expect((await call("DELETE", `/api/cash-transactions/${entry.id}`)).statusCode).toBe(400);
      const invoice = (await call("GET", `/api/invoices/${id}`)).json();
      expect(invoice).toMatchObject({ quickSale: true, payments: [{ amount: "60.00" }] });
      const edit = await call("PUT", `/api/invoices/${id}`, {
        type: "SATIS", number: "", accountId: customer, warehouseId: warehouse, date: invoice.date, dueDate: "", currencyCode: "TRY",
        exchangeRate: "", vatIncluded: true, notes: "", lines: [line()],
      });
      expect(edit.statusCode).toBe(400);
      expect((await call("POST", `/api/invoices/${id}/cancel`)).statusCode).toBe(200);
      expect([await stock(), await cash(kasa)]).toEqual([2, 190]);
      expect((await call("GET", "/api/quick-sales/today")).json()).toMatchObject({ count: 4, total: "234.00", sales: [{ id, cancelled: true }, {}, {}, {}, {}, {}] });
      // Kasadaki para harcandıysa iptal edilemez
      await call("POST", "/api/cash-transactions", {
        kind: "GIDER", cashAccountId: kasa, date: "2026-12-20", amount: "180", exchangeRate: "", toCashAccountId: null, accountId: null,
        accountCurrency: "", otherAmount: "", category: "Kira", documentNo: "", description: "",
      });
      expect((await call("POST", `/api/invoices/${today.sales[1].id}/cancel`)).statusCode).toBe(400);
      expect([await stock(), await cash(kasa)]).toEqual([2, 10]);
    });

    it("yetki ister", async () => {
      const can = cookieOf(await call("POST", "/api/auth/login", { username: "can", password: "can1234" }));
      expect((await call("GET", "/api/quick-sales/today", undefined, can)).statusCode).toBe(403);
      expect((await call("POST", "/api/quick-sales", {}, can)).statusCode).toBe(403);
    });

    it("cari seçerken bakiye gelir; cari görme yetkisi olmayana gelmez", async () => {
      const url = "/api/invoice-accounts?search=veresiye";
      expect((await call("GET", url)).json()).toMatchObject([{ id: customer, balances: [{ currencyCode: "TRY", balance: "24.00" }] }]);
      const roleId = (await call("POST", "/api/roles", { name: "Tezgâhtar", description: "", permissions: ["satis.hizli"] })).json().id;
      await call("POST", "/api/users", { fullName: "Tezgâhtar", username: "tezgah", password: "tezgah123", roleId, active: true });
      const seller = cookieOf(await call("POST", "/api/auth/login", { username: "tezgah", password: "tezgah123" }));
      expect((await call("GET", url, undefined, seller)).json()).toMatchObject([{ id: customer, balances: null }]);
    });
  });

  describe("raporlar", () => {
    const call = (method: "GET" | "POST", url: string, payload?: object, cookie = admin) =>
      app.inject({ method, url, headers: { cookie }, ...(payload ? { payload } : {}) });
    const report = async (name: string, from = "2031-01-01", to = "2031-01-31") =>
      (await call("GET", `/api/reports/${name}?from=${from}&to=${to}`)).json();
    let product = 0;
    let unpriced = 0;
    let account = 0;
    let warehouse = 0;
    let bank = 0;

    it("hazırlık: alış, satış, iade, iptal, gelir ve gider", async () => {
      warehouse = (await call("GET", "/api/warehouses")).json().find((w: { active: boolean }) => w.active).id;
      const card = async (name: string, purchasePrice: string) =>
        (
          await call("POST", "/api/products", {
            code: "", barcode: "", name, type: "URUN", category: "", unit: "ADET", vatRate: 20, purchasePrice, purchaseCurrency: "TRY",
            salePrice: "300", saleCurrency: "TRY", saleVatIncluded: false, minStock: "", notes: "", active: true,
          })
        ).json().id;
      product = await card("Rapor Ürünü", "999");
      unpriced = await card("Maliyetsiz Ürün", "");
      account = (
        await call("POST", "/api/accounts", {
          code: "", name: "Rapor Carisi", type: "HER_IKISI", contactName: "", taxOffice: "", taxNumber: "", address: "", district: "",
          city: "", phone: "", email: "", notes: "", currencyCode: "TRY", active: true,
        })
      ).json().id;
      bank = (await call("POST", "/api/cash-accounts", { name: "Rapor Bankası", type: "BANKA", currencyCode: "TRY", bankName: "", iban: "", active: true })).json().id;
      const invoice = async (type: string, date: string, quantity: string, unitPrice: string, x: object = {}) => {
        const res = await call("POST", "/api/invoices", {
          type, number: type === "SATIS" ? "" : `R-${date}`, accountId: account, warehouseId: warehouse, date, dueDate: "", currencyCode: "TRY",
          exchangeRate: "", vatIncluded: false, notes: "",
          lines: [{ productId: product, description: "Satır", quantity, unitPrice, discountRate: "", vatRate: 20, ...x }],
        });
        expect(res.statusCode).toBe(200);
        return res.json().id;
      };
      await invoice("ALIS", "2031-01-05", "10", "100");
      await invoice("ALIS", "2031-01-06", "10", "200");
      await invoice("SATIS", "2031-01-10", "4", "300");
      await invoice("SATIS_IADE", "2031-01-11", "1", "300");
      const cancelled = await invoice("SATIS", "2031-01-12", "5", "300");
      await call("POST", `/api/invoices/${cancelled}/cancel`);
      // Dönem dışı
      await invoice("SATIS", "2031-02-01", "1", "300");
      await invoice("ALIS", "2031-02-01", "10", "900");
      for (const [kind, amount, category] of [["GIDER", "100", "Kira"], ["GELIR", "30", "Faiz"]]) {
        const res = await call("POST", "/api/cash-transactions", {
          kind, cashAccountId: bank, date: "2031-01-15", amount, exchangeRate: "", toCashAccountId: null, accountId: null,
          accountCurrency: "", otherAmount: "", category, documentNo: "", description: "",
        });
        expect(res.statusCode).toBe(200);
      }
    });

    it("satış ve kâr ortalama maliyetle hesaplanır, iade düşülür", async () => {
      const r = await report("sales");
      expect(r.total).toEqual({ net: "900.00", cost: "450.00", profit: "450.00", margin: "50.0", vat: "180.00", invoiceCount: 1 });
      expect(r.products).toMatchObject([{ id: product, quantity: "3.000", costKnown: true, profit: "450.00" }]);
      expect(r.days.map((d: { date: string }) => d.date)).toEqual(["2031-01-11", "2031-01-10"]);
      expect((await call("GET", "/api/reports/sales?from=2031-02-01&to=2031-01-01")).statusCode).toBe(400);
    });

    it("KDV oranlara ayrılır; iadeler karşı tarafa yazılır", async () => {
      expect(await report("vat")).toEqual({
        rows: [{ rate: 20, salesNet: "1200.00", salesVat: "240.00", purchaseNet: "3300.00", purchaseVat: "660.00" }],
        total: { salesNet: "1200.00", salesVat: "240.00", purchaseNet: "3300.00", purchaseVat: "660.00" },
        difference: "-420.00",
      });
    });

    it("gelir-gider sonucu satış kârını da içerir", async () => {
      expect(await report("income")).toMatchObject({
        grossProfit: "450.00", income: "30.00", expense: "100.00", result: "380.00",
        categories: [{ kind: "GIDER", category: "Kira", count: 1 }, { kind: "GELIR", category: "Faiz" }],
      });
    });

    it("cari bakiye ve stok değeri seçilen günün sonuna göredir", async () => {
      const mine = async (to: string) => (await report("balances", to, to)).rows.find((r: { accountId: number }) => r.accountId === account);
      expect(await mine("2031-01-31")).toMatchObject({ balance: "-2520.00", lastDate: "2031-01-11" });
      expect(await mine("2031-01-01")).toBeUndefined();
      const stock = async (to: string) => await report("stock", to, to);
      const found = (r: { rows: { id: number }[] }) => r.rows.find((x) => x.id === product);
      expect(found(await stock("2031-01-31"))).toMatchObject({ quantity: "17.000", unitCost: "150.0000", value: "2550.00" });
      await call("POST", `/api/products/${unpriced}/movements`, {
        kind: "CIKIS", warehouseId: warehouse, toWarehouseId: null, date: "2031-01-20", quantity: "2", documentNo: "", description: "",
      });
      const before = await stock("2031-01-19");
      const after = await stock("2031-01-20");
      expect([after.total, after.negativeCount - before.negativeCount, after.unknownCount - before.unknownCount]).toEqual([before.total, 1, 1]);
    });

    it("yetki ister", async () => {
      const can = cookieOf(await call("POST", "/api/auth/login", { username: "can", password: "can1234" }));
      for (const name of ["sales", "vat", "income", "balances", "stock"]) {
        expect((await call("GET", `/api/reports/${name}?from=2031-01-01&to=2031-01-31`, undefined, can)).statusCode).toBe(403);
      }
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
    // Sayfa sayfa en eski kayda kadar gidilir.
    const rows: { id: number; action: string }[] = [];
    for (;;) {
      const url = `/api/audit${rows.length ? `?before=${rows.at(-1)!.id}` : ""}`;
      const page = (await app.inject({ method: "GET", url, headers: { cookie: admin } })).json();
      if (page.length === 0) break;
      rows.push(...page);
    }
    expect(new Set(rows.map((r) => r.id)).size).toBe(rows.length);
    const actions = rows.map((r) => r.action);
    expect(actions).toContain("kurulum");
    expect(actions).toContain("elle_kur");
  });
});
