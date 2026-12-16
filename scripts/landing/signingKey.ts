/**
 * The private key, taken out of the environment at once. upload.ts imports this before anything else: modules run in the
 * order they are imported, so the Blob library and all it brings along start without it. (Not a wall: they share a
 * process. It keeps the key from code that looks through the environment.)
 */
export const signingKeyPem: string | undefined = process.env.UPDATE_SIGNING_KEY;
delete process.env.UPDATE_SIGNING_KEY;
