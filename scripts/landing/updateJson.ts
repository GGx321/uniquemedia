import { createPrivateKey, createPublicKey, sign, type KeyObject } from "node:crypto";
import { UPDATE_PUBLIC_KEY, readManifest, type UpdateManifest } from "../../src/node/update/manifest";

/**
 * The private key from the secret, refused unless it is the other half of the key the app carries: an update.json signed
 * with any other one would be ignored by every installed app, and nobody would notice. The messages never quote the value.
 */
export function loadSigningKey(pem: string | undefined, publicKey: string = UPDATE_PUBLIC_KEY): KeyObject {
  if (!pem) throw new Error("UPDATE_SIGNING_KEY is not set (add it as a repository secret).");
  let key: KeyObject;
  try {
    key = createPrivateKey(pem);
  } catch {
    throw new Error("UPDATE_SIGNING_KEY is not a private key in PEM form.");
  }
  if (createPublicKey(key).export({ type: "spki", format: "der" }).toString("base64") !== publicKey) {
    throw new Error("UPDATE_SIGNING_KEY does not belong to the public key in src/node/update/manifest.ts; nothing was changed.");
  }
  return key;
}

/** The text of update.json, read back the way the app reads it before anybody else can. */
export function signUpdate(manifest: UpdateManifest, key: KeyObject, publicKey: string = UPDATE_PUBLIC_KEY): string {
  const payload = Buffer.from(JSON.stringify(manifest));
  const text = JSON.stringify({ payload: payload.toString("base64"), signature: sign(null, payload, key).toString("base64") });
  readManifest(text, publicKey);
  return text;
}
