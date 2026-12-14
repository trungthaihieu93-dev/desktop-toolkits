// The release content security policy blocks <style> elements without the page's nonce. Tauri
// stamps the nonce on `<style id="style-nonce">` in index.html; libraries that inject styles get
// it from here. In development the nonce is empty and the dev CSP allows inline styles.

export function styleNonce(): string {
  return document.querySelector<HTMLStyleElement>("style#style-nonce")?.nonce ?? "";
}

/** Gives the nonce to libraries that read the bundler global (Radix's scroll lock does). */
export function shareStyleNonce(): void {
  const nonce = styleNonce();
  if (nonce) (globalThis as { __webpack_nonce__?: string }).__webpack_nonce__ = nonce;
}
