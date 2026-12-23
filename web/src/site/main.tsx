import { QueryClientProvider } from "@tanstack/react-query";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router";
import "../style.css";
import { queries } from "./data";
import { SiteApp } from "./SiteApp";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={queries}>
      <BrowserRouter>
        <SiteApp />
      </BrowserRouter>
    </QueryClientProvider>
  </StrictMode>,
);
