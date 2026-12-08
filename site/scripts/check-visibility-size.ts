// Check the production HTML, including the serialized data used to hydrate token search.
// The round history and attention movers grow beyond the first published round.
const budget = 160 * 1024;
const page = Bun.file(new URL("../out/visibility/index.html", import.meta.url));
if (!(await page.exists())) throw new Error("Missing the exported Visibility page");
if (page.size > budget) throw new Error(`Visibility HTML is ${page.size} bytes, above its ${budget}-byte budget`);
console.log(`Visibility HTML: ${page.size} / ${budget} bytes`);
