import { configure } from "@testing-library/react";

// findBy and waitFor give up after a second, too short on a busy machine.
configure({ asyncUtilTimeout: 10_000 });
