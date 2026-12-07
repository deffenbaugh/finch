import type { AnalysisInfo } from "../analysisKit";
import { GROUPS_ANALYSES } from "./groups";
import { MODELS_ANALYSES } from "./models";
import { CATEGORICAL_ANALYSES } from "./categorical";

/** Analyses defined in family files (each brings its own `run` and `Options`). */
export const FAMILY_ANALYSES: AnalysisInfo[] = [...GROUPS_ANALYSES, ...MODELS_ANALYSES, ...CATEGORICAL_ANALYSES];
