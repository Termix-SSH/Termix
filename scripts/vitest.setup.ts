/**
 * Core's vitest setup.
 *
 * The polyfills live in the SDK so core and every plugin suite share one copy.
 */

import "@termix-ssh/plugin-sdk/testing/setup";

// The release job sets VERSION for its own steps. Tests set the version they need.
delete process.env.VERSION;
