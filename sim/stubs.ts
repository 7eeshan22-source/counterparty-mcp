/**
 * Bun preload for running the app's pure modules without node_modules (the owner has not
 * approved installing dependencies). Only `jose` is reachable from the money path
 * (paywall -> x402 -> cdp-auth); it is only used when CDP API keys are set, which the
 * simulator never does, so the stub throws if it is ever called.
 */
import { plugin } from "bun";

const unavailable = () => {
  throw new Error("stubbed dependency called (not installed in the simulator)");
};

plugin({
  name: "offline-stubs",
  setup(build) {
    build.module("jose", () => ({
      loader: "object",
      exports: { SignJWT: unavailable, importJWK: unavailable, importPKCS8: unavailable },
    }));
  },
});
