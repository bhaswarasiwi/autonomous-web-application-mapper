#!/usr/bin/env node
import 'dotenv/config';
import { program } from 'commander';
import { registerInit } from './commands/init.js';
import { registerDoctor } from './commands/doctor.js';
import { registerRuns } from './commands/runs.js';
import { registerRun } from './commands/run.js';
import { registerResume } from './commands/resume.js';
import { registerIssues } from './commands/issues.js';
import { registerExport } from './commands/export.js';
import { registerServe } from './commands/serve.js';
import { registerClean } from './commands/clean.js';
import { registerImportScenarios } from './commands/import-scenarios.js';
import { AppMapError } from '../util/index.js';

program
  .name('appmap')
  .description('Web Application Mapper — explore and map web apps via browser automation')
  .version('0.1.0');

registerInit(program);
registerDoctor(program);
registerRuns(program);
registerRun(program);
registerResume(program);
registerIssues(program);
registerExport(program);
registerServe(program);
registerClean(program);
registerImportScenarios(program);

program.parseAsync(process.argv).catch((err: unknown) => {
  if (err instanceof AppMapError) {
    process.stderr.write(`Error: ${err.message}\n`);
    process.exit(err.exitCode);
  }
  process.stderr.write(`Unexpected error: ${String(err)}\n`);
  process.exit(1);
});
