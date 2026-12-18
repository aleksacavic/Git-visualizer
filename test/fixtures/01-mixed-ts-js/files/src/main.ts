import { App } from "./App";
import { util } from "./util.js";

const root = document.getElementById("root");
if (root) {
  root.textContent = App();
}

util();
export {};
