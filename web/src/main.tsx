import { QueryClientProvider } from "@tanstack/react-query";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router";
import { loadWords } from "./language";
import { startPhone } from "./phone";
import { queries } from "./session";
import { startTab } from "./tab";
import "./style.css";

async function start() {
  await startTab();
  await loadWords().catch(() => {}); // in English when the words do not arrive
  const { App } = await import("./App"); // its texts are looked up while it loads
  createRoot(document.getElementById("root")!).render(
    <StrictMode>
      <QueryClientProvider client={queries}>
        <BrowserRouter basename="/staff">
          <App />
        </BrowserRouter>
      </QueryClientProvider>
    </StrictMode>,
  );
}
startPhone();
void start();
