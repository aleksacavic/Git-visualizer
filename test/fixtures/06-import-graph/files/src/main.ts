import React from "react";
import "./styles.css";
import type { Shape } from "./types";
import { a } from "@/a";
import { helper } from "@lib";
import { gone } from "./missing";
import { nope } from "@/nope";

export async function start(name: string): Promise<Shape> {
  const lazy = await import("./lazy");
  const plugin = await import(name);
  return { a, helper, gone, nope, lazy, plugin, React } as unknown as Shape;
}
