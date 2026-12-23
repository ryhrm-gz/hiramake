import { Effect, FileSystem, Layer } from "effect";
import { AttachmentStore } from "../src/store/AttachmentStore";

/** An `AttachmentStore` in a folder of its own, gone once the test is over. */
export const tempAttachmentsLayer = Layer.unwrap(
  FileSystem.FileSystem.use((fs) => fs.makeTempDirectoryScoped({ prefix: "hiramake-attachments-" })).pipe(
    Effect.orDie,
    Effect.map(AttachmentStore.layer),
  ),
);
