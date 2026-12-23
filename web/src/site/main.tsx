import { QueryClientProvider } from "@tanstack/react-query";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router";
import "../style.css";
import { queries } from "./data";
import { choose } from "./language";
import { SiteApp } from "./SiteApp";

const start = () =>
  createRoot(document.getElementById("root")!).render(
    <StrictMode>
      <QueryClientProvider client={queries}>
        <BrowserRouter>
          <SiteApp />
        </BrowserRouter>
      </QueryClientProvider>
    </StrictMode>,
  );
choose(undefined, false).then(start, start); // in English when the words do not arrive
