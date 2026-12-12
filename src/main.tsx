import { createRoot } from "react-dom/client";
import { App } from "./App";
import { COPY } from "./strings.js";
import "./styles.css";

document.title = COPY.pageTitle;
createRoot(document.getElementById("root")!).render(<App />);
