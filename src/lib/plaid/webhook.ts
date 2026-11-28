import {
  createHash,
  createPublicKey,
  timingSafeEqual,
  verify,
  type JsonWebKey,
} from "node:crypto";
import type { Call } from "./provider";

interface VerificationKey extends JsonWebKey {
  kid: string;
  alg: string;
  expired_at: number | null;
}
export async function verifiedCallback(
  raw: string,
  jwt: string,
  call: Call,
  now = Date.now(),
): Promise<boolean> {
  if (jwt.length > 4096) return false;
  const parts = jwt.split(".");
  if (
    parts.length !== 3 ||
    parts.some((s) => !s || !/^[A-Za-z0-9_-]+$/.test(s))
  )
    return false;
  let header, claims;
  try {
    header = JSON.parse(Buffer.from(parts[0], "base64url").toString());
    claims = JSON.parse(Buffer.from(parts[1], "base64url").toString());
  } catch {
    return false;
  }
  if (
    header?.alg !== "ES256" ||
    typeof header.kid !== "string" ||
    !/^[a-zA-Z0-9_-]{1,128}$/.test(header.kid)
  )
    return false;
  if (
    !Number.isInteger(claims?.iat) ||
    claims.iat > now / 1000 + 30 ||
    claims.iat < now / 1000 - 300 ||
    !/^[a-f0-9]{64}$/.test(claims.request_body_sha256)
  )
    return false;
  if (
    !timingSafeEqual(
      createHash("sha256").update(raw).digest(),
      Buffer.from(claims.request_body_sha256, "hex"),
    )
  )
    return false;
  const { key } = await call<{ key: VerificationKey }>(
    "/webhook_verification_key/get",
    { key_id: header.kid },
  );
  if (
    key.kid !== header.kid ||
    key.alg !== "ES256" ||
    key.kty !== "EC" ||
    key.crv !== "P-256" ||
    key.expired_at != null
  )
    return false;
  const publicKey = createPublicKey({ key, format: "jwk" });
  return verify(
    "sha256",
    Buffer.from(parts[0] + "." + parts[1]),
    { key: publicKey, dsaEncoding: "ieee-p1363" },
    Buffer.from(parts[2], "base64url"),
  );
}
