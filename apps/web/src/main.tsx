// Entry point: mounts the React app into #root.
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App.js";
import { ErrorBoundary } from "./components/error-boundary.js";
import "./index.css";

const root = document.getElementById("root");
if (root === null) throw new Error("Missing #root element in index.html");
createRoot(root).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </StrictMode>,
);
