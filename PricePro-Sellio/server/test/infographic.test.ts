import "./env.js";
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { config, features } from "../src/config.js";
import { run } from "../src/db/index.js";
import { setLlmFetchForTests } from "../src/services/llm.js";
import { cleanProduct } from "../src/modules/scenes/routes.js";
import { productDetails } from "../src/modules/scenes/productSpec.js";
import { buildInfographicPrompt, cleanLocate, cleanPlan } from "../src/modules/scenes/infographic.js";
import { marketSpec } from "../src/services/marketplaceSpecs.js";
import { closeServer, fileForm, makePng, newUser, type Client } from "./helpers.js";

const openai = (obj: unknown) => new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(obj) } }] }), { status: 200, headers: { "content-type": "application/json" } });
const c = config as { OPENAI_API_KEY?: string };
after(() => { c.OPENAI_API_KEY = undefined; features.llm = false; setLlmFetchForTests(null); closeServer(); });

// An acoustic guitar: what the photo shows, what is printed, and what the seller entered.
const INFO = {
  brand: "Aria", description: "Akustik gitara: archa qopqoq, 6 tor.", group: "other",
  specs: [
    { section: "general", key: "product_type", label: "Turi", value: "Akustik gitara", evidence: "visible" },
    { section: "material", key: "top_material", label: "Qopqoq", value: "Archa (spruce)", evidence: "printed" },
    { section: "material", key: "body_material", label: "Korpus", value: "Qizil daraxt", evidence: "inferred" },
    { section: "exterior", key: "tuning_pegs", label: "Sozlash quloqlari", value: "Xromlangan, 6 ta", evidence: "visible" },
    { section: "exterior", key: "finish", label: "Qoplama", value: "Yaltiroq lak", evidence: "visible" },
    { section: "technical", key: "strings", label: "Torlar", value: "6", evidence: "visible" },
  ],
  cardFacts: ["top_material", "tuning_pegs"], benefits: [{ text: "Yorqin ovoz", icon: "volume-2" }], unknown: [],
};
const product = cleanProduct({ productName: "Acoustic guitar", category: "Musical instruments", productType: "acoustic guitar", colors: ["natural"], info: INFO });
const details = { price: 1_900_000, oldPrice: 2_400_000, currency: "UZS" as const, fields: [
  { section: "dimensions" as const, key: "length", label: "Uzunligi", value: "104 sm" },
  { section: "internal" as const, key: "bracing", label: "Ichki tayanch", value: "X-bracing" },
] };

const PLAN = {
  cards: [
    { type: "components", title: "Gitara qismlari", subtitle: "Har bir qism vazifasi", why: "Qismlar ko'rinadi", palette: { background: "#f3ece2", accent: "#8a5a2b", text: "#2b1d12", panel: "#ffffff" }, font: "Playfair Display", side: "left",
      callouts: [
        { target: "chrome tuning pegs on the headstock", label: "Sozlash quloqlari", detail: "", factId: "exterior:tuning_pegs" },
        { target: "spruce top of the body", label: "Qopqoq", detail: "taxminan 4 mm", factId: "" },
        { target: "rosette around the sound hole", label: "Rozetka", detail: "Bezak halqa" },
        { target: "internal X bracing under the top", label: "Ichki tayanch", factId: "internal:bracing" },
        { target: "inner spring mechanism", label: "Mexanizm" },
        { target: "bridge", label: "12 lad", detail: "" },
      ],
      closeups: [{ target: "bridge with saddle", label: "Xarrak" }, { target: "inside cut-away", label: "Ichi" }], conceptual: true },
    { type: "specs", title: "Texnik ma'lumotlar", palette: { background: "#ffffff", accent: "#123456", text: "#000000", panel: "#f5f5f5" }, side: "right",
      facts: ["material:top_material", "technical:strings", "material:body_material", "made:up"],
      measures: [{ factId: "dimensions:length", axis: "height" }, { factId: "technical:strings", axis: "width" }] },
    { type: "hero", title: "Aria", subtitle: "Narxi 1 900 000", facts: ["material:top_material", "exterior:finish"], side: "center" },
    { type: "hero", title: "duplicate" },
    { type: "features", title: "Afzalliklar", features: [{ title: "Yorqin ovoz", text: "Archa qopqoq", icon: "volume-2" }, { title: "5 yil kafolat", text: "" }, { title: "Qulay", text: "Yengil — 2 kg", icon: "nope" }] },
    { type: "usage", title: "Sahnada", scenario: "A musician playing it on a small stage", person: true, captions: ["Konsertlar uchun", "100 kishilik zal"], callouts: [{ target: "x", label: "y" }] },
    { type: "materials", title: "Bo'sh" },
  ],
  skipped: [{ type: "materials", reason: "Material ma'lumoti yetarli emas" }, { type: "bogus", reason: "x" }],
};

test("the plan is guarded: cards cite the data, invented numbers and hidden parts are removed", async () => {
  const view = productDetails(product, details, "uz");
  const r = await cleanPlan(PLAN, view, { max: 6, modelPhotos: true, kids: false });
  assert.deepEqual(r.cards.map((x) => x.type), ["hero", "components", "specs", "features", "usage"], "hero first, duplicates and empty cards dropped");
  const comp = r.cards.find((x) => x.type === "components")!;
  const by = (l: string) => comp.callouts.find((k) => k.label === l);
  assert.deepEqual([by("Sozlash quloqlari")!.detail, by("Sozlash quloqlari")!.source], ["Xromlangan, 6 ta", "ai"], "a cited fact uses the data's value");
  assert.equal(by("Qopqoq")!.detail, "", "a number the AI wrote itself is removed");
  assert.equal(by("Rozetka")!.source, "ai");
  assert.deepEqual([by("Ichki tayanch")!.detail, by("Ichki tayanch")!.source], ["X-bracing", "seller"], "documented internal structure may be shown");
  assert.equal(by("Mexanizm"), undefined, "an undocumented internal part is dropped");
  assert.equal(by("12 lad"), undefined, "a label with an invented number is dropped");
  assert.ok(r.hiddenInternal.includes("Mexanizm"));
  assert.equal(comp.conceptual, true, "a documented internal view is a labelled illustration");
  assert.deepEqual(comp.closeups.map((x) => x.label), ["Xarrak"], "no close-up of the inside");
  assert.equal(comp.font, "Playfair Display");
  assert.equal(comp.palette.background, "#F3ECE2");

  const specs = r.cards.find((x) => x.type === "specs")!;
  assert.deepEqual(specs.facts.map((f) => f.id), ["material:top_material"], "a guessed material, a figure only seen in the photo and unknown ids never become spec rows");
  assert.deepEqual(specs.measures.map((m) => [m.id, m.axis, m.value, m.source]), [["dimensions:length", "height", "104 sm", "seller"]], "measurements only from documented dimensions");
  assert.equal(specs.font, "Montserrat", "an unknown font falls back");

  const hero = r.cards[0];
  assert.equal(hero.subtitle, "", "the AI never writes a price");
  assert.deepEqual(hero.facts.map((f) => f.value), ["Archa (spruce)", "Yaltiroq lak"]);
  const feats = r.cards.find((x) => x.type === "features")!.features;
  assert.deepEqual(feats.map((f) => [f.title, f.text, f.icon]), [["Yorqin ovoz", "Archa qopqoq", "volume-2"], ["Qulay", "", "circle-check"]]);
  const usage = r.cards.find((x) => x.type === "usage")!;
  assert.deepEqual(usage.captions, ["Konsertlar uchun"]);
  assert.equal(usage.callouts.length, 0);
  assert.equal(usage.person, true);
  assert.deepEqual(r.skipped, [{ type: "materials", reason: "Material ma'lumoti yetarli emas" }], "the empty materials card is not made, its reason is kept; unknown types are dropped");

  const noPeople = await cleanPlan(PLAN, view, { max: 3, modelPhotos: false, kids: false });
  assert.equal(noPeople.cards.length, 3);
  assert.ok(noPeople.cards.every((x) => !x.person));

  // without documented internal structure nothing inside the product is shown
  const bare = await cleanPlan(PLAN, productDetails(product, { price: 1 }, "uz"), { max: 6, modelPhotos: true, kids: false });
  const bc = bare.cards.find((x) => x.type === "components")!;
  assert.equal(bc.conceptual, false);
  assert.ok(!bc.callouts.some((k) => k.label === "Ichki tayanch"));
  assert.equal(bare.cards.find((x) => x.type === "specs")!.measures.length, 0);
});

test("the image prompt keeps the product, draws no text and labels an illustration as one", async () => {
  const view = productDetails(product, details, "uz");
  const r = await cleanPlan(PLAN, view, { max: 6, modelPhotos: true, kids: false });
  const comp = r.cards.find((x) => x.type === "components")!;
  const prompt = buildInfographicPrompt(product, comp, view, marketSpec("uzum"));
  assert.match(prompt, /MUST STAY EXACTLY THE SAME/);
  assert.match(prompt, /NO text, letters, numbers, labels/);
  assert.match(prompt, /cutaway rendering \(an illustration, not a photograph\)/);
  assert.match(prompt, /Ichki tayanch: X-bracing/);
  assert.match(prompt, /left 55% of the frame/);
  assert.doesNotMatch(prompt, /1 900 000|1900000/, "the price is never drawn into the picture");
  const usage = buildInfographicPrompt({ ...product, audience: "kids" }, r.cards.find((x) => x.type === "usage")!, view, marketSpec("uzum"));
  assert.match(usage, /child model/);
});

test("located parts: points outside the product or not found get no connector", async () => {
  const view = productDetails(product, details, "uz");
  const comp = (await cleanPlan(PLAN, view, { max: 6, modelPhotos: true, kids: false })).cards.find((x) => x.type === "components")!;
  const [l] = cleanLocate({ images: [{ card: comp.id, product: [0.1, 0.1, 0.4, 0.8], targets: [
    { n: 1, found: true, x: 0.3, y: 0.15, box: [0.25, 0.1, 0.1, 0.1] },
    { n: 2, found: true, x: 0.95, y: 0.5 },
    { n: 3, found: false, x: 0.3, y: 0.5 },
    { n: 4, found: true, x: 0.3, y: 1.4 },
    { n: comp.callouts.length + 1, found: true, x: 0.3, y: 0.7, box: [0.25, 0.65, 0.1, 0.08] },
  ] }] }, [comp]);
  assert.equal(l.located, true);
  assert.deepEqual(l.productBox, [0.1, 0.1, 0.4, 0.8]);
  assert.deepEqual(l.callouts[0].point, { x: 0.3, y: 0.15 });
  assert.equal(l.callouts[1].point, null, "outside the product");
  assert.equal(l.callouts[2].point, null, "not found");
  assert.equal(l.callouts[3].point, null, "invalid coordinates");
  assert.deepEqual(l.closeups[0].box, [0.25, 0.65, 0.1, 0.08]);
});

async function upload(client: Client) {
  const r = await client.req("POST", "/api/studio/uploads", undefined, { form: fileForm("file", makePng(400, 400), "gitara.png", "image/png") });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  return r.data.upload.id as string;
}

test("API: analysis → infographic plan → one picture per card → labels located → reorder, edit, regenerate, reopen", async () => {
  const { setImageProviderForTests } = await import("../src/modules/studio/provider.js");
  const prompts: string[] = [];
  setImageProviderForTests({ name: "test", model: "m", edit: async (r: { prompt: string }) => { prompts.push(r.prompt); return makePng(300, 400); } } as never);
  const calls: { system: string; text: string; images: number }[] = [];
  setLlmFetchForTests((async (_url: string, init: { body: string }) => {
    const body = JSON.parse(init.body);
    const content = body.messages[1].content as { type: string; text?: string }[];
    const call = { system: String(body.messages[0].content), text: content.find((x) => x.type === "text")!.text!, images: content.filter((x) => x.type === "image_url").length };
    calls.push(call);
    if (call.system.includes("DETAILED INFOGRAPHIC CARD SET")) return openai(PLAN);
    if (call.system.includes("You locate product parts")) {
      const ids = [...call.text.matchAll(/card "([^"]+)"/g)].map((m) => m[1]);
      return openai({ images: ids.map((id) => ({ card: id, product: [0.1, 0.1, 0.45, 0.8], targets: [{ n: 1, found: true, x: 0.3, y: 0.2, box: [0.25, 0.15, 0.1, 0.1] }, { n: 2, found: true, x: 0.3, y: 0.5, box: [0.2, 0.4, 0.2, 0.2] }] })) });
    }
    return openai({ product: { productName: "Acoustic guitar", category: "Musical instruments", productType: "acoustic guitar", colors: ["natural"], info: INFO }, concepts: [{ title: "Stage", scenePrompt: "On a stage.", model: { use: false } }] });
  }) as never);
  try {
    const { client, user } = await newUser();
    await run("UPDATE users SET plan = 'max' WHERE id = ?", user.id);
    c.OPENAI_API_KEY = "o-key"; features.llm = true;
    const cr = await client.post("/api/scenes/projects", { uploadId: await upload(client), studioMode: "auto", platform: "uzum", details });
    assert.equal(cr.status, 201, JSON.stringify(cr.data));
    const pid = cr.data.project.id;
    assert.equal(cr.data.project.infographic, null);

    const ig = await client.post(`/api/scenes/projects/${pid}/infographic`, { max: 6 });
    assert.equal(ig.status, 201, JSON.stringify(ig.data));
    const plan = calls.at(-1)!;
    assert.match(plan.system, /DETAILED INFOGRAPHIC CARD SET/);
    assert.match(plan.system, /in Uzbek|in English/);
    assert.match(plan.text, /internal:bracing \| internal \| Ichki tayanch: X-bracing \| seller/, "the seller's data is offered as citable facts");
    assert.doesNotMatch(plan.text, /Qizil daraxt/, "guesses are not offered as facts");
    assert.match(plan.text, /The seller gave a price/);
    assert.equal(plan.images, 1, "the product photo is analysed");
    let set = ig.data.project.infographic;
    assert.deepEqual(set.cards.map((x: { type: string }) => x.type), ["hero", "components", "specs", "features", "usage"]);
    assert.deepEqual(set.size, { w: 1080, h: 1440 }, "the marketplace's format");
    assert.equal(set.ratio, "3:4");
    assert.ok(set.cards.every((x: { generationId?: string }) => x.generationId), "one picture per card");

    for (let i = 0; i < 120 && prompts.length < 5; i++) await new Promise((ok) => setTimeout(ok, 50));
    assert.equal(prompts.length, 5);
    assert.ok(prompts.every((x) => /NO text, letters, numbers/.test(x)));
    let fresh = (await client.get(`/api/scenes/projects/${pid}`)).data.project;
    for (let i = 0; i < 60 && fresh.infographic.cards.some((x: { image: { status: string } }) => x.image.status !== "succeeded"); i++) {
      await new Promise((ok) => setTimeout(ok, 50));
      fresh = (await client.get(`/api/scenes/projects/${pid}`)).data.project;
    }
    assert.ok(fresh.infographic.cards.every((x: { image: { status: string; resultUploadId: string } }) => x.image.status === "succeeded" && x.image.resultUploadId));

    const loc = await client.post(`/api/scenes/projects/${pid}/infographic/locate`);
    assert.equal(loc.status, 200, JSON.stringify(loc.data));
    assert.equal(calls.at(-1)!.images, 5, "all pictures in one request");
    set = loc.data.project.infographic;
    const comp = set.cards.find((x: { type: string }) => x.type === "components");
    assert.equal(comp.located, true);
    assert.deepEqual(comp.callouts[0].point, { x: 0.3, y: 0.2 });
    assert.equal(comp.callouts[2].point, null, "a part the vision model did not return gets no line");
    const n = calls.length;
    await client.post(`/api/scenes/projects/${pid}/infographic/locate`);
    assert.equal(calls.length, n, "located cards are not sent again");

    // the seller reorders, corrects a label, regenerates one card
    const order = [...set.cards.map((x: { id: string }) => x.id)].reverse();
    const pa = await client.patch(`/api/scenes/projects/${pid}/infographic`, { order, cards: [{ id: comp.id, title: "Qismlar", callouts: [{ id: comp.callouts[1].id, label: "Qopqoq", detail: "Archa yog'ochi" }] }] });
    assert.equal(pa.status, 200, JSON.stringify(pa.data));
    set = pa.data.project.infographic;
    assert.deepEqual(set.cards.map((x: { id: string }) => x.id), order);
    const edited = set.cards.find((x: { id: string }) => x.id === comp.id);
    assert.equal(edited.title, "Qismlar");
    assert.deepEqual([edited.callouts[1].detail, edited.callouts[1].source], ["Archa yog'ochi", "seller"]);
    assert.equal((await client.patch(`/api/scenes/projects/${pid}/infographic`, { order: order.slice(1) })).status, 400);

    const rg = await client.post(`/api/scenes/projects/${pid}/infographic/cards/${comp.id}/regenerate`);
    assert.equal(rg.status, 202, JSON.stringify(rg.data));
    const regen = rg.data.project.infographic.cards.find((x: { id: string }) => x.id === comp.id);
    assert.notEqual(regen.generationId, comp.generationId);
    assert.equal(regen.located, false);
    assert.equal(regen.callouts[0].point, null);

    // the set is saved as editable cards (My Projects) and linked
    const doc = { v: 1, templateId: "infographic-hero", format: "custom", w: 1080, h: 1440, bg: "#fff", els: [{ id: "a", type: "shape", shape: "connector", fill: "#000", x: 0.1, y: 0.1, w: 0.2, h: 0.1, dot: true }] };
    const saved = await client.post("/api/cards", { cards: [{ name: "01 · Gitara", marketplace: "uzum", layout: "infographic", input: {}, copy: {}, doc }] });
    assert.equal(saved.status, 201, JSON.stringify(saved.data));
    const link = await client.patch(`/api/scenes/projects/${pid}/infographic`, { groupId: saved.data.cards[0].groupId, cards: [{ id: order[0], savedCardId: saved.data.cards[0].id }] });
    assert.equal(link.status, 200, JSON.stringify(link.data));
    assert.ok(link.data.project.cardGroups.includes(saved.data.cards[0].groupId));
    const again = (await client.get(`/api/scenes/projects/${pid}`)).data.project.infographic;
    assert.equal(again.groupId, saved.data.cards[0].groupId);
    assert.equal(again.cards[0].savedCardId, saved.data.cards[0].id);
    assert.deepEqual(again.cards.map((x: { id: string }) => x.id), order, "reopened in the saved order");

    const rm = await client.del(`/api/scenes/projects/${pid}/infographic/cards/${order[0]}`);
    assert.equal(rm.status, 200);
    assert.equal(rm.data.project.infographic.cards.length, 4);
  } finally {
    c.OPENAI_API_KEY = undefined; features.llm = false;
  }
});
