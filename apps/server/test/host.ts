import { Layer } from "effect";
import { HostService } from "../src/host/HostService";
import { LoginCodes } from "../src/http/LoginCodes";

/** What the API needs besides the services a test is about. */
export const hostLayer = Layer.merge(HostService.layer, LoginCodes.layer("the-token"));
