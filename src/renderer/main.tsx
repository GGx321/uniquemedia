import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { restoreLang } from "./lang";
import "@fontsource-variable/bricolage-grotesque";
import "@fontsource-variable/hanken-grotesk";
import "@fontsource-variable/martian-mono";
import "@fontsource-variable/montserrat";
import "@fontsource-variable/inter";
import "@fontsource-variable/oswald";
import "@fontsource-variable/unbounded";
import "@fontsource-variable/playfair-display";
import "@fontsource-variable/caveat";
import "@fontsource-variable/comfortaa";
import "@fontsource/lobster";
import "@fontsource/pt-mono";
import "@fontsource/russo-one";
import "./theme.css";
import "./preview/preview.css";
import "./text/text.css";

// Before the first render, so the window never flashes the wrong language.
restoreLang();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>
);
