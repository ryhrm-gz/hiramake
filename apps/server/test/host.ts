import { Layer } from "effect";
import { HostService } from "../src/HostService";
import { LoginCodes } from "../src/LoginCodes";

/** What the API needs besides the services a test is about. */
export const hostLayer = Layer.merge(HostService.layer, LoginCodes.layer("the-token"));
