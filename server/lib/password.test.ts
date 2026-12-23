import { describe, expect, it } from "vitest";
import { hashPassword, verifyPassword } from "./password.ts";

describe("şifre", () => {
  it("doğru şifreyi kabul eder, yanlışını reddeder", async () => {
    const hash = await hashPassword("Gizli123ş");
    expect(hash.startsWith("scrypt$")).toBe(true);
    expect(await verifyPassword("Gizli123ş", hash)).toBe(true);
    expect(await verifyPassword("gizli123ş", hash)).toBe(false);
    expect(await verifyPassword("x", "bozuk")).toBe(false);
  });
});
