import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { GOOGLE_PLAY_ANDROID_URL, INSTALADORES } from "../../config/downloads";

test("Android mobile links to the official Play listing without APK metadata", () => {
  assert.equal(GOOGLE_PLAY_ANDROID_URL, "https://play.google.com/store/apps/details?id=com.obaflix");
  assert.deepEqual(INSTALADORES.android, { url: GOOGLE_PLAY_ANDROID_URL, versao: "Google Play", tamanho: "" });
  const result = execFileSync(process.execPath, ["--import", "tsx", "-e", "console.log(JSON.stringify(require('./src/config/downloads.ts').INSTALADORES.android))"], {
    cwd: process.cwd(),
    env: { ...process.env, NEXT_PUBLIC_DOWNLOAD_ANDROID: "https://example.invalid/old.apk", NEXT_PUBLIC_DOWNLOAD_ANDROID_VERSAO: "old", NEXT_PUBLIC_DOWNLOAD_ANDROID_TAMANHO: "99 MB" },
    encoding: "utf8",
  });
  assert.deepEqual(JSON.parse(result), INSTALADORES.android);
});
