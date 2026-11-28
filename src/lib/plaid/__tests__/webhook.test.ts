import { generateKeyPairSync, createHash, sign } from "node:crypto";
import { expect, it, vi } from "vitest";
import { verifiedCallback } from "../webhook";
const keys = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
const key = {
  ...keys.publicKey.export({ format: "jwk" }),
  kid: "fixture",
  alg: "ES256",
  expired_at: null,
};
const raw = JSON.stringify({ webhook_type: "ITEM", webhook_code: "ERROR" });
const now = Date.now();
function signed(age: number) {
  const parts = [
    { alg: "ES256", kid: "fixture" },
    {
      iat: Math.floor(now / 1000) - age,
      request_body_sha256: createHash("sha256").update(raw).digest("hex"),
    },
  ]
    .map((x) => Buffer.from(JSON.stringify(x)).toString("base64url"))
    .join(".");
  return (
    parts +
    "." +
    sign("sha256", Buffer.from(parts), {
      key: keys.privateKey,
      dsaEncoding: "ieee-p1363",
    }).toString("base64url")
  );
}
it("authenticates a fresh official-key callback and binds the exact request body", async () => {
  const call = vi.fn().mockResolvedValue({ key });
  const jwt = signed(1);
  expect(await verifiedCallback(raw, jwt, call, now)).toBe(true);
  expect(await verifiedCallback(raw + " ", jwt, call, now)).toBe(false);
  expect(await verifiedCallback(raw, signed(301), call, now)).toBe(false);
  expect(await verifiedCallback(raw, signed(-120), call, now)).toBe(false);
  expect(
    await verifiedCallback(
      raw,
      jwt,
      vi.fn().mockResolvedValue({ key: { ...key, expired_at: 1 } }),
      now,
    ),
  ).toBe(false);
});
