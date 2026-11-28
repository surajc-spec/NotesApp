const crypto = require("crypto");
const mongoose = require("mongoose");
const config = require("../config/config");

function getUrlKey() {
  const secret = process.env.URL_ENCRYPTION_SECRET || config.JWT_SECRET || process.env.JWT_SECRET;
  if (!secret) {
    throw new Error("URL encryption secret is not configured");
  }
  return crypto.createHash("sha256").update(String(secret)).digest();
}

/**
 * Encrypt a MongoDB ObjectId into a URL-safe AES-256-GCM token.
 */
function encryptId(id) {
  const raw = String(id);
  const key = getUrlKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);

  const encrypted = Buffer.concat([cipher.update(raw, "utf8"), cipher.final()]);
  const authTag = cipher.getAuthTag();

  return Buffer.concat([iv, encrypted, authTag]).toString("base64url");
}

/**
 * Decrypt a URL-safe token back into a validated MongoDB ObjectId string.
 * Returns null if tampered, invalid, or if a raw ObjectId was passed directly.
 */
function decryptId(token) {
  if (typeof token !== "string" || token.length < 30) {
    return null;
  }

  try {
    const buf = Buffer.from(token, "base64url");
    if (buf.length <= 28) return null;

    const iv = buf.subarray(0, 12);
    const authTag = buf.subarray(buf.length - 16);
    const ciphertext = buf.subarray(12, buf.length - 16);

    const key = getUrlKey();
    const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
    decipher.setAuthTag(authTag);

    const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8");
    if (!mongoose.Types.ObjectId.isValid(decrypted)) {
      return null;
    }
    return decrypted;
  } catch {
    return null;
  }
}

/**
 * Escape special regular expression characters to prevent regex injection / ReDoS.
 */
function escapeRegex(value) {
  if (typeof value !== "string") return "";
  return value.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Return a plain object copy of a document with its MongoDB _id encrypted.
 */
function serializeWithEncryptedId(doc) {
  if (!doc) return doc;
  const plain = typeof doc.toObject === "function" ? doc.toObject() : { ...doc };
  if (plain._id) {
    plain._id = encryptId(plain._id);
  }
  return plain;
}

module.exports = {
  encryptId,
  decryptId,
  escapeRegex,
  serializeWithEncryptedId,
};
