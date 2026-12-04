import { createContext } from "react";

/** How the visitor got past the gate. */
export const EntryContext = createContext<"camera" | "pattern" | null>(null);
