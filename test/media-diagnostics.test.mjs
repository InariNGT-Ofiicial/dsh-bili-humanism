import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { Service, safeError } from "../lib/service.mjs";

test("media errors carry only allowlisted hints from a bounded stderr tail", async () => {
  for (const [text, hint] of [
    ["PermissionError: [WinError 5]", /access denied/],
    ["ModuleNotFoundError: av", /dependency/],
    ["RuntimeError: Decoded short side exceeds budget", /dimensions/],
    ["RuntimeError: Decoded pixels exceed budget", /dimensions/],
    ["RuntimeError: Decoded duration exceeds configured limit", /duration/],
    ["RuntimeError: No video stream", /video stream/],
    ["PermissionError:" + "x".repeat(6000), /^LOCAL_MEDIA_FAILED$/],
    ["unexpected", /^LOCAL_MEDIA_FAILED$/],
  ]) {
    const subject = {
      store: { root: process.cwd() },
      config: { pythonPath: process.execPath },
      spawn: (exe, args, options) => spawn(exe, args, options),
    };
    const suffix = text + " C:\\private\\video.mp4 SESSDATA=secret-marker";
    const script =
      "process.stderr.write('x'.repeat(200000));" +
      "process.stderr.write(" +
      JSON.stringify(suffix) +
      ");process.exitCode = 1";
    await assert.rejects(
      Service.prototype.runPython.call(subject, ["-e", script], { check() {} }),
      (error) => {
        const result = safeError(error);
        assert.equal(result.error, "LOCAL_MEDIA_FAILED");
        assert.match(result.message, hint);
        assert.doesNotMatch(
          JSON.stringify(result),
          /private|video\.mp4|SESSDATA|secret-marker/i,
        );
        return true;
      },
    );
  }
});
