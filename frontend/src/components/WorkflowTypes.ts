import { Project } from "../types";

export type WorkflowNodeSelection =
  | { kind: "source" }
  | { kind: "preprocess"; uid?: string }
  | { kind: "model" }
  | { kind: "roi"; drawHint?: "polygon" | "line" }
  | { kind: "rule"; ruleId: string }
  | { kind: "preflight" };

export type PaletteBlock =
  | {
      category: "source";
      sourceType: Project["source_type"];
      label: string;
      desc: string;
    }
  | {
      category: "preprocess";
      op: string;
      label: string;
      desc: string;
    }
  | {
      category: "roi";
      drawMode: "polygon" | "line";
      label: string;
      desc: string;
    }
  | {
      category: "rule";
      ruleId: string;
      label: string;
      desc: string;
      source: "builtin" | "custom";
    };
