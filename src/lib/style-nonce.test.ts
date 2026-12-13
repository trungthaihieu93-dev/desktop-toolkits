import { afterEach, describe, expect, it } from "vitest";
import { shareStyleNonce, styleNonce } from "./style-nonce";

const global = globalThis as { __webpack_nonce__?: string };

afterEach(() => {
  document.head.innerHTML = "";
  delete global.__webpack_nonce__;
});

describe("style nonce", () => {
  it("reads the nonce Tauri stamps on the marker style element and shares it", () => {
    const style = document.createElement("style");
    style.id = "style-nonce";
    style.nonce = "abc123";
    document.head.append(style);

    expect(styleNonce()).toBe("abc123");
    shareStyleNonce();
    expect(global.__webpack_nonce__).toBe("abc123");
  });

  it("is empty and shares nothing when the page has no nonce, as in development", () => {
    expect(styleNonce()).toBe("");
    shareStyleNonce();
    expect(global.__webpack_nonce__).toBeUndefined();
  });
});
