import "./env.js";
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { allowedFamilies, fit, pickDirection, styleBrief, type UsedStyle } from "../src/services/styleEngine.js";
import { closeServer, fileForm, makePng, newUser } from "./helpers.js";

after(() => closeServer());

test("style engine: families suit the category, recent looks are avoided", () => {
  assert.ok(fit("luxury", "Beauty perfume") > fit("futuristic", "Beauty perfume"));
  assert.ok(fit("fashion", "Fashion & Apparel jacket") > fit("cozy", "Fashion & Apparel jacket"));
  const recent: UsedStyle[] = [{ family: "luxury", camera: "low angle looking up, 35 mm" }, { family: "cinematic" }];
  const allowed = allowedFamilies("perfume", recent);
  assert.ok(!allowed.includes("luxury") && !allowed.includes("cinematic"), "recently used families are left out");
  // many directions in a row never repeat the previous family or camera
  const history: UsedStyle[] = [];
  for (let i = 0; i < 20; i++) {
    const d = pickDirection("Electronics headphones", history);
    if (history[0]) {
      assert.notEqual(d.family, history[0].family);
      assert.notEqual(d.camera, history[0].camera);
      assert.notEqual(d.palette, history[0].palette);
    }
    history.unshift(d);
  }
  assert.ok(new Set(history.map((h) => h.family)).size >= 4, "several different families are used");
  const brief = styleBrief("kids T-shirt", [{ family: "lifestyle", environment: "sunny park", pose: "running" }], 2);
  assert.match(brief, /each of the 2 concepts must use a different family/);
  assert.match(brief, /sunny park/);
  assert.doesNotMatch(brief.split("\n")[0], /lifestyle = /, "the recent family is not offered");
});

test("AI advertisement: every image with the AI-chosen style gets a fresh direction", async () => {
  const { setImageProviderForTests } = await import("../src/modules/studio/provider.js");
  const prompts: string[] = [];
  setImageProviderForTests({ name: "test", model: "m", edit: async (r: { prompt: string }) => { prompts.push(r.prompt); return makePng(64, 64); } } as never);
  try {
    const { client } = await newUser();
    const up = await client.req("POST", "/api/studio/uploads", undefined, { form: fileForm("file", makePng(300, 300), "atir.png", "image/png") });
    const uploadId = up.data.upload.id;
    const families: string[] = [];
    for (let i = 0; i < 3; i++) {
      const g = await client.post("/api/studio/generations", { uploadId, category: "Beauty & Cosmetics", productName: "Atir" });
      assert.equal(g.status, 202, JSON.stringify(g.data));
      for (let k = 0; k < 40 && prompts.length < i + 1; k++) await new Promise((ok) => setTimeout(ok, 25));
      families.push(/must look like its own advertising campaign: ([^—]+)—/.exec(prompts[i])?.[1].trim() ?? "");
      assert.match(prompts[i], /Keep the product exactly as it is/);
      assert.match(prompts[i], /add nothing irrelevant/);
    }
    assert.equal(new Set(families).size, 3, `three different looks: ${families.join(" / ")}`);
    // a style the user chose is kept as it is
    await client.post("/api/studio/generations", { uploadId, category: "Beauty & Cosmetics", style: "minimal_studio", background: "studio_white" });
    for (let k = 0; k < 40 && prompts.length < 4; k++) await new Promise((ok) => setTimeout(ok, 25));
    assert.match(prompts[3], /Style: minimal studio product photography/);
    assert.doesNotMatch(prompts[3], /Creative direction/);
  } finally {
    setImageProviderForTests(null);
  }
});
