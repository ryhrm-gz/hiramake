import { Case } from "effect/ui/testing";
import { attachmentsLayer, sampleImage } from "../../fixtures/attachments";
import { AttachedImage, AttachedImageMessage } from "./AttachedImage";

export const AttachedImageCases = Case.make(AttachedImage, {
  sent: { props: { attachment: sampleImage, size: "sent" }, layer: attachmentsLayer },
  enlarged: {
    props: { attachment: sampleImage, size: "sent" },
    messages: [AttachedImageMessage.ClickedThumbnail()],
    layer: attachmentsLayer,
  },
});
