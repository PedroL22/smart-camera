import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { applyLook } from "./lib/look";
import "./index.css";

applyLook(window.smartCamera.boot.look);
document.documentElement.lang = window.smartCamera.boot.language;

const root = document.getElementById("root");
if (root) {
  createRoot(root).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}
