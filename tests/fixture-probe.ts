// Import the test as source so one of these files must be processed second.
import text from "./fixture-imports.test.ts?raw";
import bytes from "./fixture-imports.test.ts?bytes";
export const probe = { text, bytes };
