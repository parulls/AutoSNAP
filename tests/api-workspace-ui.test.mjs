import assert from "node:assert/strict";
import test from "node:test";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { once } from "node:events";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright-core");
const chrome = ["C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe", "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe"].find(existsSync);
const history = { runs: [], total: 0, summary: { total: 0, dev: 0, simulator: 0, passed: 0, completed: 0, failed: 0, errors: 0, cancelled: 0 }, byOperator: [], scope: "all" };

test("service editor, conditional signing fields, Swagger UI and scenario execution work through the operator console", { skip: !chrome, timeout: 60000 }, async () => {
  const probe = createServer();
  probe.listen(0, "127.0.0.1");
  await once(probe, "listening");
  const port = probe.address().port;
  await new Promise(resolve => probe.close(resolve));
  const server = spawn(process.execPath, [require.resolve("next/dist/bin/next"), "start", "--hostname", "127.0.0.1", "--port", String(port)], { windowsHide: true, stdio: "ignore" });
  let browser;
  try {
    const base = `http://127.0.0.1:${port}`;
    let ready = false;
    for (let i = 0; i < 50; i++) { try { if ((await fetch(base)).ok) { ready = true; break; } } catch {} await new Promise(resolve => setTimeout(resolve, 150)); }
    assert.ok(ready);
    const scenario = { id: "inactive", kind: "negative", name: "Account inactive", description: "Gunakan rekening yang ditutup.", httpStatus: 403, code: "4031105", message: "Account Inactive" };
    const service = { id: "balance", name: "Balance Inquiry", code: "balance", method: "POST", endpoint: "https://example.test/balance", active: true, headers: [], parameters: [], body: { mode: "json", template: "{}", editable: true, requiredFields: [], readOnlyFields: [] }, authType: "none", scripts: [], response: { scenarios: [scenario] } };
    let submitted;
    let savedService;
    browser = await chromium.launch({ executablePath: chrome, headless: true });
    const page = await browser.newPage({ viewport: { width: 1100, height: 800 } });
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.route("**/api/autosnap", async route => {
      const input = route.request().method() === "POST" ? route.request().postDataJSON() : {};
      let data = {};
      if (!input.action) data = { user: { id: "operator", username: "qa", role: "admin", privileges: ["master_data", "api_workspace"] }, records: [], runs: [], scenarios: [], operators: [] };
      if (input.action === "listMasterData") data = { items: [], total: 0, page: 1, pageSize: 20 };
      if (input.action === "workspaceAdminList") data = { services: [] };
      if (input.action === "workspaceAdminSave") { savedService = input; data = { ok: true, id: "created-service" }; }
      if (input.action === "workspaceCatalog") data = { services: [service] };
      if (input.action === "getHistory") data = history;
      if (input.action === "workspaceExecute") {
        submitted = input;
        data = { httpStatus: 403, durationMs: 24, responseBytes: 38, headers: { "x-correlation-id": "request-1" }, body: '{"responseCode":"4031105"}', validation: "passed" };
      }
      return route.fulfill({ contentType: "application/json", body: JSON.stringify(data) });
    });
    await page.goto(base);
    const nav = page.getByRole("navigation");
    await nav.getByRole("button", { name: "Master Data", exact: true }).click();
    await page.getByRole("tab", { name: "Service API Workspace", exact: true }).click();
    await page.getByRole("button", { name: "Tambah service", exact: true }).click();
    const editor = page.getByRole("dialog", { name: "Service baru" });
    assert.deepEqual(await editor.getByRole("tab").allTextContents(), ["Params", "Authorization", "Headers", "Body", "Script", "Setting"]);
    await editor.getByLabel("Nama *", { exact: true }).fill("Balance Inquiry");
    await editor.getByLabel("Kode *", { exact: true }).fill("balance");
    await editor.getByLabel("Endpoint *", { exact: true }).fill("https://example.test/balance");
    await editor.getByRole("tab", { name: "Setting", exact: true }).click();
    await editor.getByRole("button", { name: "Tambah skenario" }).click();
    await editor.getByLabel("Nama skenario *").fill(scenario.name);
    await editor.getByRole("combobox", { name: /^Jenis/ }).selectOption("negative");
    await editor.getByLabel("Deskripsi *", { exact: true }).fill(scenario.description);
    await editor.getByLabel("Expected HTTP *", { exact: true }).fill("403");
    await editor.getByText("Validasi body opsional", { exact: true }).click();
    await editor.getByLabel("Response code", { exact: true }).fill(scenario.code);
    await editor.getByLabel("Response message persis").fill(scenario.message);
    await page.setViewportSize({ width: 390, height: 844 });
    assert.equal(await editor.evaluate(node => node.scrollWidth <= node.clientWidth + 1), true);
    await editor.getByRole("button", { name: "Simpan", exact: true }).click();
    await editor.waitFor({ state: "hidden" });
    assert.equal(savedService.config.response.scenarios[0].kind, "negative");
    assert.equal(savedService.config.response.scenarios[0].code, scenario.code);
    await page.setViewportSize({ width: 1100, height: 800 });
    await page.getByRole("tab", { name: "Penyedia Client Simulator", exact: true }).click();
    await page.getByRole("button", { name: "Tambah Penyedia Client Simulator", exact: true }).click();
    const provider = page.getByRole("dialog");
    assert.equal(await provider.getByLabel("Private Key PEM *").evaluate(input => input.required && !input.closest("details")), true);
    await provider.getByLabel("Mode Signature Authentication *").selectOption("HIT_API");
    for (const label of ["Endpoint Signature Authentication *", "Private Key Signature Authentication *"]) {
      assert.equal(await provider.getByLabel(label).evaluate(input => input.required && !input.closest("details")), true);
    }
    await provider.getByRole("button", { name: "Batal", exact: true }).click();
    await nav.getByRole("button", { name: "API Workspace", exact: true }).click();
    await page.getByRole("button", { name: /POST Balance Inquiry/ }).click();
    const send = page.getByRole("button", { name: "Kirim", exact: true });
    assert.equal(await send.isDisabled(), true);
    await page.getByRole("button", { name: "Dokumentasi" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("tab", { name: "Swagger UI" }).click();
    await dialog.locator(".swagger-ui .opblock-summary-path").getByText("/balance").waitFor();
    await dialog.locator(".swagger-ui .responses-table").getByText("403", { exact: true }).waitFor();
    await dialog.getByRole("tab", { name: "Response", exact: true }).click();
    await dialog.getByText(scenario.description, { exact: true }).waitFor();
    await dialog.getByRole("button", { name: "Gunakan skenario", exact: true }).click();
    assert.equal(await page.getByRole("combobox", { name: /Skenario pengujian/ }).inputValue(), "inactive");
    await send.click();
    await page.getByRole("heading", { name: "Response header" }).waitFor();
    await page.getByText("x-correlation-id: request-1", { exact: true }).waitFor();
    await page.getByText("24 ms", { exact: true }).waitFor();
    await page.getByText("38 B", { exact: true }).waitFor();
    assert.equal(submitted.scenarioId, "inactive");
    assert.match(await page.locator(".workspace-response-body").last().innerText(), /4031105/);
    assert.equal(await page.getByText("Request selesai", { exact: true }).count(), 0);
    await page.setViewportSize({ width: 390, height: 844 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true);
    assert.deepEqual(errors, []);
  } finally { await browser?.close(); server.kill(); }
});
