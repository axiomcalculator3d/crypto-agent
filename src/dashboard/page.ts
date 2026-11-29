import { readFileSync } from "node:fs";

/** The dashboard page (plain HTML/CSS/JS, no external dependencies). */
export const PAGE = readFileSync(new URL("./page.html", import.meta.url), "utf8");
