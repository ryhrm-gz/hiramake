import { Case } from "effect/ui/testing";
import { attachmentsLayer, sampleImage } from "../../fixtures/attachments";
import { AttachedImage, AttachedImageMessage } from "./AttachedImage";

export const AttachedImageCases = Case.make(AttachedImage, {
  sent: { props: { attachment: sampleImage }, layer: attachmentsLayer },
  enlarged: {
    props: { attachment: sampleImage },
    messages: [AttachedImageMessage.ClickedThumbnail()],
    layer: attachmentsLayer,
  },
});
