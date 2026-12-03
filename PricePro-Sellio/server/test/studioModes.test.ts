import "./env.js";
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { config, features } from "../src/config.js";
import { get, run } from "../src/db/index.js";
import { setLlmFetchForTests } from "../src/services/llm.js";
import { resetSettingsCache, saveSetting } from "../src/services/settings.js";
import { closeServer, fileForm, makePng, newUser, type Client } from "./helpers.js";

const openai = (obj: unknown) => new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(obj) } }] }), { status: 200, headers: { "content-type": "application/json" } });
const c = config as { OPENAI_API_KEY?: string };
after(async () => { c.OPENAI_API_KEY = undefined; features.llm = false; setLlmFetchForTests(null); await run("DELETE FROM platform_settings"); resetSettingsCache(); closeServer(); });

const JACKET = {
  productName: "Leather biker jacket", category: "Clothing", subcategory: "Jackets", productType: "jacket", colors: ["black"], materials: ["leather"],
  visibleDetails: ["silver zips", "belted waist"], audience: "women", season: "autumn", seasonConfidence: "high", notVisible: "the back",
  tryon: { wearable: true, slot: "outerwear", placement: "worn zipped over a plain top", outfit: "dark jeans and ankle boots", reason: "" },
};
const MUG = { ...JACKET, productName: "Ceramic mug", category: "Kitchen", productType: "mug", tryon: { wearable: false, slot: "other", placement: "", outfit: "", reason: "A mug is not worn." } };
const concept = (title: string, family: string, person = false) => ({
  title, summary: `${title} idea`, why: "fits", environment: `${title} set`, atmosphere: "calm", accessories: [], model: person ? { use: true, age: "adult", description: "a model" } : { use: false, age: "none" },
  lighting: "studio", camera: "eye level", composition: "centred", style: "studio", styleFamily: family, palette: "black and gold", effects: "", scenePrompt: `The product in the ${title} set.`,
});

async function upload(client: Client, name = "p.png") {
  const r = await client.req("POST", "/api/studio/uploads", undefined, { form: fileForm("file", makePng(400, 400), name, "image/png") });
  return r.data.upload.id as string;
}
async function settle(client: Client, id: string) {
  for (let i = 0; i < 80; i++) {
    const p = (await client.get(`/api/scenes/projects/${id}`)).data.project;
    if (p.items.every((x: { status: string }) => ["succeeded", "failed"].includes(x.status))) return p;
    await new Promise((ok) => setTimeout(ok, 50));
  }
  throw new Error("generations did not finish");
}

test("studio modes: Premium, Creative and Marketplace give different instructions, formats and decisions", async () => {
  const { setImageProviderForTests } = await import("../src/modules/studio/provider.js");
  const calls: { prompt: string; size: string }[] = [];
  setImageProviderForTests({ name: "test", model: "m", edit: async (r: { prompt: string; size: string }) => { calls.push(r); const [w, h] = r.size.split("x").map(Number); return makePng(w / 4, h / 4); } } as never);
  const systems: string[] = [];
  let product: Record<string, unknown> = JACKET;
  let person = true; // the AI's own choice in the mock
  let broken = false;
  setLlmFetchForTests((async (_u: string, init: { body: string }) => {
    const body = JSON.parse(init.body);
    systems.push(String(body.messages[0].content) + "\n" + (body.messages[1].content as { type: string; text?: string }[]).find((x) => x.type === "text")!.text);
    if (broken) return openai({ product, concepts: [{ title: "x" }] }); // unusable plan
    const n = Number(/Design (\d+) original/.exec(systems.at(-1)!)?.[1] ?? 1);
    return openai({ product, concepts: Array.from({ length: n }, (_, i) => ({
      ...concept(i === 0 ? "Velvet Noir" : `Scene ${i + 1}`, i % 2 ? "lifestyle" : "luxury", person),
      listingRole: i === 0 ? "main" : "lifestyle", colors: ["#111111", "#d4af37", "zz"],
      typography: { headline: "Yangi kolleksiya", font: "Playfair Display", placement: "bottom", color: "#ffffff" },
    })) });
  }) as never);
  c.OPENAI_API_KEY = "o-key"; features.llm = true;
  try {
    const { client, user } = await newUser();
    await run("UPDATE users SET plan = 'max' WHERE id = ?", user.id);
    const opts = (await client.get("/api/scenes/options")).data;
    assert.deepEqual(opts.modes, ["auto", "premium", "creative", "marketplace"]);
    assert.equal(opts.platforms.uzum.ratio, "3:4");

    // PREMIUM: luxury rules for the AI and the image, premium style families only; a wearable is tried on
    const pr = (await client.post("/api/scenes/projects", { uploadId: await upload(client), studioMode: "premium", generate: 1 })).data;
    assert.equal(pr.project.config.studioMode, "premium");
    assert.match(systems[0], /PREMIUM MODE/);
    assert.match(systems[0], /"tryon": \{"wearable"/, "the AI decides whether try-on is needed");
    assert.match(systems[0], /PRESENTATION: decide yourself/, "the AI decides how to present the product");
    const families = /Style families you may use now[^:]*: ([^.]+)\./.exec(systems[0])![1];
    assert.doesNotMatch(families, /futuristic|commercial|cozy|outdoor|lifestyle/);
    assert.equal(pr.project.config.concept.mode, "premium");
    assert.equal(pr.project.config.concept.model.use, true, "the jacket is shown worn");
    await settle(client, pr.project.id);
    assert.match(calls[0].prompt, /PREMIUM MODE — a luxury, high-end commercial photograph/);
    assert.match(calls[0].prompt, /VIRTUAL TRY-ON/);

    // CREATIVE: the creative director rules; switching the same project's mode makes a new concept
    const sw = await client.patch(`/api/scenes/projects/${pr.project.id}`, { studioMode: "creative" });
    assert.equal(sw.data.project.config.studioMode, "creative");
    const n = systems.length;
    await client.post(`/api/scenes/projects/${pr.project.id}/generate`, { count: 1, variety: "shots" });
    assert.equal(systems.length, n + 1, "a concept made for Premium is redesigned for Creative");
    assert.match(systems.at(-1)!, /CREATIVE MODE/);
    await settle(client, pr.project.id);
    assert.match(calls.at(-1)!.prompt, /CREATIVE MODE — an original, unexpected/);

    // the AI may also decide to show the jacket on its own: then no try-on rules
    person = false;
    await client.post(`/api/scenes/projects/${pr.project.id}/generate`, { count: 1 });
    await settle(client, pr.project.id);
    assert.doesNotMatch(calls.at(-1)!.prompt, /VIRTUAL TRY-ON/);
    person = true;
    // try-on can still be turned off through the API: the jacket alone
    await client.patch(`/api/scenes/projects/${pr.project.id}`, { tryon: "off" });
    await client.post(`/api/scenes/projects/${pr.project.id}/generate`, { count: 1 });
    await settle(client, pr.project.id);
    assert.doesNotMatch(calls.at(-1)!.prompt, /VIRTUAL TRY-ON/);
    assert.doesNotMatch(systems.at(-1)!, /VIRTUAL TRY-ON/);

    // MARKETPLACE (Uzum, 3:4): stage 1 — the AI designs 4 different listing images within the platform rules (one AI call)
    const aiBefore = (await client.get("/api/subscription")).data.usage.metrics.ai.used;
    const mk = (await client.post("/api/scenes/projects", { uploadId: await upload(client), studioMode: "marketplace", platform: "uzum", generate: 4 })).data.project;
    assert.match(systems.at(-1)!, /MARKETPLACE MODE for Uzum Market/);
    assert.match(systems.at(-1)!, /MAIN listing image/);
    assert.match(systems.at(-1)!, /"typography": \{"headline"/);
    assert.match(systems.at(-1)!, /Design 4 original advertising concepts/);
    assert.equal((await client.get("/api/subscription")).data.usage.metrics.ai.used, aiBefore + 1, "one AI call for the analysis and all 4 plans");
    assert.equal(mk.items.length, 4);
    assert.equal(mk.config.concept.mode, "marketplace");
    assert.equal(mk.config.concept.platform, "uzum");
    assert.equal(mk.concepts[0].listingRole, "main");
    assert.deepEqual(mk.concepts[0].colors, ["#111111", "#D4AF37"], "invalid colours are dropped");
    assert.deepEqual(mk.concepts[0].typography, { headline: "Yangi kolleksiya", font: "Playfair Display", placement: "bottom", color: "#FFFFFF", features: [] });
    let s = await settle(client, mk.id);
    // stage 2 — the image model gets the original photo and each plan
    const four = calls.slice(-4);
    const main = four.find((x) => /main listing image/.test(x.prompt))!;
    const life = four.filter((x) => x !== main);
    assert.ok(main, "the main image");
    assert.match(main.prompt, /perfectly even pure white background \(#FFFFFF\)/);
    assert.match(main.prompt, /filling about 85%/);
    assert.match(main.prompt, /cropped to 3:4/);
    assert.match(main.prompt, /space at the bottom for a headline/);
    assert.equal(life.length, 3);
    assert.ok(life.every((x) => /Design concept "Scene \d"/.test(x.prompt) && /The product in the Scene \d set/.test(x.prompt) && !/perfectly even/.test(x.prompt)), "the other images are the AI's own scenes");
    assert.equal(new Set(four.map((x) => /Design concept "([^"]+)"/.exec(x.prompt)?.[1])).size, 4, "four different plans");
    assert.match(main.prompt, /THE PRODUCT MUST STAY EXACTLY THE SAME/);
    assert.equal(main.size, "1024x1536");
    const dims = await get<{ width: number; height: number }>("SELECT width, height FROM uploads WHERE id = ?", s.items[0].resultUploadId);
    assert.ok(Math.abs(dims!.width / dims!.height - 3 / 4) < 0.01, `cut to 3:4 (${dims!.width}×${dims!.height})`);
    // more photos: new plans from the AI (fresh looks) — the project has its main image, so no second plain one
    const more = (await client.post(`/api/scenes/projects/${mk.id}/generate`, { count: 2, variety: "shots" })).data;
    s = await settle(client, mk.id);
    assert.equal((await client.get("/api/subscription")).data.usage.metrics.ai.used, aiBefore + 2);
    assert.match(systems.at(-1)!, /already has its MAIN image/);
    assert.match(systems.at(-1)!, /Design 2 original/, "marketplace: every photo is a new design, even when shots were asked for");
    assert.ok(more.concepts.every((x: { listingRole: string }) => x.listingRole !== "main"), "the AI's extra main is turned into a selling image");
    assert.ok(calls.slice(-2).every((x) => !/perfectly even/.test(x.prompt)), "no more plain white images");
    // an unusable AI plan: an error, nothing generated and nothing counted
    broken = true;
    const usedImages = (await client.get("/api/subscription")).data.usage.metrics.requests.used;
    const bad = await client.post(`/api/scenes/projects/${mk.id}/generate`, { count: 2 });
    assert.equal(bad.status, 502, JSON.stringify(bad.data));
    assert.match(bad.data.error.message, /no usable creative concept/);
    assert.equal((await client.get("/api/subscription")).data.usage.metrics.ai.used, aiBefore + 2);
    assert.equal((await client.get("/api/subscription")).data.usage.metrics.requests.used, usedImages);
    broken = false;
    // favourites
    const fav = await client.patch(`/api/scenes/items/${s.items[1].id}`, { favorite: true });
    assert.equal(fav.data.item.favorite, true);
    assert.equal((await client.get(`/api/scenes/projects/${mk.id}`)).data.project.items[1].favorite, true);

    // an administrator changes Amazon's rules: the new rules are used; a mug is shown alone
    await saveSetting("marketplaceSpecs", { amazon: { background: "#F2F2F2", fill: 70, shadow: "none" } }, null);
    product = MUG;
    const am = (await client.post("/api/scenes/projects", { uploadId: await upload(client, "mug.png"), studioMode: "marketplace", platform: "amazon", generate: 1 })).data.project;
    await settle(client, am.id);
    const a = calls.at(-1)!;
    assert.match(a.prompt, /off-white\) background \(#F2F2F2\)/);
    assert.match(a.prompt, /filling about 70%/);
    assert.match(a.prompt, /no shadow and no reflection/);
    assert.match(a.prompt, /main listing image/);
    assert.match(a.prompt, /The product alone: no person/);
    assert.equal(a.size, "1024x1024");
    assert.doesNotMatch(a.prompt, /cropped to/);
    assert.equal((await client.get("/api/scenes/options")).data.platforms.amazon.fill, 70);
    // the admin API: one platform can be changed, wrong values are refused, a normal user cannot
    const { config: cfgAll } = await import("../src/config.js");
    (cfgAll as unknown as { SUPER_ADMIN_EMAILS: string[] }).SUPER_ADMIN_EMAILS = [user.email.toLowerCase()];
    try {
      const ok = await client.req("PUT", "/api/admin/settings", { marketplaceSpecs: { uzum: { fill: 75, ratio: "4:5" } }, password: "secret123" });
      assert.equal(ok.status, 200, JSON.stringify(ok.data));
      assert.equal((await client.get("/api/scenes/options")).data.platforms.uzum.fill, 75);
      assert.equal((await client.get("/api/admin/settings")).data.marketplaceDefaults.uzum.fill, 85);
      assert.equal((await client.req("PUT", "/api/admin/settings", { marketplaceSpecs: { uzum: { fill: 120 } }, password: "secret123" })).status, 400);
      assert.equal((await client.req("PUT", "/api/admin/settings", { marketplaceSpecs: { uzum: { background: "white" } }, password: "secret123" })).status, 400);
    } finally { (cfgAll as unknown as { SUPER_ADMIN_EMAILS: string[] }).SUPER_ADMIN_EMAILS = []; }
    const other = await newUser();
    assert.equal((await other.client.req("PUT", "/api/admin/settings", { marketplaceSpecs: {}, password: "secret123" })).status, 403);
  } finally {
    setImageProviderForTests(null);
  }
});
