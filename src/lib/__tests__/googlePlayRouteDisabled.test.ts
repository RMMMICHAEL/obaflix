import { test } from "node:test";
import assert from "node:assert/strict";
import { NextRequest } from "next/server";
import { GET, POST } from "../../app/api/billing/play/route";

test("mounted route is fail-closed before homologation and credentials", async () => {
  const keys = ["OBAFLIX_PLAY_CHECKOUT_ENABLED", "OBAFLIX_PLAY_RELEASE_HOMOLOGATED", "VERCEL_ENV", "OBAFLIX_PLAY_ACCOUNT_SECRET", "OBAFLIX_PLAY_SERVICE_EMAIL", "OBAFLIX_PLAY_SERVICE_PRIVATE_KEY"] as const;
  const old = keys.map(k => process.env[k]);
  try {
    for (const key of keys) delete process.env[key];
    const req = new NextRequest("https://obaflix.vercel.app/api/billing/play", { method: "GET" });
    for (const state of [{}, { OBAFLIX_PLAY_CHECKOUT_ENABLED: "true" }, { OBAFLIX_PLAY_CHECKOUT_ENABLED: "true", OBAFLIX_PLAY_RELEASE_HOMOLOGATED: "true", VERCEL_ENV: "preview" }, { OBAFLIX_PLAY_CHECKOUT_ENABLED: "true", OBAFLIX_PLAY_RELEASE_HOMOLOGATED: "true", VERCEL_ENV: "production" }]) {
      Object.assign(process.env, state);
      const res = await GET(req);
      assert.equal(res.status, 503);
      assert.deepEqual(await res.json(), { status: "unavailable" });
    }
    assert.equal((await POST(new NextRequest(req.url, { method: "POST", body: "{}" }))).status, 503);
  } finally {
    keys.forEach((key, i) => { const value = old[i]; if (value === undefined) delete process.env[key]; else process.env[key] = value; });
  }
});
