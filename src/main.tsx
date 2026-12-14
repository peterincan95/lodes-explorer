import { createRoot } from "react-dom/client";
import { App } from "./App";
import "@fontsource-variable/roboto/wght.css";
import "@fontsource-variable/roboto/wght-italic.css";
import "./styles.css";

createRoot(document.getElementById("root")!).render(<App />);
