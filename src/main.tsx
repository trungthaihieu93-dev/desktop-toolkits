import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { shareStyleNonce } from "./lib/style-nonce";
import "./index.css";

// End-to-end test builds only (`vite build --mode e2e`): lets WebdriverIO drive and mock the app,
// and records anything the release content security policy blocks. Other builds drop this code.
if (import.meta.env.MODE === "e2e") {
  const violations: string[] = [];
  (window as unknown as { cspViolations: string[] }).cspViolations = violations;
  document.addEventListener("securitypolicyviolation", (e) => {
    violations.push(
      `${e.effectiveDirective} blocked ${e.blockedURI || "inline"} from ${e.sourceFile}:${e.lineNumber}:${e.columnNumber}`,
    );
  });
  await import("@wdio/tauri-plugin");
}

shareStyleNonce();

const root = document.getElementById("root");
if (!root) {
  throw new Error("Root element #root is missing from index.html");
}

ReactDOM.createRoot(root).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
