import type { FastifyInstance } from "fastify";
import { z } from "zod";

/** Kullanıcıya gösterilecek Türkçe hata mesajı taşıyan hata. */
export class AppError extends Error {
  constructor(
    public statusCode: number,
    message: string,
    public fields?: Record<string, string>,
  ) {
    super(message);
  }
}

export function parse<T extends z.ZodType>(schema: T, data: unknown): z.infer<T> {
  const result = schema.safeParse(data);
  if (result.success) return result.data;
  const fields: Record<string, string> = {};
  for (const issue of result.error.issues) {
    const key = issue.path.join(".");
    fields[key] ??= issue.message;
  }
  throw new AppError(400, "Lütfen işaretli alanları düzeltin", fields);
}

export function registerErrorHandler(app: FastifyInstance) {
  app.setErrorHandler((err, req, reply) => {
    if (err instanceof AppError) {
      return reply.status(err.statusCode).send({ error: err.message, fields: err.fields });
    }
    // Drizzle, veritabanı hatasını sarmalar; asıl hata kodu "cause" içindedir.
    const pgCode =
      (err as { cause?: { code?: string } }).cause?.code ?? (err as { code?: string }).code;
    if (pgCode === "23505") {
      return reply.status(409).send({ error: "Bu kayıt zaten var (aynı ad/kod kullanılmış)" });
    }
    if (pgCode === "23503") {
      return reply.status(409).send({ error: "Bu kayıt başka kayıtlarda kullanılıyor ya da bağlı olduğu kayıt silinmiş" });
    }
    const status = (err as { statusCode?: number }).statusCode;
    if (status && status < 500) {
      return reply.status(status).send({ error: "İstek geçersiz" });
    }
    req.log.error(err);
    return reply.status(500).send({ error: "Beklenmeyen bir hata oluştu" });
  });
}
