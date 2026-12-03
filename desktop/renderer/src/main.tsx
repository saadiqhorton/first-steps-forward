import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "../../../src/components/arc/foundation.css";
import "../../../src/tokens.css";
import "../generated/ade-colors.css";
import "./styles/fonts.css";
import "./styles/app.css";
import { App } from "./App.tsx";

const root = document.getElementById("root");
if (root)
  createRoot(root).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
