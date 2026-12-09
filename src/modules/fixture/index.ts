import { ProblemModuleSchema, type ProblemModule } from "../../types";
import raw from "./inclined_plane.json";
import springRaw from "./spring_mass.json";

export const fixture: ProblemModule = ProblemModuleSchema.parse(raw);

export const springFixture: ProblemModule = ProblemModuleSchema.parse(springRaw);
