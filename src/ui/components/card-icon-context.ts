import type React from "react";
import { createContext } from "react";

/**
 * The icon a titled section card shows when it names none, so every card on
 * a page has one. Settings pages and host editor groups set their own.
 */
export const CardIconContext = createContext<React.ReactNode>(null);
