#!/usr/bin/env node
/* oxlint-disable vitest/require-hook -- This is not a test. */
import process, { argv, stderr, stdout } from "node:process";

import { runCommand } from "./command.js";

const result = await runCommand(argv.slice(2));
stderr.write(result.stderr);
stdout.write(result.stdout);
// Leaves time for the output, unlike `process.exit`.
process.exitCode = result.exitCode;
