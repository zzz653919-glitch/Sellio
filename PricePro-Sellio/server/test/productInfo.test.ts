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

const SHIRT = {
  productName: "Linen shirt", category: "Clothing", productType: "shirt", colors: ["white"], materials: ["linen"], visibleDetails: ["wooden buttons"],
  audience: "men", season: "summer", seasonConfidence: "high", notVisible: "the back",
  tryon: { wearable: true, slot: "top", placement: "worn buttoned", outfit: "beige chinos", reason: "", onModel: true },
  info: {
    brand: "", description: "Yengil oq ko'ylak, yozgi kunlar uchun.",
    facts: [{ label: "Material", value: "Zig'ir (taxminan)", sure: false }, { label: "Rang", value: "Oq", sure: true }, { label: "", value: "x" }],
    benefits: [{ text: "Yengil va nafas oladi", icon: "wind" }, { text: "Yog'och tugmalar", icon: "not-an-icon" }],
    unknown: ["Narx", "O'lcham"],
  },
};
async function upload(client: Client) {
  const r = await client.req("POST", "/api/studio/uploads", undefined, { form: fileForm("file", makePng(400, 400), "p.png", "image/png") });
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

test("product information: AI facts with certainty, seller data wins, prices never invented", async () => {
  const { setImageProviderForTests } = await import("../src/modules/studio/provider.js");
  const calls: { prompt: string }[] = [];
  setImageProviderForTests({ name: "test", model: "m", edit: async (r: { prompt: string; size: string }) => { calls.push(r); const [w, h] = r.size.split("x").map(Number); return makePng(w / 4, h / 4); } } as never);
  const asked: string[] = [];
  setLlmFetchForTests((async (_u: string, init: { body: string }) => {
    const body = JSON.parse(init.body);
    asked.push(String(body.messages[0].content) + "\n" + (body.messages[1].content as { type: string; text?: string }[]).find((x) => x.type === "text")!.text);
    const n = Number(/Design (\d+) original/.exec(asked.at(-1)!)?.[1] ?? 1);
    return openai({ product: SHIRT, concepts: Array.from({ length: n }, (_, i) => ({
      title: `Plan ${i + 1}`, summary: "s", environment: "e", scenePrompt: "The product in a sunny courtyard.", model: { use: false, age: "none" },
      listingRole: i ? "lifestyle" : "main", cardInfo: ["price", "material", "nonsense", "price", "benefits"],
      typography: { headline: "Yozgi ko'ylak", font: "Inter", placement: "top", color: "#111111" },
    })) });
  }) as never);
  c.OPENAI_API_KEY = "o-key"; features.llm = true;
  try {
    const { client, user } = await newUser();
    await run("UPDATE users SET plan = 'max' WHERE id = ?", user.id);
    // invalid data is refused before anything is made
    assert.equal((await client.post("/api/scenes/projects", { uploadId: await upload(client), studioMode: "auto", details: { price: -5 } })).status, 400);

    const details = { name: "Zig'ir ko'ylak Bukhara", price: 250000, oldPrice: 300000, currency: "UZS", material: "100% zig'ir", size: "S–XXL", specs: [{ label: "Yoqa", value: "Klassik" }], brand: "" };
    const pr = (await client.post("/api/scenes/projects", { uploadId: await upload(client), studioMode: "auto", platform: "uzum", generate: 2, details })).data.project;
    const q = asked.at(-1)!;
    assert.match(q, /ACCURACY: never invent a price, discount, material/);
    assert.match(q, /"info": \{"brand"/);
    assert.match(q, /"cardInfo": \[/);
    assert.match(q, /Seller-provided product data \(authoritative[^)]*\): name: Zig'ir ko'ylak Bukhara; material: 100% zig'ir; size \/ dimensions: S–XXL; Yoqa: Klassik; price: 250000 UZS; previous price: 300000 UZS/);
    assert.match(q, /A price is available for the cards/);
    // the project keeps the seller's data (empty values dropped) and the AI's information, cleaned
    assert.deepEqual(pr.config.details, { name: "Zig'ir ko'ylak Bukhara", material: "100% zig'ir", size: "S–XXL", price: 250000, currency: "UZS", oldPrice: 300000, specs: [{ label: "Yoqa", value: "Klassik" }] });
    assert.equal(pr.product.info.description, "Yengil oq ko'ylak, yozgi kunlar uchun.");
    assert.deepEqual(pr.product.info.facts, [{ label: "Material", value: "Zig'ir (taxminan)", sure: false }, { label: "Rang", value: "Oq", sure: true }]);
    assert.deepEqual(pr.product.info.benefits.map((b: { icon: string }) => b.icon), ["wind", "check"], "unknown icons fall back");
    assert.deepEqual(pr.product.info.unknown, ["Narx", "O'lcham"]);
    assert.deepEqual(pr.concepts[0].cardInfo, ["price", "material", "benefits"], "known blocks, no repeats, at most 3");
    await settle(client, pr.id);
    assert.ok(calls.slice(-2).every((x) => /keep the bottom corners free of important product details/.test(x.prompt)), "room for the price and info panels");
    assert.ok(calls.slice(-2).every((x) => /Seller's product data \(true; keep the product consistent with it\): material: 100% zig'ir; size: S–XXL/.test(x.prompt)));

    // the seller corrects the data: a lower "previous price" is dropped, no price → no price on the cards
    const fixed = (await client.patch(`/api/scenes/projects/${pr.id}`, { details: { name: "Ko'ylak", price: 200000, oldPrice: 150000, currency: "USD", hidden: ["Material"] } })).data.project;
    assert.deepEqual(fixed.config.details, { name: "Ko'ylak", price: 200000, currency: "USD", hidden: ["Material"] });
    await client.post(`/api/scenes/projects/${pr.id}/generate`, { count: 1 });
    assert.match(asked.at(-1)!, /name: Ko'ylak; price: 200000 USD\b/);
    assert.doesNotMatch(asked.at(-1)!, /previous price/);
    assert.match(asked.at(-1)!, /marked these as wrong — do not use them: Material/);
    await settle(client, pr.id);
    await client.patch(`/api/scenes/projects/${pr.id}`, { details: { name: "Ko'ylak" } });
    await client.post(`/api/scenes/projects/${pr.id}/generate`, { count: 1 });
    assert.match(asked.at(-1)!, /No price is available: never use "price" in cardInfo/);
    await settle(client, pr.id);

    // the same product again: its saved data comes along with the reused concept
    const second = (await client.post("/api/scenes/projects", { uploadId: await upload(client), studioMode: "auto", generate: 0 })).data.project;
    assert.equal(second.config.details, undefined);
    const reused = (await client.post(`/api/scenes/projects/${second.id}/apply-from`, { projectId: pr.id })).data.project;
    assert.deepEqual(reused.config.details, { name: "Ko'ylak" });
  } finally {
    setImageProviderForTests(null);
  }
});

test("product information reaches the plan and the images: info next to the product, older analyses completed", async () => {
  const { setImageProviderForTests } = await import("../src/modules/studio/provider.js");
  const calls: { prompt: string }[] = [];
  setImageProviderForTests({ name: "test", model: "m", edit: async (r: { prompt: string; size: string }) => { calls.push(r); const [w, h] = r.size.split("x").map(Number); return makePng(w / 4, h / 4); } } as never);
  const asked: string[] = [];
  const { info, ...bare } = SHIRT;
  let mode: "top" | "none" | "late" = "top";
  setLlmFetchForTests((async (_u: string, init: { body: string }) => {
    const body = JSON.parse(init.body);
    asked.push(String(body.messages[0].content) + "\n" + (body.messages[1].content as { type: string; text?: string }[]).find((x) => x.type === "text")!.text);
    const concepts = [{ title: "P", summary: "s", environment: "e", scenePrompt: "The product.", model: { use: false, age: "none" }, listingRole: "main" }];
    if (mode === "top") return openai({ product: bare, info, concepts }); // the model put "info" beside "product"
    if (mode === "none") return openai({ product: bare, concepts }); // an analysis without information
    return openai({ productInfo: info, concepts }); // asked later for a known product
  }) as never);
  c.OPENAI_API_KEY = "o-key"; features.llm = true;
  try {
    const { client, user } = await newUser();
    await run("UPDATE users SET plan = 'max' WHERE id = ?", user.id);
    const a = (await client.post("/api/scenes/projects", { uploadId: await upload(client), studioMode: "auto", generate: 1 })).data.project;
    assert.equal(a.product.info.facts.length, 2, "kept although returned next to the product");
    await settle(client, a.id);
    assert.match(calls.at(-1)!.prompt, /Identified product facts \(keep the product consistent with them; draw no text\): Rang: Oq/);
    assert.doesNotMatch(calls.at(-1)!.prompt, /Zig'ir \(taxminan\)/, "guesses never reach the image prompt as facts");
    mode = "none";
    const b = (await client.post("/api/scenes/projects", { uploadId: await upload(client), studioMode: "auto", generate: 0 })).data.project;
    assert.equal(b.product.info, undefined);
    mode = "late";
    await client.post(`/api/scenes/projects/${b.id}/generate`, { count: 2 });
    assert.match(asked.at(-1)!, /"productInfo": \{"brand"/, "the missing information is asked for in the same call");
    const b2 = (await client.get(`/api/scenes/projects/${b.id}`)).data.project;
    assert.equal(b2.product.info.description, "Yengil oq ko'ylak, yozgi kunlar uchun.");
    await settle(client, b.id);
    // once it is there, it is not asked again
    await client.post(`/api/scenes/projects/${b.id}/generate`, { count: 1 });
    assert.doesNotMatch(asked.at(-1)!, /"productInfo":/);
    await settle(client, b.id);
  } finally {
    setImageProviderForTests(null);
  }
});
