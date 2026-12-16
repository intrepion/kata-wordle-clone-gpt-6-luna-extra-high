const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const ts = require("typescript");
const { chromium } = require("playwright");
const { createCoverageMap } = require("istanbul-lib-coverage");
const { createInstrumenter } = require("istanbul-lib-instrument");

const root = path.resolve(__dirname, "..");
const read = (file) => fs.readFileSync(path.join(root, file));
const instrumenter = createInstrumenter({
  esModules: false, coverageGlobalScope: "globalThis", coverageGlobalScopeFunc: false,
  parserPlugins: ["typescript"],
});
const scope = "game.ts";
const instrumented = ts.transpileModule(instrumenter.instrumentSync(read(scope).toString("utf8"), scope), {
  fileName: scope, compilerOptions: { target: ts.ScriptTarget.ES2022 },
}).outputText;
const map = createCoverageMap({});
map.addFileCoverage(instrumenter.lastFileCoverage());

const assets = new Map([
  ["/", ["text/html; charset=utf-8", read("index.html")]],
  ["/game.js", ["text/javascript; charset=utf-8", instrumented]],
  ["/word-bank.js", ["text/javascript; charset=utf-8", read("word-bank.js")]],
  ["/styles.css", ["text/css; charset=utf-8", read("styles.css")]],
]);
const server = http.createServer((req, res) => {
  const asset = assets.get(new URL(req.url, "http://127.0.0.1").pathname);
  if (!asset) return res.writeHead(404).end();
  res.writeHead(200, { "Content-Type": asset[0] }).end(asset[1]);
});

function selector(page, id) { return page.locator("#" + id); }
async function assertToast(page, text) { assert.equal(await selector(page, "toast").innerText(), text); }
async function typeGuess(page, word) {
  await page.keyboard.type(word);
  await page.keyboard.press("Enter");
}
async function toggle(page, label) { await page.getByRole("switch", { name: label }).click(); }
const dayZero = new Date("2021-06-19T12:00:00Z");
const puzzleKey = "wordle-daily-v1:2021-06-19";
const prefsKey = "wordle-prefs-v1";
const statsKey = "wordle-stats-v1";

async function scenario(browser, url, name, test, initial = {}) {
  const context = await browser.newContext({ timezoneId: "UTC" });
  try {
    await context.route("**/*", route => route.request().url().startsWith(url + "/") ? route.continue() : route.fulfill({status:204}));
    const page = await context.newPage();
    await page.clock.setFixedTime(dayZero);
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.addInitScript(({ storage, disabled }) => {
      for (const [key, val] of Object.entries(storage ?? {})) localStorage.setItem(key, val);
      if (disabled) {
        Storage.prototype.getItem = Storage.prototype.setItem = () => { throw new Error("Storage is unavailable"); };
      }
    }, initial);
    await page.goto(url);
    assert.equal(await page.getByRole("gridcell").count(), 30);
    await test(page);
    assert.deepEqual(errors, []);
    const coverage = await page.evaluate(() => globalThis.__coverage__);
    assert.deepEqual(Object.keys(coverage), [scope]);
    map.merge(coverage);
    console.log("PASS", name);
  } finally { await context.close(); }
}

async function run() {
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const url = "http://127.0.0.1:" + server.address().port;
  const launchOptions = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE
    ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE } : {};
  let browser;
  try {
    browser = await chromium.launch({ headless: true, chromiumSandbox: process.env.GITHUB_ACTIONS !== "true", ...launchOptions });
    await scenario(browser, url, "first-run help, preference toggles, invalid guesses and accessible input", async page => {
      const panel = selector(page,"modal-backdrop");
      assert.equal(await page.getByRole("heading", {name:"How to play"}).isVisible(),true);
      await page.keyboard.press("a");
      assert.match(await page.getByRole("gridcell").first().getAttribute("aria-label"),/empty/);
      await page.getByRole("button",{name:"Got it"}).click();
      assert.equal(await panel.isVisible(),false);
      await selector(page,"help-button").click();
      await page.keyboard.press("Escape");
      assert.equal(await panel.isVisible(),false);
      await selector(page,"settings-button").click();
      await toggle(page,"Dark theme");
      await toggle(page,"High contrast");
      assert.equal(await page.locator("body").evaluate(el=>el.classList.contains("dark") && el.classList.contains("high-contrast")),true);
      await toggle(page,"Hard mode"); await assertToast(page,"Hard mode on");
      await toggle(page,"Hard mode"); await assertToast(page,"Hard mode off");
      await selector(page,"modal-close").click();
      await page.keyboard.press("Control+a"); await page.keyboard.press("Meta+a"); await page.keyboard.press("Alt+a");
      await page.keyboard.press("1"); await page.keyboard.press("ArrowLeft");
      assert.equal(await page.locator(".tile.filled").count(),0);
      assert.match(await page.getByRole("gridcell").first().getAttribute("aria-label"),/empty/);
      await page.locator('button[data-key="a"]').click();
      await page.locator('button[data-key="backspace"]').click();
      assert.match(await page.getByRole("gridcell").first().getAttribute("aria-label"),/empty/);
      await page.keyboard.press("Enter"); await assertToast(page,"Not enough letters");
      await typeGuess(page,"zzzzzz"); await assertToast(page,"Not in word list");
      assert.equal(await page.locator(".tile.filled").count(),5);
      await selector(page,"stats-button").click();
      assert.equal(await page.getByRole("heading",{name:"Your stats"}).isVisible(),true);
      assert.equal(await page.locator("[data-share-modal]").count(),0);
      await selector(page,"modal-close").click();
      map.merge(await page.evaluate(() => globalThis.__coverage__));
      await page.reload();
      assert.equal(await page.locator("body").evaluate(el=>el.classList.contains("dark") && el.classList.contains("high-contrast")),true);
      assert.equal(await panel.isVisible(),false);
    });
    await scenario(browser,url,"hard-mode position and inclusion rules; win and share",async page=>{
      await typeGuess(page,"baker");
      assert.equal(await page.locator(".tile.submitted.present").count(),3);
      await typeGuess(page,"baker"); await assertToast(page,"Move B to a different spot");
      for (let i=0;i<5;i++) await page.keyboard.press("Backspace");
      await typeGuess(page,"cigar"); await assertToast(page,"Use the B from your clues");
      for (let i=0;i<5;i++) await page.keyboard.press("Backspace");
      await typeGuess(page,"aback");
      assert.equal(await selector(page,"status-message").innerText(),"Lovely work.");
      assert.equal(await page.locator(".tile.win.correct").count(),5);
      await page.keyboard.press("z"); assert.equal(await page.locator(".tile.filled").count(),0);
      await selector(page,"stats-button").click();
      assert.deepEqual(await page.locator(".stat-value").allTextContents(),["1","100","1","1"]);
      assert.equal(await page.locator(".distribution-bar.best").innerText(),"1");
      await page.evaluate(()=>{
        Object.defineProperty(navigator,"share",{configurable:true,value:async ({text})=>{window.sharedResult=text;}});
      });
      await page.locator("[data-share-modal]").click(); await assertToast(page,"Result shared");
      assert.match(await page.evaluate(()=>window.sharedResult),/^Wordle 1 2\/6/);
      await selector(page,"modal-close").click();
      await page.evaluate(()=>{
        Object.defineProperty(navigator,"share",{configurable:true,value:undefined});
        Object.defineProperty(navigator,"clipboard",{configurable:true,value:{writeText:async text=>{window.copiedResult=text;}}});
      });
      await selector(page,"share-button").click(); await assertToast(page,"Result copied to clipboard");
      assert.match(await page.evaluate(()=>window.copiedResult),/^Wordle 1 2\/6/);
      await page.evaluate(()=>{
        Object.defineProperty(navigator,"clipboard",{configurable:true,value:undefined});
        document.execCommand=command=>{window.didCopyFallback=command;return true;};
      });
      await selector(page,"share-button").click(); await assertToast(page,"Result copied to clipboard");
      assert.equal(await page.evaluate(()=>window.didCopyFallback),"copy");
      assert.equal(await page.locator("textarea").count(),0);
      await page.evaluate(()=>Object.defineProperty(navigator,"share",{configurable:true,value:async ()=>{throw new DOMException("Cancelled","AbortError");}}));
      await selector(page,"share-button").click();
      await assertToast(page,"Result copied to clipboard");
      await page.evaluate(()=>Object.defineProperty(navigator,"share",{configurable:true,value:async ()=>{throw null;}}));
      await selector(page,"share-button").click(); await assertToast(page,"Could not share result");
    },{storage:{"wordle-seen-help-v1":"1",[prefsKey]:JSON.stringify({hardMode:true})}});
    await scenario(browser,url,"hard mode remembers two different yellow letters in the same slot",async page=>{
      await typeGuess(page,"chalk");
      await typeGuess(page,"black");
      assert.equal(await page.locator(".tile.submitted").count(),10);
      for(const [word,letter] of [["clack","C"],["black","B"]]) {
        await typeGuess(page,word);
        await assertToast(page,`Move ${letter} to a different spot`);
        assert.equal(await page.locator(".tile.submitted").count(),10);
        for(let i=0;i<5;i++)await page.keyboard.press("Backspace");
      }
      await typeGuess(page,"aback");
      assert.equal(await page.locator(".tile.win.correct").count(),5);
    },{storage:{"wordle-seen-help-v1":"1",[prefsKey]:JSON.stringify({hardMode:true})}});
    await scenario(browser,url,"correct-position lock and keyboard clue priority",async page=>{
      await typeGuess(page,"about");
      assert.equal(await page.locator(".tile.submitted.correct").count(),2);
      await typeGuess(page,"cigar"); await assertToast(page,"Keep A in spot 1");
      for (let i=0;i<5;i++) await page.keyboard.press("Backspace");
      await typeGuess(page,"aback");
      assert.equal(await page.locator('button[data-key="a"]').evaluate(el=>el.classList.contains("correct")),true);
    },{storage:{"wordle-seen-help-v1":"1",[prefsKey]:JSON.stringify({hardMode:true})}});
    await scenario(browser,url,"six guesses lose, tile ranks, loss share and persisted restart",async page=>{
      for (const word of ["baker","cigar","about","crane","slate","adieu"]) await typeGuess(page,word);
      assert.equal(await selector(page,"status-message").innerText(),"The word was ABACK.");
      assert.equal(await page.locator(".tile.submitted").count(),30);
      assert.equal(await page.evaluate(key=>JSON.parse(localStorage.getItem(key)).streak,statsKey),0);
      await page.evaluate(()=>Object.defineProperty(navigator,"share",{configurable:true,value:async ({text})=>{window.sharedResult=text;}}));
      await selector(page,"share-button").click();
      assert.match(await page.evaluate(()=>window.sharedResult),/^Wordle 1 X\/6/);
      map.merge(await page.evaluate(() => globalThis.__coverage__));
      await page.reload();
      assert.equal(await selector(page,"status-message").innerText(),"The word was ABACK.");
      assert.equal(await page.locator(".tile.submitted").count(),30);
    },{storage:{"wordle-seen-help-v1":"1",[statsKey]:JSON.stringify({played:2,wins:2,streak:2,maxStreak:2,distribution:[2,0,0,0,0,0]})}});
    await scenario(browser,url,"recovers malformed save and distribution",async page=>{
      assert.equal(await page.locator(".tile.submitted").count(),0);
      await selector(page,"stats-button").click();
      assert.deepEqual(await page.locator(".distribution-bar").allTextContents(),["0","0","0","0","0","0"]);
    },{storage:{"wordle-seen-help-v1":"1",[puzzleKey]:JSON.stringify({guesses:{},status:"unknown"}),[prefsKey]:"{",[statsKey]:JSON.stringify({played:0,wins:0,distribution:null})}});
    await scenario(browser,url,"repairs a six-guess save incorrectly marked playing",async page=>{
      assert.equal(await selector(page,"status-message").innerText(),"The word was ABACK.");
    },{storage:{"wordle-seen-help-v1":"1",[puzzleKey]:JSON.stringify({guesses:Array(6).fill("baker"),status:"playing"})}});
    await scenario(browser,url,"browser storage failure does not block play",async page=>{
      await typeGuess(page,"aback");
      assert.equal(await selector(page,"status-message").innerText(),"Brilliant!");
    },{disabled:true});

    assert.deepEqual(map.files(),[scope]);
    const { b: hits, branchMap } = map.fileCoverageFor(scope).data;
    for (const [id, counts] of Object.entries(hits)) {
      for (const [index, count] of counts.entries()) {
        if (count === 0) {
          const { line, column } = branchMap[id].locations[index].start.line === undefined
            ? branchMap[id].loc.start : branchMap[id].locations[index].start;
          console.log(`Uncovered branch: ${scope}:${line}:${column + 1}`);
        }
      }
    }
    const {lines,branches}=map.getCoverageSummary().data;
    const result={scope:[scope],lines,branches};
    if(process.env.COVERAGE_OUTPUT)fs.writeFileSync(process.env.COVERAGE_OUTPUT,JSON.stringify(result,null,2)+"\n");
    console.log(JSON.stringify(result));
  } finally {
    if(browser) await browser.close();
    await new Promise(resolve=>server.close(resolve));
  }
}
run().catch(error=>{console.error(error);process.exitCode=1;});
