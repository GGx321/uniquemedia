import { createHash, generateKeyPairSync, sign, type KeyObject } from "node:crypto";
import { STORE_ORIGIN, type UpdateAsset, type UpdateManifest } from "./manifest";

/** Throwaway keys and manifests for the update tests; the real private key is a
 *  repository secret and no test knows it. */
export function makeKeys(): { privateKey: KeyObject; publicKey: string } {
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  return { privateKey, publicKey: publicKey.export({ type: "spki", format: "der" }).toString("base64") };
}

export const sha512Of = (bytes: Uint8Array): string => createHash("sha512").update(bytes).digest("hex");

export function assetOf(name: string, bytes: Uint8Array): UpdateAsset {
  return { url: `${STORE_ORIGIN}/uniquemedia/${name}`, size: bytes.byteLength, sha512: sha512Of(bytes) };
}

export function manifestOf(version: string, bytes: Uint8Array = new Uint8Array([1, 2, 3])): UpdateManifest {
  return {
    version,
    publishedAt: "2026-12-16T11:53:38.863Z",
    mac: assetOf(`${version}/uniquemedia-${version}-arm64.dmg`, bytes),
    win: assetOf(`${version}/uniquemedia.Setup.${version}.exe`, bytes),
  };
}

/** update.json as the uploader writes it, over whatever payload the test wants. */
export function envelopeOf(payload: unknown, privateKey: KeyObject): string {
  const bytes = Buffer.from(typeof payload === "string" ? payload : JSON.stringify(payload));
  return JSON.stringify({ payload: bytes.toString("base64"), signature: sign(null, bytes, privateKey).toString("base64") });
}
