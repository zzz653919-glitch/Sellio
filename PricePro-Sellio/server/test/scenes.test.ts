import "./env.js";
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { config, features } from "../src/config.js";
import { run } from "../src/db/index.js";
import { setLlmFetchForTests } from "../src/services/llm.js";
import { buildScenePrompt, cleanConcept, cleanProduct } from "../src/modules/scenes/routes.js";
import { closeServer, fileForm, makePng, newUser, type Client } from "./helpers.js";

const openai = (obj: unknown) => new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(obj) } }] }), { status: 200, headers: { "content-type": "application/json" } });
const c = config as { OPENAI_API_KEY?: string };
after(() => { c.OPENAI_API_KEY = undefined; features.llm = false; setLlmFetchForTests(null); closeServer(); });

const PRODUCT = {
  productName: "Kids dinosaur print T-shirt", category: "Clothing", subcategory: "T-shirts", productType: "short-sleeve T-shirt",
  colors: ["mint", "navy"], shape: "regular fit", materials: ["cotton jersey"], texture: "soft knit", style: "playful casual",
  visibleDetails: ["navy line-art dinosaurs and ROAR! text all over", "navy crew-neck trim"], intendedUse: "everyday wear",
  audience: "kids", season: "summer", seasonConfidence: "high", notVisible: "the back is only partly visible", photoHasPerson: true,
};
const IDEAS = ["Dino Expedition", "Backyard Explorer", "Museum Day Out", "Summer Picnic", "Paper Volcano Studio", "Treehouse Club"];
const concept = (title: string) => ({
  title, summary: `${title}: a playful adventure scene.`, why: "Dinosaurs and summer play suit a kids' T-shirt.",
  environment: `${title} setting`, atmosphere: "joyful", accessories: ["toy binoculars"],
  model: { use: true, age: "child", description: "a cheerful child", pose: "exploring", styling: "black shorts" },
  lighting: "warm afternoon sun", camera: "eye level, 50 mm", composition: "full body, rule of thirds", style: "lifestyle editorial", effects: "",
  scenePrompt: `A child explores the ${title} wearing the product from the reference image.`,
});

test("concepts are cleaned: no child model for adult products, edits are safe; the prompt keeps the product", () => {
  const p = cleanProduct(PRODUCT);
  assert.equal(p.audience, "kids");
  const k = cleanConcept(concept("Dino Expedition"), p, "");
  assert.equal(k.model.age, "child");
  const adult = cleanConcept({ ...concept("Night out"), model: { use: true, age: "child" } }, cleanProduct({ ...PRODUCT, audience: "women" }), "");
  assert.equal(adult.model.age, "adult", "a child is never used for adult products");
  const none = cleanConcept({ ...concept("Still life"), model: { use: false, age: "adult", description: "x" } }, p, "");
  assert.deepEqual([none.model.use, none.model.age, none.model.description], [false, "none", ""]);
  const prompt = buildScenePrompt(p, k, "more colourful", 1);
  assert.match(prompt, /THE PRODUCT MUST STAY EXACTLY THE SAME/);
  assert.match(prompt, /ROAR! text/);
  assert.match(prompt, /Creative concept "Dino Expedition"/);
  assert.match(prompt, /A child explores the Dino Expedition/);
  assert.match(prompt, /never copy any person who appears in the reference photo/);
  assert.match(prompt, /more colourful/);
  assert.match(prompt, /Shot 2/);
  assert.doesNotMatch(buildScenePrompt(p, none, "", 0), /fictional person/);
});

async function upload(client: Client, name = "futbolka.png") {
  const r = await client.req("POST", "/api/studio/uploads", undefined, { form: fileForm("file", makePng(400, 400), name, "image/png") });
  assert.equal(r.status, 201, JSON.stringify(r.data));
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

test("API: creative director — concept, custom directions, different concepts, memory, reuse, My Projects, limits", async () => {
  const { setImageProviderForTests } = await import("../src/modules/studio/provider.js");
  const prompts: string[] = [];
  setImageProviderForTests({ name: "test", model: "m", edit: async (r: { prompt: string }) => { prompts.push(r.prompt); return makePng(300, 300); } } as never);
  const sent: { url: string; body: Record<string, unknown>; text: string }[] = [];
  let product: Record<string, unknown> = PRODUCT;
  let next = 0;
  setLlmFetchForTests((async (url: string, init: { body: string }) => {
    const body = JSON.parse(init.body);
    const user = (body.messages as { content: unknown }[])[1].content as { type: string; text?: string }[];
    const text = user.find((x) => x.type === "text")!.text!;
    sent.push({ url, body, text });
    const n = Number(/Design (\d+) original/.exec(text)?.[1] ?? 1);
    const concepts = Array.from({ length: n }, () => concept(IDEAS[next++ % IDEAS.length]));
    return openai(String(body.messages[0].content).includes('"product":') ? { product, concepts } : { concepts });
  }) as never);
  const used = async (client: Client) => (await client.get("/api/subscription")).data.usage.metrics as { requests: { used: number }; ai: { used: number } };
  try {
    const { client, user } = await newUser();
    await run("UPDATE users SET plan = 'max' WHERE id = ?", user.id);
    // not configured: a clear error, nothing stored
    features.llm = false;
    assert.equal((await client.post("/api/scenes/projects", { uploadId: await upload(client) })).status, 503);
    assert.equal((await client.get("/api/scenes/projects")).data.items.length, 0);
    c.OPENAI_API_KEY = "o-key"; features.llm = true;

    // upload → the AI understands the product and invents the first concept (OpenAI, with the photo)
    const cr = await client.post("/api/scenes/projects", { uploadId: await upload(client) });
    assert.equal(cr.status, 201, JSON.stringify(cr.data));
    const p = cr.data.project;
    assert.match(sent[0].url, /chat\/completions/);
    const msg = (sent[0].body.messages as { content: unknown }[])[1].content as { type: string; image_url?: { url: string } }[];
    assert.ok(msg.some((x) => x.type === "image_url" && x.image_url!.url.startsWith("data:image/png;base64,")), "the photo is sent");
    assert.match(String((sent[0].body.messages as { content: string }[])[0].content), /INVENT original advertising concepts/);
    assert.match(sent[0].text, /Auto creative mode/);
    assert.equal(p.name, "Kids dinosaur print T-shirt");
    assert.equal(p.product.audience, "kids");
    assert.equal(p.config.mode, "auto");
    assert.equal(p.config.concept.title, "Dino Expedition");
    assert.equal(p.concepts.length, 1);
    assert.equal((await used(client)).ai.used, 1, "one AI text request");

    // Auto mode, 1 photo: the current concept is used (no new AI text request)
    const g1 = await client.post(`/api/scenes/projects/${p.id}/generate`, { count: 1 });
    assert.equal(g1.status, 202, JSON.stringify(g1.data));
    assert.equal(g1.data.concepts.length, 0);
    let s = await settle(client, p.id);
    assert.match(prompts[0], /Dino Expedition/);
    assert.equal(s.items[0].concept.title, "Dino Expedition");
    assert.equal((await used(client)).ai.used, 1);

    // two genuinely different concepts in one go: one AI text request, two photos
    const g2 = await client.post(`/api/scenes/projects/${p.id}/generate`, { count: 2, variety: "concepts", quality: "low", ratio: "2:3" });
    assert.equal(g2.status, 202, JSON.stringify(g2.data));
    assert.deepEqual(g2.data.items.map((x: { concept: { title: string } }) => x.concept.title), ["Backyard Explorer", "Museum Day Out"]);
    assert.match(sent.at(-1)!.text, /Design 2 original advertising concepts, each clearly different/);
    assert.match(sent.at(-1)!.text, /Do not repeat these earlier concepts: Dino Expedition/);
    s = await settle(client, p.id);
    assert.equal(s.items.length, 3);
    assert.equal(s.concepts.length, 3, "every concept is remembered");
    assert.equal((await used(client)).ai.used, 2);
    assert.equal((await used(client)).requests.used, 3, "each photo is one AI image");

    // Custom mode: the seller's directions make the AI design a new concept before generating
    const g3 = await client.post(`/api/scenes/projects/${p.id}/generate`, { count: 1, mode: "custom", instructions: "Make it more luxurious" });
    assert.equal(g3.status, 202);
    assert.match(sent.at(-1)!.text, /The seller's directions: "Make it more luxurious"/);
    s = await settle(client, p.id);
    assert.equal(s.config.mode, "custom");
    assert.equal(s.config.concept.forInstructions, "Make it more luxurious");
    assert.match(prompts.at(-1)!, /Seller's directions: Make it more luxurious/);
    // "same look": another shot of the current concept, no new AI concept
    const before = sent.length;
    await client.post(`/api/scenes/projects/${p.id}/generate`, { count: 1, variety: "shots" });
    assert.equal(sent.length, before, "the concept already follows the directions");
    s = await settle(client, p.id);
    // by default every new photo gets a fresh concept that avoids the recent looks
    const fresh = await client.post(`/api/scenes/projects/${p.id}/generate`, { count: 1 });
    assert.equal(sent.length, before + 1, "a fresh concept was designed");
    assert.notEqual(fresh.data.items[0].concept.title, s.config.concept.title);
    assert.match(sent.at(-1)!.text, /Style families you may use now/);
    assert.match(sent.at(-1)!.text, /recent images looked like this/);
    s = await settle(client, p.id);
    await run("DELETE FROM scene_items WHERE id = ?", fresh.data.items[0].id);
    s = (await client.get(`/api/scenes/projects/${p.id}`)).data.project;

    // a new concept on request, fine-tuning by hand, and choosing an earlier one
    const nc = await client.post(`/api/scenes/projects/${p.id}/concepts`, { count: 1 });
    assert.equal(nc.status, 200, JSON.stringify(nc.data));
    assert.equal(nc.data.project.config.concept.title, "Treehouse Club");
    const ed = await client.patch(`/api/scenes/projects/${p.id}`, { concept: { environment: "my garden", accessories: ["kite"], model: { use: false, description: "", pose: "", styling: "" } } });
    assert.equal(ed.data.project.config.concept.environment, "my garden");
    assert.equal(ed.data.project.config.concept.model.age, "none");
    assert.equal(ed.data.project.config.concept.edited, true);
    const pick = await client.patch(`/api/scenes/projects/${p.id}`, { conceptId: s.concepts.find((x: { title: string }) => x.title === "Museum Day Out").id });
    assert.equal(pick.data.project.config.concept.title, "Museum Day Out");
    const useIt = await client.post(`/api/scenes/items/${s.items[0].id}/use-concept`);
    assert.equal(useIt.data.project.config.concept.title, "Dino Expedition");
    assert.equal(useIt.data.project.config.concept.forInstructions, "Make it more luxurious", "a concept picked by hand is not redesigned");
    const n0 = sent.length;
    await client.post(`/api/scenes/projects/${p.id}/generate`, { count: 1, variety: "shots" });
    assert.equal(sent.length, n0);
    await settle(client, p.id);
    assert.equal((await client.patch(`/api/scenes/projects/${p.id}`, { conceptId: "11111111-2222-4333-8444-555555555555" })).status, 400);

    // regenerate (same concept, replaces) and variation (same concept, new shot)
    const rg = await client.post(`/api/scenes/items/${s.items[1].id}/regenerate`);
    assert.equal(rg.status, 202);
    assert.equal(rg.data.item.concept.title, "Backyard Explorer");
    const vr = await client.post(`/api/scenes/items/${s.items[1].id}/variation`);
    assert.equal(vr.data.item.concept.title, "Backyard Explorer");
    s = await settle(client, p.id);
    assert.equal(s.items.length, 7);
    assert.equal(s.items[1].id, rg.data.item.id, "a regenerated photo keeps its place");

    // another photo of the same product: analysed with what is known
    product = { ...PRODUCT, visibleDetails: [...PRODUCT.visibleDetails, "back print visible"] };
    const ph = await client.post(`/api/scenes/projects/${p.id}/photo`, { uploadId: await upload(client, "back.png") });
    assert.equal(ph.status, 200, JSON.stringify(ph.data));
    assert.match(sent.at(-1)!.text, /another photo of a product analysed before/);
    assert.ok(ph.data.project.product.visibleDetails.includes("back print visible"));
    assert.equal(ph.data.project.photos.length, 2);

    // a new project of the same kind of product offers the earlier concept; an unrelated product does not
    product = PRODUCT;
    const second = (await client.post("/api/scenes/projects", { uploadId: await upload(client) })).data.project;
    assert.equal(second.similar?.id, p.id);
    const ap = await client.post(`/api/scenes/projects/${second.id}/apply-from`, { projectId: p.id });
    assert.equal(ap.data.project.config.concept.title, ph.data.project.config.concept.title);
    product = { ...PRODUCT, productName: "Ceramic coffee mug", category: "Kitchen", audience: "general" };
    const mug = (await client.post("/api/scenes/projects", { uploadId: await upload(client, "mug.png") })).data.project;
    assert.equal(mug.similar, null);
    assert.equal(mug.config.concept.model.age, "adult", "no child model for a mug");

    // the AI fails: the project keeps the error and can be analysed again
    setLlmFetchForTests((async () => new Response(JSON.stringify({ error: { message: "bad image" } }), { status: 400 })) as never);
    const bad = await client.post("/api/scenes/projects", { uploadId: await upload(client) });
    assert.equal(bad.status, 201);
    assert.match(bad.data.project.analysisError, /bad image/);
    assert.equal((await client.post(`/api/scenes/projects/${bad.data.project.id}/generate`, { count: 1 })).status, 400);
    setLlmFetchForTests((async () => openai({ product: PRODUCT, concepts: [concept("Dino Expedition")] })) as never);
    const fixed = await client.post(`/api/scenes/projects/${bad.data.project.id}/analyze`);
    assert.equal(fixed.data.project.analysisError, null);
    assert.equal(fixed.data.project.config.concept.title, "Dino Expedition");

    // card groups, My Projects, privacy
    const groupId = "11111111-2222-4333-8444-555555555555";
    assert.deepEqual((await client.patch(`/api/scenes/projects/${p.id}`, { cardGroups: [groupId] })).data.project.cardGroups, [groupId]);
    const projects = (await client.get("/api/projects?type=scene_project")).data;
    assert.equal(projects.items.length, 4);
    assert.ok(projects.items.some((x: { refId: string; subtitle: string }) => x.refId === p.id && /7 images/.test(x.subtitle)));
    const other = await newUser();
    assert.equal((await other.client.get(`/api/scenes/projects/${p.id}`)).status, 404);
    assert.equal((await other.client.post(`/api/scenes/items/${s.items[0].id}/regenerate`)).status, 404);

    // back on the free plan (5 AI images) the images made already use up the limit
    await run("UPDATE users SET plan = 'free' WHERE id = ?", user.id);
    assert.equal((await client.post(`/api/scenes/projects/${p.id}/generate`, { count: 1 })).status, 429);

    assert.equal((await client.del(`/api/scenes/items/${s.items[2].id}`)).status, 200);
    assert.equal((await client.del(`/api/scenes/projects/${p.id}`)).status, 200);
    assert.equal((await client.get(`/api/scenes/projects/${p.id}`)).status, 404);
  } finally {
    setImageProviderForTests(null);
  }
});

test("API: virtual try-on — worn-product detection, model choice, automatic photos, not-wearable products", async () => {
  const { setImageProviderForTests } = await import("../src/modules/studio/provider.js");
  const prompts: string[] = [];
  setImageProviderForTests({ name: "test", model: "m", edit: async (r: { prompt: string }) => { prompts.push(r.prompt); return makePng(300, 300); } } as never);
  const WATCH = {
    productName: "Steel chronograph watch", category: "Accessories", subcategory: "Watches", productType: "wristwatch",
    colors: ["silver", "black"], materials: ["stainless steel"], visibleDetails: ["black dial with three sub-dials", "logo at 12"],
    audience: "unisex", season: "all", seasonConfidence: "high", notVisible: "the back of the case",
    tryon: { wearable: true, slot: "wrist", placement: "worn on the left wrist, dial facing the camera", outfit: "a plain navy shirt with the cuff rolled back", reason: "A watch is worn on the wrist." },
  };
  let product: Record<string, unknown> = WATCH;
  const texts: string[] = [];
  setLlmFetchForTests((async (_url: string, init: { body: string }) => {
    const body = JSON.parse(init.body);
    texts.push(String(body.messages[0].content) + "\n" + (body.messages[1].content as { type: string; text?: string }[]).find((x) => x.type === "text")!.text);
    const c = { ...concept("City Commute"), model: { use: false, age: "none" } }; // the AI forgot the person: try-on adds one
    return openai(String(body.messages[0].content).includes('"product":') ? { product, concepts: [c] } : { concepts: [c] });
  }) as never);
  c.OPENAI_API_KEY = "o-key"; features.llm = true;
  try {
    const { client, user } = await newUser();
    await run("UPDATE users SET plan = 'max' WHERE id = ?", user.id);
    // upload → analysis → 2 photos start at once, with a woman as the model
    const cr = await client.post("/api/scenes/projects", { uploadId: await upload(client, "soat.png"), kind: "tryon", modelPref: "woman", generate: 2 });
    assert.equal(cr.status, 201, JSON.stringify(cr.data));
    const p = cr.data.project;
    assert.equal(p.kind, "tryon");
    assert.match(texts[0], /VIRTUAL TRY-ON/);
    assert.match(texts[0], /"tryon": \{"wearable"/);
    assert.match(texts[0], /The seller wants a woman/);
    assert.equal(p.product.tryon.slot, "wrist");
    assert.equal(p.config.ratio, "2:3", "portrait by default");
    assert.equal(p.config.concept.model.use, true, "a try-on always shows a person");
    assert.match(p.config.concept.model.description, /adult woman/);
    assert.equal(p.items.length, 2, "photos started automatically");
    const s = await settle(client, p.id);
    assert.ok(s.items.every((x: { status: string }) => x.status === "succeeded"));
    assert.match(prompts[0], /VIRTUAL TRY-ON: the person is wearing the product from the reference image — worn on the left wrist/);
    assert.match(prompts[0], /medium close-up of the arm and hand/);
    assert.match(prompts[0], /plain navy shirt/);
    assert.match(prompts[0], /THE PRODUCT MUST STAY EXACTLY THE SAME/);
    assert.match(prompts[0], /An adult model: an adult woman/);
    assert.match(texts[0], /Design 2 original advertising concepts/, "each automatic photo gets its own concept, in the same AI call");
    assert.doesNotMatch(prompts[1], /Shot 2/);
    // switching to a man updates the current concept
    const man = await client.patch(`/api/scenes/projects/${p.id}`, { modelPref: "man" });
    assert.match(man.data.project.config.concept.model.description, /adult man/);
    // try-on projects are separate from smart-scene projects and have their own My Projects type
    assert.equal((await client.get("/api/scenes/projects?kind=tryon")).data.items.length, 1);
    assert.equal((await client.get("/api/scenes/projects")).data.items.length, 0);
    const pr = (await client.get("/api/projects?type=tryon_project")).data.items;
    assert.equal(pr.length, 1);
    assert.match(pr[0].title, /^Try-on — /);

    // a product that is not worn: no photos, and generating is refused with an explanation
    product = { ...WATCH, productName: "Ceramic vase", category: "Home", tryon: { wearable: false, slot: "other", placement: "", outfit: "", reason: "A vase is not worn." } };
    const vase = await client.post("/api/scenes/projects", { uploadId: await upload(client, "vase.png"), kind: "tryon", generate: 1 });
    assert.equal(vase.status, 201);
    assert.equal(vase.data.project.notWearable, true);
    assert.equal(vase.data.project.items.length, 0, "no AI image is spent");
    const no = await client.post(`/api/scenes/projects/${vase.data.project.id}/generate`, { count: 1 });
    assert.equal(no.status, 400);
    assert.match(no.data.error.message, /not worn on the body/);
    assert.equal((await client.get("/api/subscription")).data.usage.metrics.requests.used, 2);

    // children's clothing: a child model, never "an adult woman"
    product = { ...WATCH, productName: "Kids T-shirt", audience: "kids", tryon: { wearable: true, slot: "top", placement: "worn as a T-shirt", outfit: "shorts", reason: "" } };
    const kid = await client.post("/api/scenes/projects", { uploadId: await upload(client), kind: "tryon", modelPref: "woman" });
    assert.equal(kid.data.project.config.concept.model.age, "child");
    assert.doesNotMatch(kid.data.project.config.concept.model.description, /adult woman/);
  } finally {
    setImageProviderForTests(null); c.OPENAI_API_KEY = undefined; features.llm = false;
  }
});
