import { build } from "esbuild";
import { cp, mkdir, rm } from "node:fs/promises";

const out = "dist";
await rm(out, { recursive: true, force: true });
await mkdir(out, { recursive: true });

await build({
  entryPoints: ["background.js"],
  bundle: true,
  format: "iife",
  platform: "browser",
  target: "chrome120",
  outfile: out + "/background.js"
});

for (const file of ["manifest.json", "popup.html", "popup.js"]) {
  await cp(file, out + "/" + file);
}

await cp(
  "node_modules/libsodium-wrappers-sumo/dist/browsers-sumo/libsodium-sumo.js",
  out + "/libsodium-sumo.js"
);
await cp(
  "node_modules/libsodium-wrappers-sumo/dist/browsers-sumo/libsodium-sumo.wasm",
  out + "/libsodium-sumo.wasm"
);

console.log("Built extension into", out);
