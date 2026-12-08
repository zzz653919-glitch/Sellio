import "./env.js";
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { config, features } from "../src/config.js";
import { run } from "../src/db/index.js";
import { setLlmFetchForTests } from "../src/services/llm.js";
import { cleanProduct, buildScenePrompt, cleanConcept } from "../src/modules/scenes/routes.js";
import { cleanSpecs, guardField, productDetails } from "../src/modules/scenes/productSpec.js";
import { closeServer, fileForm, makePng, newUser, type Client } from "./helpers.js";

const openai = (obj: unknown) => new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(obj) } }] }), { status: 200, headers: { "content-type": "application/json" } });
const c = config as { OPENAI_API_KEY?: string };
after(() => { c.OPENAI_API_KEY = undefined; features.llm = false; setLlmFetchForTests(null); closeServer(); });

// What a vision model may return for a winter jacket — including values a photo cannot support.
const INFO = {
  brand: "", description: "Qishki kurtka: qalin, kapyushonli, oldi molniya bilan yopiladi.",
  group: "clothing",
  specs: [
    { section: "general", key: "product_type", label: "Turi", value: "Qishki kurtka", evidence: "visible" },
    { section: "general", key: "main_color", label: "Rang", value: "To'q ko'k", evidence: "visible" },
    { section: "material", key: "fabric_type", label: "Mato turi", value: "Neylon", evidence: "inferred" },
    { section: "material", key: "composition", label: "Tarkibi", value: "100% poliester", evidence: "inferred" },
    { section: "material", key: "texture", label: "Yuzasi", value: "Silliq, yaltiroq", evidence: "visible" },
    { section: "internal", key: "insulation", label: "Ichki to'ldirgich", value: "Pat", evidence: "inferred" },
    { section: "internal", key: "inner_lining", label: "Astar", value: "", evidence: "inferred" },
    { section: "exterior", key: "closure", label: "Yopilishi", value: "Old molniya", evidence: "visible" },
    { section: "exterior", key: "pockets", label: "Cho'ntaklar", value: "2 ta yon cho'ntak", evidence: "visible" },
    { section: "exterior", key: "collar", label: "Yoqa", value: "Kapyushon", evidence: "visible" },
    { section: "dimensions", key: "length", label: "Uzunligi", value: "70 sm", evidence: "inferred" },
    { section: "dimensions", key: "available_sizes", label: "O'lchamlar", value: "M", evidence: "printed" },
    { section: "technical", key: "stretch", label: "Cho'ziluvchanligi", value: "Yo'q", evidence: "inferred" },
    { section: "pricing", key: "price", label: "Narx", value: "450 000", evidence: "visible" },
    { section: "extra", key: "warranty", label: "Kafolat", value: "1 yil", evidence: "inferred" },
    { section: "benefits", key: "intended_use", label: "Qo'llanilishi", value: "Sovuq kunlar uchun", evidence: "visible" },
    { section: "nonsense", key: "x", label: "X", value: "y", evidence: "visible" },
  ],
  cardFacts: ["closure", "pockets", "fabric_type", "composition", "texture"],
  benefits: [{ text: "Issiq kapyushon", icon: "shield" }],
  unknown: ["Narx"],
};

test("the analysis is guarded: nothing a photo cannot support survives as a fact", () => {
  const specs = cleanSpecs(INFO.specs);
  const by = (k: string) => specs.find((f) => f.key === k);
  assert.equal(by("x"), undefined, "unknown sections are dropped");
  assert.equal(by("price"), undefined, "the AI never sets a price");
  assert.deepEqual([by("composition")!.value, by("composition")!.source], ["", "unknown"], "composition % needs printed text");
  assert.deepEqual([by("insulation")!.value, by("insulation")!.source], ["", "unknown"], "hidden construction is never guessed");
  assert.equal(by("length")!.source, "unknown", "dimensions cannot be measured from a photo");
  assert.equal(by("available_sizes")!.value, "M", "a printed size label is kept");
  assert.equal(by("warranty")!.source, "unknown");
  assert.equal(by("fabric_type")!.value, "Neylon", "a material guess is kept…");
  assert.equal(by("fabric_type")!.evidence, "inferred", "…but marked as a guess");
  assert.equal(by("closure")!.source, "ai");
  assert.equal(guardField({ section: "technical", key: "battery_capacity", label: "Batareya", value: "5000 mAh", source: "ai", evidence: "printed" }).value, "5000 mAh", "printed figures are kept");
  assert.equal(guardField({ section: "technical", key: "battery_capacity", label: "Batareya", value: "5000 mAh", source: "ai", evidence: "visible" }).source, "unknown");
});

test("the merged view: seller data wins, guesses never reach the card, unknowns stay visible", () => {
  const product = cleanProduct({ productName: "Winter jacket", category: "Clothing", info: INFO });
  assert.equal(product.info!.group, "clothing");
  let v = productDetails(product, {}, "uz");
  const ids = v.sections.map((s) => s.id);
  assert.deepEqual(ids, ["general", "material", "internal", "exterior", "technical", "dimensions", "benefits", "extra"]);
  assert.ok(!ids.includes("pricing"));
  const card = v.cardFacts.map((f) => f.key);
  assert.ok(card.length >= 3 && card.length <= 6, card.join());
  assert.deepEqual(card.slice(0, 3), ["closure", "pockets", "texture"], "the AI's choice first, without the guessed fabric or composition");
  assert.ok(!v.cardFacts.some((f) => !f.sure));
  assert.equal(v.sections.find((s) => s.id === "internal")!.fields.every((f) => f.source === "unknown"), true);
  assert.equal(v.pricing.price, undefined);

  v = productDetails(product, {
    name: "Qishki kurtka Arctic", price: 450000, oldPrice: 600000, currency: "UZS", sku: "AR-01", availability: "in_stock",
    fields: [{ section: "material", key: "composition", label: "Tarkibi", value: "100% poliester (yorliqdan)" }, { section: "internal", key: "insulation", label: "Ichki to'ldirgich", value: "Sintepon 200 g" }],
    hidden: ["material:fabric_type"],
  }, "uz");
  assert.deepEqual([v.name.value, v.name.source], ["Qishki kurtka Arctic", "seller"]);
  assert.equal(v.pricing.discount, 25);
  assert.equal(v.pricing.sku, "AR-01");
  const mat = v.sections.find((s) => s.id === "material")!.fields;
  assert.equal(mat.find((f) => f.key === "composition")!.source, "seller");
  assert.equal(mat.find((f) => f.key === "fabric_type"), undefined, "a field the seller removed is gone");
  assert.equal(v.sections.find((s) => s.id === "internal")!.fields.find((f) => f.key === "insulation")!.value, "Sintepon 200 g");
  assert.ok(v.cardFacts.some((f) => f.source === "seller"), "the seller's data can go on the card");
});

test("a product analysed before the detailed analysis still gets a view", () => {
  const old = cleanProduct({ productName: "Mug", category: "Home", productType: "ceramic mug", colors: ["white"], materials: ["ceramic"],
    info: { brand: "", description: "A mug.", facts: [{ label: "Turi", value: "Krujka", sure: true }, { label: "Material", value: "Keramika", sure: false }], benefits: [], unknown: [] } });
  const v = productDetails(old, {}, "uz");
  assert.equal(v.detailed, false);
  assert.equal(v.sections[0].fields.length, 2);
  assert.equal(v.sections[0].fields[1].sure, false);
});

async function upload(client: Client) {
  const r = await client.req("POST", "/api/studio/uploads", undefined, { form: fileForm("file", makePng(400, 400), "kurtka.png", "image/png") });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  return r.data.upload.id as string;
}

test("API: upload → detailed analysis → stored → edited → used by the next prompts → reopened", async () => {
  const { setImageProviderForTests } = await import("../src/modules/studio/provider.js");
  const prompts: string[] = [];
  setImageProviderForTests({ name: "test", model: "m", edit: async (r: { prompt: string }) => { prompts.push(r.prompt); return makePng(300, 300); } } as never);
  const systems: string[] = [], texts: string[] = [];
  setLlmFetchForTests((async (_url: string, init: { body: string }) => {
    const body = JSON.parse(init.body);
    systems.push(String(body.messages[0].content));
    texts.push((body.messages[1].content as { type: string; text?: string }[]).find((x) => x.type === "text")!.text!);
    const concept = cleanConcept({ title: "Snow walk", environment: "snowy park", scenePrompt: "The product from the reference image in a snowy park.", model: { use: false } }, cleanProduct({ productName: "x" }), "");
    return openai(systems.at(-1)!.includes('"product":')
      ? { product: { productName: "Winter jacket", category: "Clothing", productType: "jacket", colors: ["navy"], info: INFO }, concepts: [concept] }
      : { concepts: [concept] });
  }) as never);
  try {
    const { client, user } = await newUser();
    await run("UPDATE users SET plan = 'max' WHERE id = ?", user.id);
    c.OPENAI_API_KEY = "o-key"; features.llm = true;
    const cr = await client.post("/api/scenes/projects", { uploadId: await upload(client), studioMode: "creative" });
    assert.equal(cr.status, 201, JSON.stringify(cr.data));
    assert.match(systems[0], /DETAILED PRODUCT ANALYSIS/);
    assert.match(systems[0], /clothing: general: product_type/);
    const p = cr.data.project;
    assert.equal(p.product.info.specs.length, 15, "every analysed field is stored (guarded)");
    assert.equal(p.details.group, "clothing");
    assert.ok(p.details.sections.length >= 6);
    assert.equal(p.details.pricing.price, undefined, "no price is invented");

    // the seller corrects and completes the information
    const patched = await client.patch(`/api/scenes/projects/${p.id}`, { details: {
      price: 450000, oldPrice: 600000, currency: "UZS", sku: "AR-01", availability: "in_stock",
      fields: [{ section: "material", key: "composition", label: "Tarkibi", value: "100% poliester" }, { section: "dimensions", label: "Uzunligi", value: "72 sm" }],
      hidden: ["material:fabric_type"],
    } });
    assert.equal(patched.status, 200, JSON.stringify(patched.data));
    const d = patched.data.project.details;
    assert.equal(d.pricing.discount, 25);
    assert.equal(d.sections.find((s: { id: string }) => s.id === "dimensions").fields.find((f: { key: string }) => f.key === "uzunligi").source, "seller");
    const bad = await client.patch(`/api/scenes/projects/${p.id}`, { details: { availability: "maybe" } });
    assert.equal(bad.status, 400);

    // the next plan and image use the saved information
    const g = await client.post(`/api/scenes/projects/${p.id}/generate`, { count: 1, variety: "concepts", mode: "custom", instructions: "brighter" });
    assert.equal(g.status, 202, JSON.stringify(g.data));
    assert.match(texts.at(-1)!, /Tarkibi: 100% poliester/);
    assert.match(texts.at(-1)!, /SKU: AR-01/);
    for (let i = 0; i < 80 && prompts.length === 0; i++) await new Promise((ok) => setTimeout(ok, 50));
    assert.match(prompts.at(-1)!, /Tarkibi: 100% poliester/);
    assert.match(prompts.at(-1)!, /Yopilishi: Old molniya/);
    assert.doesNotMatch(prompts.at(-1)!, /Neylon/, "a removed guess is not used");

    // reopening the project returns the same information
    const again = (await client.get(`/api/scenes/projects/${p.id}`)).data.project;
    assert.deepEqual(again.details.pricing, d.pricing);
    assert.equal(again.config.details.fields.length, 2);
    assert.ok(buildScenePrompt(cleanProduct(again.product), again.config.concept, "", 0, false, again.config.details).includes("Yopilishi"));
  } finally {
    c.OPENAI_API_KEY = undefined; features.llm = false;
  }
});
