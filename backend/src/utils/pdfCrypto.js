const crypto = require("crypto");

/**
 * Encrypt a PDF buffer with an ephemeral per-request AES-256-GCM key.
 * Output layout: [12-byte IV][ciphertext][16-byte GCM authTag]
 * Matches Web Crypto SubtleCrypto.decrypt('AES-GCM', ...) expectations.
 */
function encryptPdfBuffer(pdfBuffer) {
  const key = crypto.randomBytes(32);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);

  const encrypted = Buffer.concat([cipher.update(pdfBuffer), cipher.final()]);
  const authTag = cipher.getAuthTag();

  return {
    payload: Buffer.concat([iv, encrypted, authTag]),
    keyBase64: key.toString("base64"),
  };
}

/**
 * Read an S3/R2 stream, encrypt it, and write an uncacheable binary response.
 */
async function streamEncryptedPdf(res, s3Response) {
  if (!s3Response || !s3Response.Body) {
    throw new Error("Empty storage response");
  }

  const byteArray = await s3Response.Body.transformToByteArray();
  const pdfBuffer = Buffer.from(byteArray);
  const { payload, keyBase64 } = encryptPdfBuffer(pdfBuffer);

  res.setHeader("Content-Type", "application/octet-stream");
  res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate");
  res.setHeader("Pragma", "no-cache");
  res.setHeader("X-Stream-Key", keyBase64);
  res.setHeader("Content-Length", payload.length);

  return res.status(200).send(payload);
}

module.exports = {
  encryptPdfBuffer,
  streamEncryptedPdf,
};
