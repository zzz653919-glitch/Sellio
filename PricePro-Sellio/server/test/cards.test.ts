import "./env.js";
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { config, features } from "../src/config.js";
import { setLlmFetchForTests } from "../src/services/llm.js";
import { closeServer, fileForm, makePng, newUser } from "./helpers.js";

const gemini = (obj: unknown) => new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(obj) }] } }] }), { status: 200, headers: { "content-type": "application/json" } });
const enableAi = () => {
  const c = config as { GEMINI_API_KEY?: string; LLM_PROVIDER?: string };
  c.GEMINI_API_KEY = "g-key"; c.LLM_PROVIDER = "gemini"; features.llm = true;
};
const disableAi = () => {
  const c = config as { GEMINI_API_KEY?: string; LLM_PROVIDER?: string };
  c.GEMINI_API_KEY = undefined; c.LLM_PROVIDER = undefined; features.llm = false; setLlmFetchForTests(null);
};
after(() => { disableAi(); closeServer(); });

type C = Awaited<ReturnType<typeof newUser>>["client"];
async function upload(client: C) {
  const r = await client.req("POST", "/api/studio/uploads", undefined, { form: fileForm("file", makePng(400, 400), "bag.png", "image/png") });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  return r.data.upload.id as string;
}
const doc = (src: string) => ({
  v: 1, templateId: "card-uzum-bold", format: "custom", w: 1080, h: 1440, bg: "#ffffff",
  els: [
    { id: "a", type: "image", src, x: 0.1, y: 0.2, w: 0.8, h: 0.5, fit: "contain" },
    { id: "b", type: "image", src: "icon:truck|color=#7000FF", x: 0.1, y: 0.8, w: 0.08, h: 0.06, fit: "contain" },
    { id: "c", type: "text", text: "Charm sumka", x: 0.1, y: 0.05, w: 0.8, h: 0.1, font: "Montserrat", size: 80, weight: 800, color: "#111", align: "left" },
  ],
});
const thumb = `data:image/jpeg;base64,${makePng(20, 20).toString("base64")}`;

test("card texts: the AI writes them from the seller's facts and the photo; limits and checks apply", async () => {
  const { client } = await newUser();
  const opts = (await client.get("/api/cards/options")).data;
  assert.deepEqual(Object.keys(opts.marketplaces), ["uzum", "wildberries", "ozon", "yandex", "amazon", "alibaba", "etsy", "shopify", "instagram", "tiktok", "universal", "other"]);
  assert.deepEqual(opts.marketplaces.uzum.sizes, [{ w: 1080, h: 1440 }]);
  const body = { name: "Charm sumka", features: ["Haqiqiy charm", "30×20 sm"], benefits: ["Uzoq xizmat qiladi"], price: "350 000 so'm", marketplace: "uzum", language: "uz" };
  // not configured: an honest error, nothing invented
  assert.equal((await client.post("/api/cards/copy", body)).status, 503);

  enableAi();
  let sent = "";
  setLlmFetchForTests((async (_u: string, init: { body: string }) => {
    sent = init.body;
    return gemini({
      title: "Charm sumka", subtitle: "Har kuni uchun qulay", badge: "Yangi",
      benefits: [{ title: "Haqiqiy charm", text: "Uzoq xizmat qiladi", icon: "gem" }, { title: "Ixcham", text: "30×20 sm", icon: "not-an-icon" }, { title: "", text: "no title" }],
      specs: [{ label: "Material", value: "Charm" }, { label: "O'lcham", value: "30×20 sm" }],
      marketplaceTitle: "Ayollar charm sumkasi, 30×20 sm", description: "Tavsif matni.", bullets: ["a", "b"], adTexts: ["Reklama 1"], keywords: ["sumka", "charm"],
      extra: "ignored",
    });
  }) as never);
  const id = await upload(client);
  const r = await client.post("/api/cards/copy", { ...body, uploadId: id });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const c = r.data.copy;
  assert.equal(c.title, "Charm sumka");
  assert.equal(c.benefits.length, 2, "a benefit without a title is dropped");
  assert.equal(c.benefits[0].icon, "gem");
  assert.equal(c.benefits[1].icon, "check", "unknown icons become a check mark");
  assert.equal(c.specs.length, 2);
  assert.equal(c.extra, undefined);
  assert.match(sent, /inlineData|inline_data/, "the photo is sent to the AI");
  assert.match(sent, /Uzbek/);
  assert.doesNotMatch(sent, /sellers in Uzbekistan/, "not only for Uzbek marketplaces");
  assert.match(sent, /Never invent/);
  // the request is counted as one AI text request
  const sub = (await client.get("/api/subscription")).data;
  assert.equal(sub.usage.metrics.ai.used, 1);
  // someone else's photo cannot be used
  const other = await newUser();
  assert.equal((await other.client.post("/api/cards/copy", { ...body, uploadId: id })).status, 404);
  // only the photo: the AI recognises the product and names it; no price or invented facts are asked for
  const po = await client.post("/api/cards/copy", { uploadId: id, marketplace: "uzum", language: "uz" });
  assert.equal(po.status, 200, JSON.stringify(po.data));
  assert.equal(po.data.productName, "Charm sumka");
  assert.match(sent, /Recognise the product in the photo/);
  assert.match(sent, /No price/);
  assert.match(sent, /never invent|Never invent brand names/i);
  // validation: without a photo a name is needed
  assert.equal((await client.post("/api/cards/copy", { ...body, name: "" })).status, 400);
  assert.equal((await client.post("/api/cards/copy", { ...body, marketplace: "ebay-xyz" })).status, 400);
  disableAi();
});

test("saved cards: created together, listed, renamed, autosaved, duplicated, deleted; private; pictures must be uploaded files", async () => {
  const { client } = await newUser();
  const photo = await upload(client);
  const src = `/api/files/${photo}`;
  const card = (layout: string) => ({ name: "Charm sumka", marketplace: "uzum", layout, photoUploadId: photo, input: { name: "Charm sumka" }, copy: { title: "Charm sumka" }, doc: doc(src), thumb });
  const created = await client.post("/api/cards", { cards: [card("bold"), card("hero"), card("split")] });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  const cards = created.data.cards;
  assert.equal(cards.length, 3);
  assert.equal(new Set(cards.map((x: { groupId: string }) => x.groupId)).size, 1, "variants of one product belong together");
  assert.deepEqual(cards.map((x: { layout: string }) => x.layout), ["bold", "hero", "split"]);
  // a big set is sent in parts: later parts join the same set and do not add another project
  const projectsBefore = (await client.get("/api/projects")).data.items?.length;
  const more = await client.post("/api/cards", { cards: [card("minimal")], groupId: cards[0].groupId });
  assert.equal(more.status, 201, JSON.stringify(more.data));
  assert.deepEqual(more.data.cards.map((x: { layout: string }) => x.layout), ["bold", "hero", "split", "minimal"]);
  assert.equal((await client.get("/api/projects")).data.items?.length, projectsBefore);
  assert.equal((await client.post("/api/cards", { cards: [card("x")], groupId: "00000000-0000-4000-8000-000000000000" })).status, 404);
  assert.equal((await client.del(`/api/cards/${more.data.cards[3].id}`)).status, 200);
  // embedded pictures (data: URLs) and foreign links are refused
  assert.equal((await client.post("/api/cards", { cards: [{ ...card("x"), doc: doc("data:image/png;base64,AAAA") }] })).status, 400);
  assert.equal((await client.post("/api/cards", { cards: [{ ...card("x"), doc: doc("https://evil.example/x.png") }] })).status, 400);
  // built-in decorations (marble, flowers… drawn in the browser) are allowed
  const deco = doc(src); deco.els.push({ id: "m", type: "image", src: "pattern:marble|a=#F4F3F1|b=#8C8C8C", x: 0, y: 0, w: 1, h: 1, fit: "cover" });
  const dc = await client.post("/api/cards", { cards: [{ ...card("deco"), doc: deco }] });
  assert.equal(dc.status, 201);
  assert.equal((await client.del(`/api/cards/groups/${dc.data.cards[0].groupId}`)).status, 200);
  const bad = doc(src); bad.els.push({ id: "m", type: "image", src: "pattern:marble|a=javascript:x", x: 0, y: 0, w: 1, h: 1, fit: "cover" });
  assert.equal((await client.post("/api/cards", { cards: [{ ...card("bad"), doc: bad }] })).status, 400);
  assert.equal((await client.post("/api/cards", { cards: [{ ...card("x"), thumb: "javascript:alert(1)" }] })).status, 400);

  const list = (await client.get("/api/cards")).data.items;
  assert.equal(list.length, 3);
  assert.equal(list[0].w, 1080);
  assert.equal(list[0].doc, undefined, "the list is light");
  assert.match(list[0].thumb, /^\/api\/cards\/[0-9a-f-]+\/thumb\?v=/, "previews are separate files");
  const th = await client.req("GET", list[0].thumb, undefined, { raw: true });
  assert.equal(th.status, 200);
  assert.match(String(th.headers?.get?.("content-type") ?? th.headers?.["content-type"] ?? ""), /image\/jpeg/);
  assert.equal((await (await newUser()).client.req("GET", list[0].thumb, undefined, { raw: true })).status, 404, "previews are private");
  const one = cards[0].id;
  // rename + autosave a changed design
  const changed = doc(src); changed.els[2].text = "Yangi sarlavha"; changed.w = 900; changed.h = 1200;
  const p = await client.req("PATCH", `/api/cards/${one}`, { name: "Sumka — Uzum", doc: changed });
  assert.equal(p.status, 200, JSON.stringify(p.data));
  const got = (await client.get(`/api/cards/${one}`)).data.card;
  assert.equal(got.name, "Sumka — Uzum");
  assert.equal(got.doc.els[2].text, "Yangi sarlavha");
  assert.equal(got.w, 900);
  // duplicate
  const d = await client.post(`/api/cards/${one}/duplicate`, {});
  assert.equal(d.status, 201);
  assert.equal(d.data.card.name, "Sumka — Uzum (copy)");
  assert.equal(d.data.card.doc.els[2].text, "Yangi sarlavha");
  // private
  const other = await newUser();
  assert.equal((await other.client.get(`/api/cards/${one}`)).status, 404);
  assert.equal((await other.client.req("PATCH", `/api/cards/${one}`, { name: "x" })).status, 404);
  assert.equal((await other.client.del(`/api/cards/${one}`)).status, 404);
  assert.equal((await other.client.post("/api/cards", { cards: [card("x")] })).status, 404, "another user's photo");
  // the photo cannot be deleted while cards use it
  const del = await client.req("DELETE", `/api/files/${photo}?force=1`);
  assert.equal(del.status, 400);
  assert.match(del.data.error.message, /product card/);
  // delete
  assert.equal((await client.del(`/api/cards/${one}`)).status, 200);
  assert.equal((await client.get(`/api/cards/${one}`)).status, 404);
  assert.equal((await client.get("/api/cards")).data.items.length, 3);
  // one creation is one session: the list knows the product, and the whole session can be deleted
  const items = (await client.get("/api/cards")).data.items;
  assert.equal(items[0].product, "Charm sumka");
  const gid = items[0].groupId;
  assert.equal((await other.client.del(`/api/cards/groups/${gid}`)).status, 404);
  const dg = await client.del(`/api/cards/groups/${gid}`);
  assert.equal(dg.status, 200);
  assert.equal(dg.data.deleted, 3);
  assert.equal((await client.get("/api/cards")).data.items.length, 0);
});

test("words inside a card picture can be changed with AI (an AI image request; cut-outs stay transparent)", async () => {
  const { setImageProviderForTests } = await import("../src/modules/studio/provider.js");
  const calls: { prompt: string; transparent?: boolean }[] = [];
  setImageProviderForTests({ name: "test", model: "m", edit: async (r: { prompt: string; transparent?: boolean }) => { calls.push(r); return makePng(300, 400); } } as never);
  try {
    const { client } = await newUser();
    const id = await upload(client);
    assert.equal((await client.post("/api/cards/edit-image", { uploadId: id, instructions: "x" })).status, 400);
    const other = await newUser();
    assert.equal((await other.client.post("/api/cards/edit-image", { uploadId: id, instructions: "yozuvni olib tashla" })).status, 404);
    const r = await client.post("/api/cards/edit-image", { uploadId: id, instructions: "OVERSIZED FIT yozuvini olib tashla", transparent: true });
    assert.equal(r.status, 202, JSON.stringify(r.data));
    let g = r.data.generation;
    for (let i = 0; i < 50 && !["succeeded", "failed"].includes(g.status); i++) { await new Promise((ok) => setTimeout(ok, 40)); g = (await client.get(`/api/studio/generations/${g.id}`)).data.generation; }
    assert.equal(g.status, "succeeded");
    assert.match(g.resultUrl, /^\/api\/files\//);
    assert.match(calls[0].prompt, /Edit this advertising image/);
    assert.match(calls[0].prompt, /OVERSIZED FIT yozuvini olib tashla/);
    assert.equal(calls[0].transparent, true, "a cut-out picture is edited with a transparent background");
    const sub = (await client.get("/api/subscription")).data;
    assert.equal(sub.usage.metrics.requests.used, 1, "counted as one AI image");
  } finally { setImageProviderForTests(null); }
});

test("AI product photos follow the chosen theme, angles, background, light and shadow; the product must stay the same", async () => {
  const { setImageProviderForTests } = await import("../src/modules/studio/provider.js");
  const calls: { prompt: string; transparent?: boolean; size?: string }[] = [];
  setImageProviderForTests({ name: "test", model: "m", edit: async (r: { prompt: string; transparent?: boolean; size?: string }) => { calls.push(r); return makePng(300, 300); } } as never);
  try {
    const { client } = await newUser();
    const id = await upload(client);
    const opts = (await client.get("/api/cards/options")).data;
    assert.ok(["amazon", "alibaba", "etsy", "shopify", "instagram", "tiktok", "universal"].every((k) => opts.marketplaces[k]), "all platforms");
    assert.equal(opts.marketplaces.instagram.ratio, "4:5");
    assert.equal((await client.post("/api/cards/photos", { uploadId: id, platform: "amazon", theme: "not-a-theme" })).status, 400);
    const r = await client.post("/api/cards/photos", { uploadId: id, productName: "Krossovka", platform: "instagram", theme: "dark-luxury", angle: "multiple", background: "marble", lighting: "dramatic", shadow: 80, ratio: "4:5", count: 3, colors: { main: "#111111", second: "#C9A227" } });
    assert.equal(r.status, 202, JSON.stringify(r.data));
    assert.equal(r.data.generations.length, 3);
    for (const g of r.data.generations) {
      let x = g;
      for (let i = 0; i < 50 && !["succeeded", "failed"].includes(x.status); i++) { await new Promise((ok) => setTimeout(ok, 40)); x = (await client.get(`/api/studio/generations/${x.id}`)).data.generation; }
      assert.equal(x.status, "succeeded");
    }
    assert.equal(calls.length, 3);
    assert.match(calls[0].prompt, /THE PRODUCT MUST STAY EXACTLY THE SAME/);
    assert.match(calls[0].prompt, /Instagram product card of "Krossovka"/);
    assert.match(calls[0].prompt, /dark luxury/);
    assert.match(calls[0].prompt, /marble/);
    assert.match(calls[0].prompt, /dramatic directional light/);
    assert.match(calls[0].prompt, /strong, defined shadow/);
    assert.match(calls[0].prompt, /#111111 and #C9A227/);
    assert.match(calls[0].prompt, /straight front view/);
    assert.match(calls[1].prompt, /45-degree view/, "multiple angles: a different angle for each variation");
    assert.match(calls[2].prompt, /side view/);
    assert.equal(calls[0].size, "1024x1536", "portrait ratio");
    // a plain background on the card: the product is made as a transparent cut-out
    const t = await client.post("/api/cards/photos", { uploadId: id, platform: "amazon", theme: "light-minimal", angle: "front", background: "white", transparent: true, count: 1 });
    assert.equal(t.status, 202);
    await new Promise((ok) => setTimeout(ok, 300));
    assert.equal(calls[3].transparent, true);
    assert.match(calls[3].prompt, /transparent background/);
    // every photo is one AI image
    const sub = (await client.get("/api/subscription")).data;
    assert.equal(sub.usage.metrics.requests.used, 4);
    // the free limit (5) ends part way: the started photos are kept, the rest is reported
    const l = await client.post("/api/cards/photos", { uploadId: id, platform: "amazon", theme: "pop", count: 3 });
    assert.equal(l.status, 202, JSON.stringify(l.data));
    assert.equal(l.data.generations.length, 1);
    assert.ok(l.data.limitMessage);
  } finally { setImageProviderForTests(null); }
});

test("a card session is kept in My Projects (and removed with it)", async () => {
  const { client } = await newUser();
  const photo = await upload(client);
  const card = { name: "Krossovka · Bright", marketplace: "amazon", layout: "bold", photoUploadId: photo, input: { name: "Krossovka", config: { theme: "pop" } }, copy: { title: "Krossovka" }, doc: doc(`/api/files/${photo}`), thumb };
  const c = await client.post("/api/cards", { cards: [card, { ...card, layout: "hero" }] });
  assert.equal(c.status, 201);
  const gid = c.data.cards[0].groupId;
  assert.deepEqual(c.data.cards[0].input.config, { theme: "pop" }, "the settings are saved with the session");
  const p = (await client.get("/api/projects?type=card_session")).data;
  assert.equal(p.items.length, 1);
  assert.equal(p.items[0].refId, gid);
  assert.equal(p.items[0].title, "Cards — Krossovka");
  assert.match(p.items[0].subtitle, /^2 designs/);
  assert.match(p.items[0].thumbnailUrl, /\/api\/cards\/.+\/thumb/);
  assert.equal((await client.del(`/api/cards/groups/${gid}`)).status, 200);
  assert.equal((await client.get("/api/projects?type=card_session")).data.items.length, 0);
});

test("every design theme has its own AI photo direction (the 20 newer ones included)", async () => {
  const { THEMES, buildCardPhotoPrompt } = await import("../src/modules/cards/photos.js");
  const keys = ["cyberpunk", "royal", "botanical", "zen", "swiss", "glass-premium", "black-gold", "pastel-dream", "concrete", "floating",
    "neon-gradient", "fashion", "earth", "holo", "medical", "retro", "motion", "architect", "marble-studio", "geometry",
    "liquid-chrome", "desert", "underwater", "red-velvet", "cloud-heaven", "crystal", "dark-cinematic", "pop-art", "scandi", "cyber-glass",
    "perfume", "sunset", "galaxy", "splash", "ice", "boutique", "geo-minimal", "golden-hour", "art-gallery", "macro",
    "tropical", "watercolor", "brutalist", "vaporwave", "coffee", "sakura", "autumn", "mirror", "papercraft", "kitchen",
    "moonlight", "arcade", "stage", "kraft", "pearl", "glitch", "terrazzo", "neon-sign", "isometric", "sport"] as const;
  assert.equal(Object.keys(THEMES).length, 81, "21 original + 3 × 20 new themes");
  const texts = new Set<string>();
  for (const k of keys) {
    const prompt = buildCardPhotoPrompt({ platform: "Instagram", theme: k, angle: "front", background: "auto", lighting: "soft", shadow: 40, transparent: false, productName: "Test" } as never);
    assert.ok(prompt.includes(THEMES[k]), k);
    assert.match(prompt, /THE PRODUCT MUST STAY EXACTLY THE SAME/);
    texts.add(THEMES[k]);
  }
  assert.equal(texts.size, keys.length, "no two designs share the same direction");
});
