import { Case } from "effect/ui/testing";
import { artifactsLayer } from "../../fixtures/artifacts";
import { ArtifactFrame } from "./ArtifactFrame";

export const ArtifactFrameCases = Case.make(ArtifactFrame, {
  chart: { props: { id: "artifact-chart" }, layer: artifactsLayer },
});
