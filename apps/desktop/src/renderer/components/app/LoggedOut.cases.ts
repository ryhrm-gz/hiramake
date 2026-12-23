import { Case } from "effect/ui/testing";
import { LoggedOut } from "./LoggedOut";

export const LoggedOutCases = Case.make(LoggedOut, { default: { props: {} } });
