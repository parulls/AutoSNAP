import { Injectable } from "@nestjs/common";
import type { Frame, Locator, Page } from "playwright-core";
import { AspiAutomationError } from "./aspi-types";

/** Normalize Swagger labels without turning their example/help text into a field name. */
function parameterLabel(entry: string): string {
  const cleaned = entry.replaceAll("\u200B", "").replace(/\s+/g, " ").trim();
  const label = cleaned.split(/\s*\*\s*|\s+required\b|\s+string\b|\s+\(header\)|\s+-\s+/i, 1)[0];
  return label.replace(/\s*-\s*/g, "-").replace(/\s+/g, "");
}

export function normalizedParameterName(entry:string) { return parameterLabel(entry).toUpperCase(); }

type Scope = Page | Frame;
const optional = new Set([
  "AUTHORIZATION-CUSTOMER", "X-DEVICE-ID", "ORIGIN", "X-IP-ADDRESS",
  "X-LATITUDE", "X-LONGITUDE"
]);

@Injectable()
export class AspiFormResolver {
  async scope(page: Page): Promise<Scope> {
    if (await page.locator(".opblock:visible").count()) return page;
    for (const frame of page.frames()) {
      if (frame !== page.mainFrame() && await frame.locator(".opblock:visible").count()) return frame;
    }
    throw new AspiAutomationError("FORM_NOT_READY", "Swagger Aplikasi Pengujian belum siap.", {
      iframeCount: page.frames().length - 1
    });
  }

  async operation(page: Page, path: string, method: string) {
    const scope = await this.scope(page);
    const operations = scope.locator(".opblock:visible");
    const metadata=await operations.evaluateAll(elements=>elements.map(element=>({path:element.querySelector(".opblock-summary-path")?.textContent??"",method:element.querySelector(".opblock-summary-method")?.textContent??""})));
    const available=metadata.map(item=>`${item.method.trim()} ${item.path.trim()}`);
    const matches=metadata.map((item,index)=>({item,index})).filter(({item})=>this.samePath(item.path,path)&&item.method.trim().toUpperCase()===method.toUpperCase());
    if(matches.length===1)return {scope,operation:operations.nth(matches[0].index)};
    throw new AspiAutomationError("FORM_NOT_READY", `Operasi ${method} ${path} tidak ditemukan.`, {
      availableOperations: available, matchingOperations:matches.length, iframeCount: page.frames().length - 1
    });
  }

  /** Swagger builds sometimes retain the 'Try it out' label after enabling fields. */
  async activateTryOut(operation: Locator, path: string): Promise<void> {
    const button = operation.locator("button.try-out__btn, .try-out button").first();
    const hasButton = await button.count() > 0;
    for (let attempt = 0; attempt < 40; attempt++) {
      const label = hasButton ? ((await button.textContent().catch(() => "")) ?? "").trim() : "";
      // Swagger ASPI kadang mengabaikan klik pertama ketika operation baru selesai
      // dirender. Klik ulang secara terbatas hanya selama label masih "Try it out".
      if (hasButton && /^try\s*it\s*out$/i.test(label) && attempt % 4 === 0 &&
          await button.isVisible().catch(() => false) && await button.isEnabled().catch(() => false)) {
        await button.scrollIntoViewIfNeeded().catch(() => undefined);
        // Klik biasa tetap dipakai agar mengikuti lifecycle Swagger. Timeout
        // pendek mencegah satu overlay sementara menahan seluruh pengujian.
        await button.click({ timeout: 2500 }).catch(() => undefined);
      }

      const controls = await this.controls(operation);
      // Editor body dapat sudah editable sebelum parameter header aktif. Hanya
      // input/select parameter bernama yang membuktikan Try it out benar-benar aktif.
      for (const { control, names } of controls) {
        const tag = await control.evaluate(element => element.tagName.toLowerCase());
        if (tag !== "textarea" && names.length && !names.includes("CONTENT-TYPE") &&
            await control.isEditable().catch(() => false)) return;
      }
      // Endpoint body-only boleh lanjut setelah tombol berubah menjadi Cancel,
      // atau pada varian Swagger yang memang tidak mempunyai Try it out.
      const namedHeaderCount = (await Promise.all(controls.map(async ({control,names}) => ({
        tag: await control.evaluate(element => element.tagName.toLowerCase()), names
      })))).filter(item => item.tag !== "textarea" && item.names.length && !item.names.includes("CONTENT-TYPE")).length;
      if (!namedHeaderCount && (!hasButton || /^cancel$/i.test(label))) {
        const textarea = operation.locator("textarea:visible").first();
        if (await textarea.count() && await textarea.isEditable().catch(() => false)) return;
      }
      await operation.page().waitForTimeout(250);
    }
    throw new AspiAutomationError("FORM_NOT_READY", `Form ${path} belum editable setelah Try it out.`,
      await this.diagnostic(operation));
  }

  async fillParameter(operation: Locator, name: string, value: string, location?: string) {
    const expected = normalizedParameterName(name);
    let controls = await this.controls(operation);
    const select = () => {
      const named = location==="query" || location==="path"
        ? controls.filter(item=>item.labels.includes(name))
        : controls.filter(item=>item.names.includes(expected));
      const located = location ? named.filter(item => item.location === location) : named;
      if (located.length === 1) return located[0];
      if (named.length === 1 && !named[0].location) return named[0];
      return undefined;
    };
    let match = select();
    if (!match) {
      if (expected === "CONTENT-TYPE" && value.toLowerCase() === "application/json") {
        return { state: "swagger-managed" as const };
      }
      if (optional.has(expected)) return { state: "optional-missing" as const };
      throw new AspiAutomationError("FORM_FIELD_NOT_FOUND", `Field ${name} tidak ditemukan pada form ASPI.`,
        await this.diagnostic(operation, { requested: name }));
    }

    if (!await match.control.isEditable().catch(() => false) && expected !== "CONTENT-TYPE") {
      // Swagger dapat merender ulang operation setelah aktivasi dan mengembalikan
      // tombol ke Try it out. Aktifkan ulang tepat sebelum mengisi header.
      const button = operation.locator("button.try-out__btn, .try-out button").first();
      const label = ((await button.textContent().catch(() => "")) ?? "").trim();
      if (/^try\s*it\s*out$/i.test(label)) {
        await this.activateTryOut(operation, name);
        controls = await this.controls(operation);
        match = select();
      }
    }
    if (!match || !await match.control.isEditable().catch(() => false)) {
      if (expected === "CONTENT-TYPE" && value.toLowerCase() === "application/json") {
        return { state: "swagger-managed" as const };
      }
      throw new AspiAutomationError("FORM_FIELD_DISABLED", `Field ${name} tidak editable.`,
        await this.diagnostic(operation, { requested: name }));
    }

    if (await match.control.evaluate(element => element.tagName.toLowerCase() === "select")) {
      await match.control.selectOption({ label: value }).catch(() => match.control.selectOption(value));
    } else {
      await match.control.fill(value);
    }
    // Verify the field accepted the input; never print credential values.
    if (await match.control.inputValue().catch(() => value) !== value) {
      throw new AspiAutomationError("FORM_NOT_READY", `Field ${name} tidak mempertahankan nilai yang diisi.`,
        await this.diagnostic(operation, { requested: name }));
    }
    return { state: "filled" as const };
  }

  async fillBody(operation: Locator, body: Record<string, unknown>|string): Promise<void> {
    const editor = operation.locator("textarea.body-param__text:visible, .body-param textarea:visible, textarea:visible").last();
    if (!await editor.count()) throw new AspiAutomationError("FORM_FIELD_NOT_FOUND", "Editor request body tidak ditemukan.", await this.diagnostic(operation));
    if (!await editor.isEditable().catch(() => false)) throw new AspiAutomationError("FORM_FIELD_DISABLED", "Editor request body tidak editable.", await this.diagnostic(operation));
    const payload = typeof body==="string"?body:JSON.stringify(body, null, 2);
    await editor.fill(payload);
    if (await editor.inputValue() !== payload) throw new AspiAutomationError("FORM_NOT_READY", "Request body gagal diisi pada editor ASPI.", await this.diagnostic(operation));
  }

  /** Form state only. Never expose actual user input, request bodies, or secrets. */
  async diagnostic(operation: Locator, extra: Record<string, unknown> = {}) {
    const fields: Record<string, unknown>[] = [];
    const controls = operation.locator("input:not([type='hidden']),textarea,select");
    for (let i = 0; i < await controls.count(); i++) {
      const item = controls.nth(i);
      fields.push({
        name: await item.getAttribute("name"),
        placeholder: await item.getAttribute("placeholder"),
        visible: await item.isVisible().catch(() => false),
        editable: await item.isEditable().catch(() => false),
        valuePresent: !!(await item.inputValue().catch(() => "")).trim(),
        valid: await item.evaluate((el: Element) => (el as HTMLInputElement).checkValidity?.() ?? true).catch(() => null)
      });
    }
    const button = operation.locator("button.try-out__btn, .try-out button").first();
    const label = ((await button.textContent().catch(() => "")) ?? "").trim();
    return { ...extra, tryItOutActive: /^cancel$/i.test(label), tryItOutLabel: label || null, fields };
  }

  private samePath(shown: string, expected: string): boolean {
    const normalize = (entry: string) => entry.replaceAll("\u200B", "").trim()
      .replace("/v1.0/", "/v1/").replace(/\/$/, "");
    return normalize(shown) === normalize(expected);
  }

  private async controls(operation: Locator): Promise<{control: Locator; names: string[]; labels:string[]; location:string}[]> {
    const controls = operation.locator("input:not([type='hidden']),textarea,select");
    // One read-only DOM snapshot instead of 6–10 browser round trips per field.
    // Re-read on each fill so a Swagger re-render never leaves a cached stale control.
    const metadata=await controls.evaluateAll(elements=>elements.map((control,index)=>{
      const style=getComputedStyle(control),rect=control.getBoundingClientRect();
      const visible=rect.width>0&&rect.height>0&&style.visibility!=="hidden"&&style.visibility!=="collapse";
      const row=control.closest("tr,.parameter__item");
      const label=row?.querySelector(".parameters-col_name,.parameter__name,label,dt,th,td:first-child")?.textContent;
      const location = row?.getAttribute("data-param-in") || control.getAttribute("data-location") || (row?.querySelector(".parameter__in")?.textContent ?? label)?.match(/\b(header|query|path|cookie)\b(?=\)?\s*$)/i)?.[1] || "";
      return {index,visible,location:location.toLowerCase(),names:[label,...["name","placeholder","aria-label","data-param-name"].map(name=>control.getAttribute(name))].filter((entry):entry is string=>!!entry)};
    }));
    return metadata.filter(item=>item.visible).map(item=>({control:controls.nth(item.index),location:item.location,labels:item.names.map(parameterLabel),names:[...new Set(item.names.map(normalizedParameterName).filter(Boolean))]}));
  }
}
