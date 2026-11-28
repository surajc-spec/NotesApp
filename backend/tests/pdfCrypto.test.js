const test = require("node:test");
const assert = require("node:assert/strict");
const { webcrypto } = require("node:crypto");

const { encryptPdfBuffer } = require("../src/utils/pdfCrypto");

test("encryptPdfBuffer obfuscates PDF bytes and round-trips with Web Crypto AES-GCM", async () => {
  const samplePdf = Buffer.from("%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF");
  const { payload, keyBase64 } = encryptPdfBuffer(samplePdf);

  // Encrypted payload must not expose raw PDF header
  assert.notEqual(payload.subarray(0, 4).toString("utf8"), "%PDF");
  assert.ok(payload.length > 12 + 16);

  // Decrypt using Web Crypto API (matches frontend PdfViewerPage.jsx)
  const keyBytes = Buffer.from(keyBase64, "base64");
  const cryptoKey = await webcrypto.subtle.importKey(
    "raw",
    keyBytes,
    { name: "AES-GCM" },
    false,
    ["decrypt"]
  );

  const iv = payload.subarray(0, 12);
  const ciphertext = payload.subarray(12);
  const decrypted = await webcrypto.subtle.decrypt(
    { name: "AES-GCM", iv },
    cryptoKey,
    ciphertext
  );

  assert.deepEqual(Buffer.from(decrypted), samplePdf);
});
