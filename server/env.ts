/**
 * Loaded first. Reads .env locally, and treats blank values as "not set": on Cloud Run every
 * referenced secret must exist, so a feature without a key gets a one-space placeholder secret.
 */
import "dotenv/config";

for (const [k, v] of Object.entries(process.env)) if (typeof v === "string" && v.trim() === "") delete process.env[k];
