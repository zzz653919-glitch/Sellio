import "./env.js";
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { config, features } from "../src/config.js";
import { run } from "../src/db/index.js";
import { setLlmFetchForTests } from "../src/services/llm.js";
import { resetSettingsCache } from "../src/services/settings.js";
import { closeServer, fileForm, makePng, newUser, type Client } from "./helpers.js";

const openai = (obj: unknown) => new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(obj) } }] }), { status: 200, headers: { "content-type": "application/json" } });
const c = config as { OPENAI_API_KEY?: string };
after(async () => { c.OPENAI_API_KEY = undefined; features.llm = false; setLlmFetchForTests(null); await run("DELETE FROM platform_settings"); resetSettingsCache(); closeServer(); });

const PERFUME = {
  productName: "Perfume bottle", category: "Beauty", productType: "eau de parfum", colors: ["amber", "gold"], materials: ["glass"],
  visibleDetails: ["gold cap", "engraved label"], audience: "women", season: "all", seasonConfidence: "high", notVisible: "the back label",
  tryon: { wearable: false, slot: "other", placement: "", outfit: "", reason: "Perfume is not worn.", onModel: true },
};
const JACKET = {
  ...PERFUME, productName: "Denim jacket", category: "Clothing", productType: "jacket", colors: ["blue"], materials: ["denim"], notVisible: "",
  tryon: { wearable: true, slot: "outerwear", placement: "worn open over a white tee", outfit: "black jeans", reason: "", onModel: true },
};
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

test("universal studio: one workflow — the AI decides people, scenes and cards for any product", async () => {
  const { setImageProviderForTests } = await import("../src/modules/studio/provider.js");
  const calls: { prompt: string; size: string }[] = [];
  setImageProviderForTests({ name: "test", model: "m", edit: async (r: { prompt: string; size: string }) => { calls.push(r); const [w, h] = r.size.split("x").map(Number); return makePng(w / 4, h / 4); } } as never);
  const systems: string[] = [];
  let product: Record<string, unknown> = PERFUME;
  // the AI's own plan in the mock: main hero, a person holding (perfume) or wearing (jacket), a detail, a feature image
  setLlmFetchForTests((async (_u: string, init: { body: string }) => {
    const body = JSON.parse(init.body);
    systems.push(String(body.messages[0].content) + "\n" + (body.messages[1].content as { type: string; text?: string }[]).find((x) => x.type === "text")!.text);
    const n = Number(/Design (\d+) original/.exec(systems.at(-1)!)?.[1] ?? 1);
    const worn = product === JACKET;
    return openai({ product, concepts: Array.from({ length: n }, (_, i) => ({
      title: `Plan ${i + 1}`, summary: `Plan ${i + 1} idea`, why: "fits", environment: `Set ${i + 1}`, atmosphere: "warm", accessories: ["silk"],
      model: i === 1 ? { use: true, age: "adult", description: "a woman in her thirties", pose: "relaxed", interaction: worn ? "wearing" : "holding" }
        : i === 3 ? { use: true, age: "adult", description: "a man", interaction: "wearing" } : { use: false, age: "none" },
      lighting: "soft window light", camera: "50 mm", composition: "rule of thirds", style: "editorial", styleFamily: "editorial", palette: "warm amber",
      colors: ["#F4E1C1", "#8A5A2B"], productPosition: "centre, large", scenePrompt: `The product in set ${i + 1}.`,
      listingRole: ["main", "lifestyle", "detail", "feature"][i % 4],
      typography: { headline: "Yangi hid", font: "Playfair Display", placement: "top", color: "#222222", features: ["Oltin qopqoq", "Shisha flakon", "50 ml", "too many"] },
    })) });
  }) as never);
  c.OPENAI_API_KEY = "o-key"; features.llm = true;
  try {
    const { client, user } = await newUser();
    await run("UPDATE users SET plan = 'max' WHERE id = ?", user.id);
    const opts = (await client.get("/api/scenes/options")).data;
    assert.ok(opts.modes.includes("auto"));
    assert.equal(opts.platforms.universal.ratio, "4:5", "a choice without a marketplace");
    assert.equal(opts.platforms.amazon.plainMain, true);
    assert.equal(opts.platforms.uzum.plainMain, false);

    // PERFUME on Uzum: upload → one AI call designs the analysis and 4 plans → 4 images
    const aiBefore = (await client.get("/api/subscription")).data.usage.metrics.ai.used;
    const pf = (await client.post("/api/scenes/projects", { uploadId: await upload(client), studioMode: "auto", platform: "uzum", generate: 4 })).data.project;
    const sys = systems.at(-1)!;
    assert.match(sys, /UNIVERSAL PRODUCT STUDIO for Uzum Market/);
    assert.match(sys, /Do not give every product the same plain white background/);
    assert.match(sys, /"interaction": "wearing\|holding\|using\|presenting\|none"/);
    assert.match(sys, /"features": \[/);
    assert.doesNotMatch(sys, /MARKETPLACE MODE|PREMIUM MODE|CREATIVE MODE/);
    assert.equal((await client.get("/api/subscription")).data.usage.metrics.ai.used, aiBefore + 1, "one AI call");
    assert.equal(pf.config.studioMode, "auto");
    assert.equal(pf.items.length, 4);
    assert.deepEqual(pf.concepts[0].typography.features, ["Oltin qopqoq", "Shisha flakon", "50 ml"], "at most 3 highlights");
    assert.equal(pf.concepts[1].model.interaction, "holding");
    await settle(client, pf.id);
    const four = calls.slice(-4);
    const byPlan = (n: number) => four.find((x) => x.prompt.includes(`"Plan ${n}"`))!;
    // main: designed background (Uzum does not require a plain one), the product large
    assert.doesNotMatch(byPlan(1).prompt, /perfectly even/);
    assert.match(byPlan(1).prompt, /The main card image: an uncluttered composition/);
    assert.match(byPlan(1).prompt, /The product in set 1/);
    assert.match(byPlan(1).prompt, /space at the top for a headline and feature highlights/);
    assert.match(byPlan(1).prompt, /The reference does not show: the back label/);
    // a person holding the perfume, the hands never covering it
    assert.match(byPlan(2).prompt, /naturally holding or carrying the product/);
    assert.match(byPlan(2).prompt, /never copy any person from the reference photo/);
    // the AI said "wearing" for a perfume: no person is forced into the image
    assert.doesNotMatch(byPlan(4).prompt, /Shown worn|Shown with a person/);
    assert.ok(four.every((x) => /THE PRODUCT MUST STAY EXACTLY THE SAME/.test(x.prompt)));
    assert.ok(four.every((x) => x.size === "1024x1536"), "3:4 is cut from a portrait image");
    // more images: no second main image
    await client.post(`/api/scenes/projects/${pf.id}/generate`, { count: 2, variety: "shots" });
    assert.match(systems.at(-1)!, /already has its main image/);
    assert.match(systems.at(-1)!, /Design 2 original/);
    await settle(client, pf.id);

    // JACKET without a marketplace: a model wears it (try-on rules), 4:5
    product = JACKET;
    const jk = (await client.post("/api/scenes/projects", { uploadId: await upload(client, "jacket.png"), studioMode: "auto", platform: "universal", generate: 2 })).data.project;
    await settle(client, jk.id);
    const worn = calls.slice(-2).find((x) => x.prompt.includes('"Plan 2"'))!;
    assert.match(worn.prompt, /Shown worn: an adult model/);
    assert.match(worn.prompt, /worn open over a white tee/);
    assert.match(worn.prompt, /cropped to 4:5/);

    // AMAZON requires a plain main image: the universal studio follows it
    const am = (await client.post("/api/scenes/projects", { uploadId: await upload(client, "a.png"), studioMode: "auto", platform: "amazon", generate: 1 })).data.project;
    await settle(client, am.id);
    assert.match(systems.at(-1)!, /the platform requires a clean pure white \(#FFFFFF\) background/);
    assert.match(calls.at(-1)!.prompt, /perfectly even pure white background/);
  } finally {
    setImageProviderForTests(null);
  }
});
