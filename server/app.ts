import cookie from "@fastify/cookie";
import fastifyStatic from "@fastify/static";
import Fastify from "fastify";
import { existsSync } from "node:fs";
import path from "node:path";
import { ROOT_DIR } from "./config.ts";
import type { Db } from "./db/client.ts";
import { registerAuth } from "./lib/auth.ts";
import { registerErrorHandler } from "./lib/errors.ts";
import { accountRoutes } from "./routes/accounts.ts";
import { adminRoutes } from "./routes/admin.ts";
import { authRoutes } from "./routes/auth.ts";
import { cashRoutes } from "./routes/cash.ts";
import { chequeRoutes } from "./routes/cheques.ts";
import { invoiceRoutes } from "./routes/invoices.ts";
import { quickSaleRoutes } from "./routes/quickSales.ts";
import { reportRoutes } from "./routes/reports.ts";
import { productRoutes } from "./routes/products.ts";
import { rateRoutes } from "./routes/rates.ts";

export async function buildApp(db: Db, opts: { logger?: boolean } = {}) {
  const app = Fastify({ logger: opts.logger ?? false, bodyLimit: 2 * 1024 * 1024 });
  await app.register(cookie);
  registerErrorHandler(app);
  registerAuth(app, db);

  // Durum değiştiren isteklerde yalnızca JSON kabul edilir (başka sitelerden form ile istek atılmasını engeller).
  app.addHook("preHandler", async (req, reply) => {
    if (["POST", "PUT", "PATCH", "DELETE"].includes(req.method) && req.body !== undefined) {
      if (!String(req.headers["content-type"] ?? "").startsWith("application/json")) {
        return reply.status(415).send({ error: "Geçersiz istek türü" });
      }
    }
  });

  authRoutes(app, db);
  adminRoutes(app, db);
  rateRoutes(app, db);
  accountRoutes(app, db);
  productRoutes(app, db);
  invoiceRoutes(app, db);
  quickSaleRoutes(app, db);
  reportRoutes(app, db);
  cashRoutes(app, db);
  chequeRoutes(app, db);

  app.all("/api/*", async (_req, reply) => reply.status(404).send({ error: "Bulunamadı" }));

  // Derlenmiş ekranlar varsa sun (kurulu program); geliştirmede Vite sunar.
  const webDir = path.join(ROOT_DIR, "dist", "web");
  if (existsSync(webDir)) {
    // wildcard açık: dosyalar her istekte diskten bulunur, program çalışırken ekranlar yeniden derlense de sorun olmaz.
    await app.register(fastifyStatic, { root: webDir });
    app.setNotFoundHandler((req, reply) => {
      // Sayfa adresleri (/kurlar vb.) ekranı açar; eksik dosya istekleri ise gerçekten 404 döner.
      const isPage = req.method === "GET" && !req.url.startsWith("/api/") && !req.url.startsWith("/assets/");
      if (isPage) return reply.sendFile("index.html");
      return reply.status(404).send({ error: "Bulunamadı" });
    });
  }

  return app;
}
