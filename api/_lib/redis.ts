import { Redis } from "@upstash/redis";

// One lazily-created Upstash REST client per function instance. Accepts either
// naming scheme the Upstash/Vercel integration might inject:
//   - UPSTASH_REDIS_REST_URL / UPSTASH_REDIS_REST_TOKEN (Marketplace default), or
//   - KV_REST_API_URL / KV_REST_API_TOKEN (the "KV"-branded Redis connect flow).
// Pull locally with `vercel env pull` (the vars must exist in the environment
// vercel dev runs against — see CLAUDE.md).

function restUrl(): string | undefined {
  return process.env.UPSTASH_REDIS_REST_URL ?? process.env.KV_REST_API_URL;
}
function restToken(): string | undefined {
  return process.env.UPSTASH_REDIS_REST_TOKEN ?? process.env.KV_REST_API_TOKEN;
}

let client: Redis | null = null;

export function redis(): Redis {
  if (!client) {
    client = new Redis({ url: restUrl()!, token: restToken()! });
  }
  return client;
}

export function hasRedisEnv(): boolean {
  return Boolean(restUrl() && restToken());
}
